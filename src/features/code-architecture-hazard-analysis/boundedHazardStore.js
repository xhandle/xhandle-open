import {hazardJsonBytes,hazardBytePages,assertHazardRecordBudget,HAZARD_BATCH_BYTES} from './hazardPageBudget';
import {attachBoundedHazardReset} from './boundedHazardReset';
import {packHazardPage,unpackHazardPage} from './hazardPageCodec';
import {ownershipIdentity} from './hazardAnalystOwnership';
import {attachBoundedHazardQueries} from './boundedHazardQueries';
import {openDB} from 'idb';
import {hazardJsonDigest} from './hazardJson';

// Separate format: legacy token-stream roots remain readable and unchanged.
export const BOUNDED_HAZARD_FORMAT = 'hazard-ordinal-v2';
export const BOUNDED_HAZARD_DB = 'xhandle-hazard-ordinal-results';
export const RESULT_PAGE_ROWS = 256;
export const RESULT_PAGE_BYTES = 8 * 1024 * 1024;
const check = signal => {if(signal?.aborted)throw new DOMException('Hazard operation cancelled.', 'AbortError');};
const range = (id, first = 0, last = Number.MAX_SAFE_INTEGER) => IDBKeyRange.bound([id, first], [id, last]);
const bytes = (value,limit=65536) => hazardJsonBytes(value,limit);
const conflict = () => Object.assign(Error('Hazard run identity or durable progress changed.'), {code:'HAZARD_RUN_CONFLICT'});

export async function openBoundedHazardStore({name = BOUNDED_HAZARD_DB, ordinalPrefix='HA-', editableFields, queryColumns} = {}) {
  const db = await openDB(name, 5, {upgrade(database,oldVersion) {
    if(oldVersion<1){
    const runs = database.createObjectStore('runs', {keyPath:'id'});
    runs.createIndex('identity', 'identity');
    runs.createIndex('scope', 'scope');
    database.createObjectStore('heads', {keyPath:'scope'});
    database.createObjectStore('rows', {keyPath:['runId','ordinal']});
    database.createObjectStore('pages', {keyPath:['runId','offset']});
    database.createObjectStore('sources', {keyPath:['runId','ordinal']});
    }
    if(oldVersion<2){
      database.createObjectStore('queries',{keyPath:'id'});
      database.createObjectStore('querySort',{keyPath:['queryId','value','ordinal']});
      database.createObjectStore('queryPages',{keyPath:['queryId','offset']});
      database.createObjectStore('edits',{keyPath:['runId','ordinal']});
    }
    if(oldVersion<3)database.createObjectStore('ownership',{keyPath:['scope','identity']});
    if(oldVersion<4)database.createObjectStore('families',{keyPath:['runId','family','ordinal']});
    if(oldVersion<5){const order=database.createObjectStore('familyOrder',{keyPath:['runId','family']});order.createIndex('ordinal',['runId','firstOrdinal']);}
  }});
  async function transaction(stores, work) {
    const tx = db.transaction(stores, 'readwrite');
    tx.done.catch(()=>{});
    try {const result = await work(tx); await tx.done; return result;}
    catch(error) {try{tx.abort();}catch{} await tx.done.catch(()=>{}); throw error;}
  }
  const store = {
    close: () => db.close(),
    async begin({id, identity, scope, total, sourceCount, metadata = {}, regenerate = false}) {
      if(!id || !identity || !scope || !Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(sourceCount) || sourceCount < 1)throw Error('Invalid bounded hazard manifest.');
      if(bytes([id,identity,scope,metadata])>65536)throw Error('Hazard manifest metadata exceeds 64 KiB. Store evidence separately.');
      return transaction(['runs','heads'], async tx => {
        // One durable pointer per immutable input identity. UUID ordering is
        // not creation order, especially after explicit regeneration.
        const attemptKey=['attempt',scope,identity];
        if(!regenerate){
          const pointer=await tx.objectStore('heads').get(attemptKey);
          let selected=pointer ? await tx.objectStore('runs').get(pointer.runId) : null;
          if(pointer && !selected)throw conflict();
          if(!pointer){
            // Adapter for early ordinal-format records without an attempt pointer.
            let cursor=await tx.objectStore('runs').index('identity').openCursor(identity);
            while(cursor){
              const candidate=cursor.value;
              if(candidate.scope===scope && (!selected || candidate.createdAt>selected.createdAt))selected=candidate;
              cursor=await cursor.continue();
            }
          }
          if(selected && !selected.clearedSnapshot){
            if(selected.total!==total || selected.sourceCount!==sourceCount)throw conflict();
            if(!pointer)await tx.objectStore('heads').put({scope:attemptKey,runId:selected.id});
            return selected;
          }
        }
        if(await tx.objectStore('runs').get(id))throw conflict();
        const head = await tx.objectStore('heads').get(scope);
        const run = {format:BOUNDED_HAZARD_FORMAT,id,identity,scope,total,sourceCount,metadata,
          committed:0,familyCount:0,sourcesCommitted:0,state:'incomplete',previousCompleted:head?.runId || null,createdAt:new Date().toISOString()};
        await tx.objectStore('runs').add(run);
        await tx.objectStore('heads').put({scope:attemptKey,runId:id});
        return run;
      });
    },
    stageLegacyOwner:(scope,identity,record)=>db.put('ownership',{scope,identity,...record,legacy:true}),
    clearLegacyOwners:scope=>db.delete('ownership',IDBKeyRange.bound([scope],[scope,[]])),
    async migrateLegacyOwner(migration,legacyId,scope,cells,legacyRun){
      const identity=await ownershipIdentity(cells);
      return transaction(['ownership'],async tx=>{const record=await tx.store.get([migration,legacyId]);if(!record || record.migrated)return false;
        const prior=await tx.store.get([scope,identity]);if(prior && JSON.stringify(prior.values)!==JSON.stringify(record.values))throw Error('Conflicting analyst-owned legacy assessments require review.');
        await tx.store.put({scope,identity,values:record.values,basis:record.basis,context:record.context,architectureSnapshotHash:legacyRun.architectureSnapshotHash,projectId:legacyRun.projectId,sourceRunId:legacyRun.id,legacySourceRunId:legacyRun.id});
        await tx.store.put({...record,migrated:true});return true;});
    },
    async ownedValues(scope,cells){return db.get('ownership',[scope,await ownershipIdentity(cells)]);},
    manifest: id => db.get('runs',id),
    async *attempts(scope) {
      // Short transactions allow callers to do arbitrary async work between reads.
      let after;
      while(true){
        const tx=db.transaction('runs');
        let cursor=await tx.store.openCursor(after ? IDBKeyRange.lowerBound(after,true) : undefined);
        while(cursor && scope!=null && cursor.value.scope!==scope)cursor=await cursor.continue();
        const value=cursor?.value;
        await tx.done;
        if(!value)return;
        after=value.id;yield value;
      }
    },
    async authoritative(scope) {
      const head=await db.get('heads',scope);
      return head ? db.get('runs',head.runId) : null;
    },
    async commitSources(id, offset, values, {signal} = {}) {
      check(signal);
      if(!values.length || values.length>RESULT_PAGE_ROWS)throw Error('Invalid source page.');
      await assertHazardRecordBudget(values,{signal});
      const packed=await packHazardPage(values),digest=await hazardJsonDigest(values,{signal});
      check(signal);
      await transaction(['runs','sources'],async tx=>{
        const run=await tx.objectStore('runs').get(id);
        if(!run || run.clearedSnapshot || run.state!=='incomplete' || offset!==run.sourcesCommitted || offset+values.length>run.sourceCount)throw conflict();
        await tx.objectStore('sources').add({runId:id,ordinal:offset,count:values.length,packed,digest});
        await tx.objectStore('runs').put({...run,sourcesCommitted:offset+values.length});
      });
    },
    async readSources(id,offset,limit=64,{signal}={}){
      if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>256)throw Error('Invalid source range.');
      const run=await db.get('runs',id),end=Math.min(run?.sourcesCommitted||0,offset+limit),result=[];
      for(let position=offset;position<end;){check(signal);const tx=db.transaction('sources'),cursor=await tx.store.openCursor(range(id,0,position),'prev'),record=cursor?.value;await tx.done;if(!record)throw Error('Saved source evidence is missing.');const values=record.packed?await unpackHazardPage(record.packed):[record.value];if(record.digest && await hazardJsonDigest(values,{signal})!==record.digest)throw Error('Source page integrity verification failed.');const count=Math.min(end-position,values.length-(position-record.ordinal));if(count<1)throw Error('Saved source evidence has a gap.');result.push(...values.slice(position-record.ordinal,position-record.ordinal+count));position+=count;}return result;
    },
    async source(id,ordinal){return (await this.readSources(id,ordinal,1))[0];},
    async commitPage(id, offset, rows, {signal, beforeManifest, metadataPatch} = {}) {
      check(signal);
      if(!Number.isSafeInteger(offset) || offset<0 || !rows.length || rows.length>RESULT_PAGE_ROWS)throw Error('Invalid or oversized hazard result page.');
      for(let i=0;i<rows.length;i++)if(rows[i]?.id!==`${ordinalPrefix}${offset+i+1}`)throw Error('Missing, duplicate or reordered hazard assessment identity.');
      if(metadataPatch && bytes(metadataPatch)>32768)throw Error('Oversized page progress metadata.');
      // Keep one generation batch atomic even when byte limits require several
      // durable pages. Checkpoints can retire only after the whole batch commits.
      await assertHazardRecordBudget(rows,{signal,limit:HAZARD_BATCH_BYTES});
      const digest=await hazardJsonDigest(rows,{signal}),pages=[];
      for await(const page of hazardBytePages(rows,{signal})){
        pages.push({runId:id,offset:offset+page.offset,count:page.rows.length,
          digest:await hazardJsonDigest(page.rows,{signal}),packed:await packHazardPage(page.rows)});
      }
      check(signal);
      const owners=[];for(const row of rows)owners.push(row.cells?await ownershipIdentity(row.cells):null);
      return transaction(['runs','rows','pages','ownership','edits','families','familyOrder'],async tx=>{
        const run=await tx.objectStore('runs').get(id);
        if(!run || run.clearedSnapshot)throw conflict();
        const page=await tx.objectStore('pages').get([id,offset]);
        if(page){if((page.commitDigest || page.digest)!==digest || (page.commitCount || page.count)!==rows.length)throw conflict();return run;}
        if(run.state!=='incomplete' || run.committed!==offset || offset+rows.length>run.total || run.sourcesCommitted!==run.sourceCount)throw conflict();
        let familyCount=run.familyCount;
        for(let i=0;i<rows.length;i++){
          if(rows[i].family){
            await tx.objectStore('families').put({runId:id,family:rows[i].family,ordinal:offset+i});
            if(!await tx.objectStore('familyOrder').get([id,rows[i].family])){await tx.objectStore('familyOrder').put({runId:id,family:rows[i].family,firstOrdinal:offset+i});if(familyCount!==undefined)familyCount++;}
          }
          const owner=owners[i] && await tx.objectStore('ownership').get([run.scope,owners[i]]);
          if(owner)await tx.objectStore('edits').put({runId:id,ordinal:offset+i,values:owner.values,owner:'analyst',basisChanged:owner.architectureSnapshotHash!==run.metadata.architectureSnapshotHash});
        }
        for(let index=0;index<pages.length;index++)await tx.objectStore('pages').add({...pages[index],...(index===0?{commitDigest:digest,commitCount:rows.length}:{})});
        // Synchronous test hook exercises a failure after data writes in the same transaction.
        beforeManifest?.();check(signal);
        const next={...run,...(metadataPatch?{metadata:{...run.metadata,...metadataPatch}}:{}),familyCount,committed:offset+rows.length,updatedAt:new Date().toISOString()};
        if(bytes(next.metadata)>65536)throw Error('Oversized run metadata.');
        await tx.objectStore('runs').put(next);
        return next;
      });
    },
    async readPage(id, offset = 0, limit = RESULT_PAGE_ROWS, {signal} = {}) {
      check(signal);
      if(!Number.isSafeInteger(offset) || offset<0 || !Number.isSafeInteger(limit) || limit<1 || limit>RESULT_PAGE_ROWS)throw Error('Invalid hazard result page range.');
      const run=await db.get('runs',id);
      if(!run)throw Error('Hazard run does not exist.');
      const end=Math.min(run.committed,offset+limit),result=[];
      for(let position=offset;position<end;){
        const tx=db.transaction(['pages','rows']);
        const cursor=await tx.objectStore('pages').openCursor(range(id,0,position),'prev');
        const page=cursor?.value;
        if(!page || page.offset>position || page.offset+page.count<=position || page.count>RESULT_PAGE_ROWS)throw Error('Durable hazard result page is missing.');
        const records=page.packed?null:await tx.objectStore('rows').getAll(range(id,page.offset,page.offset+page.count-1),RESULT_PAGE_ROWS);
        await tx.done;check(signal);
        const values=page.packed?await unpackHazardPage(page.packed):records.map(row=>row.value);
        if(values.length!==page.count || values.some((row,i)=>row?.id!==`${ordinalPrefix}${page.offset+i+1}`))throw Error('Durable hazard results are missing.');
        if(await hazardJsonDigest(values,{signal})!==page.digest)throw Error('Durable hazard result page failed integrity verification.');
        const next=Math.min(end,page.offset+page.count);
        result.push(...values.slice(position-page.offset,next-page.offset));position=next;
      }
      const editTx=db.transaction(['edits','runs']),current=await editTx.objectStore('runs').get(id);const edits=await editTx.objectStore('edits').getAll(range(id,offset,Math.max(offset,end-1)),RESULT_PAGE_ROWS);await editTx.done;if(!current || (current.revision||0)!==(run.revision||0))throw conflict();
      for(const edit of edits){const row=result[edit.ordinal-offset];if(row)result[edit.ordinal-offset]={...row,cells:{...row.cells,...edit.values},analystValues:edit.values,analystBasisChanged:Boolean(edit.basisChanged)};}
      return result;
    },
    async *pages(id, {signal, offset = 0} = {}) {
      const run=await db.get('runs',id);
      if(!run)throw Error('Hazard run does not exist.');
      for(let start=offset;start<run.committed;start+=RESULT_PAGE_ROWS){
        yield {offset:start,rows:await this.readPage(id,start,Math.min(RESULT_PAGE_ROWS,run.committed-start),{signal})};
        await new Promise(resolve=>setTimeout(resolve,0));check(signal);
      }
    },
    async exportNDJSON(id, write, options) {
      let count=0;
      for await(const page of this.pages(id,options)){
        // Await the sink for backpressure; never accumulate an export Blob.
        await write(page.rows.map(row=>JSON.stringify(row)+'\n').join(''));
        count+=page.rows.length;
      }
      return count;
    },
    familyMemberCount:id=>db.count('families',IDBKeyRange.bound([id],[id,[]])),
    async addFamilyMembers(id,members){if(members.length>256)throw Error('Oversized family index batch.');return transaction(['families','runs'],async tx=>{for(const member of members)await tx.objectStore('families').put({runId:id,...member});const run=await tx.objectStore('runs').get(id);if(run)await tx.objectStore('runs').put({...run,familyCount:undefined});});},
    async ensureFamilyOrder(id,{signal}={}){
      let run=await this.manifest(id);const bounds=IDBKeyRange.bound([id],[id,[]]);
      if(run.familyCount!==undefined && await db.count('familyOrder',bounds)===run.familyCount)return;
      let after,count=0;
      // Rebuild old-format/portable indexes in small independent transactions.
      for(;;){check(signal);const tx=db.transaction('families');let cursor=await tx.store.openCursor(after?IDBKeyRange.bound([id,after,Number.MAX_SAFE_INTEGER],[id,[]],true,false):bounds),batch=[];
        while(cursor&&batch.length<256){const member=cursor.value;batch.push({runId:id,family:member.family,firstOrdinal:member.ordinal});after=member.family;cursor=await cursor.continue([id,after,Number.MAX_SAFE_INTEGER]);}
        await tx.done;if(!batch.length)break;
        await transaction(['familyOrder'],async write=>{for(const entry of batch)await write.store.put(entry);});count+=batch.length;await new Promise(resolve=>setTimeout(resolve,0));
      }
      await transaction(['runs'],async tx=>{const current=await tx.store.get(id);if(!current||current.committed!==run.committed||current.clearedSnapshot)throw conflict();await tx.store.put({...current,familyCount:count});});
    },
    async *families(id,{after,signal}={}){
      await this.ensureFamilyOrder(id,{signal});
      let last=after?(await db.get('familyOrder',[id,after]))?.firstOrdinal:-1;
      if(last===undefined)throw Error('Saved semantic review cursor is missing.');
      for(;;){check(signal);const tx=db.transaction('familyOrder'),cursor=await tx.store.index('ordinal').openCursor(IDBKeyRange.bound([id,last],[id,Number.MAX_SAFE_INTEGER],true,false)),entry=cursor?.value;await tx.done;if(!entry)return;last=entry.firstOrdinal;yield entry.family;}
    },
    async *familyOrdinals(id,family,{signal,limit=7}={}){
      let after=-1;
      for(;;){check(signal);const tx=db.transaction('families');const records=await tx.store.getAll(IDBKeyRange.bound([id,family,after],[id,family,Number.MAX_SAFE_INTEGER],true,false),limit);await tx.done;if(!records.length)return;after=records[records.length-1].ordinal;yield records.map(record=>record.ordinal);}
    },
    async reviewProgress(id,state,{expectedRevision}={}){
      return transaction(['runs'],async tx=>{const run=await tx.store.get(id);if(!run || run.clearedSnapshot || run.state!=='incomplete' || (run.revision||0)!==expectedRevision)throw conflict();const next={...run,semanticReview:state};await tx.store.put(next);return next;});
    },
    async updateMetadata(id,patch,{expectedRevision}={}){if(bytes(patch)>32768)throw Error('Oversized run metadata.');return transaction(['runs'],async tx=>{const run=await tx.store.get(id);if(!run || run.clearedSnapshot || (run.revision||0)!==expectedRevision)throw conflict();const next={...run,metadata:{...run.metadata,...patch}};if(bytes(next.metadata)>65536)throw Error('Oversized run metadata.');await tx.store.put(next);return next;});},
    async replaceGeneratedRows(id,changes,{expectedRevision,signal,semanticDirty=true,cliProgress}={}){
      check(signal);if(!changes.length || changes.length>128)throw Error('Invalid correction batch.');
      // Group only correction references first. Decode one page at a time,
      // then release it before reading the next page. Cross-page correction
      // batches retain compressed writes, not all decoded result pages.
      const updates=new Map();
      for(const {ordinal,row} of changes){
        if(row.id!==`${ordinalPrefix}${ordinal+1}`)throw Error('Correction changed assessment identity.');
        const tx=db.transaction('pages'),cursor=await tx.store.openCursor(range(id,0,ordinal),'prev'),page=cursor?.value;await tx.done;
        if(!page || ordinal>=page.offset+page.count)throw Error('Correction page is missing.');
        if(!updates.has(page.offset))updates.set(page.offset,[]);
        updates.get(page.offset).push({ordinal,row});
      }
      const pages=[];let retainedPackedBytes=0;
      for(const [offset,corrections] of updates){
        check(signal);
        const tx=db.transaction(['pages','rows']),page=await tx.objectStore('pages').get([id,offset]);
        const old=page.packed?null:await tx.objectStore('rows').getAll(range(id,page.offset,page.offset+page.count-1));await tx.done;
        const rows=page.packed?await unpackHazardPage(page.packed):old.map(value=>value.value);
        if(await hazardJsonDigest(rows,{signal})!==page.digest)throw Error('Correction page failed integrity verification.');
        for(const {ordinal,row} of corrections)rows[ordinal-page.offset]=row;
        if(bytes(rows,RESULT_PAGE_BYTES)>RESULT_PAGE_BYTES)throw Error('Corrected hazard page is oversized.');
        const packed=await packHazardPage(rows);
        retainedPackedBytes+=packed.data?.byteLength || packed.byteLength || bytes(packed);
        if(retainedPackedBytes>64*1024*1024)throw Error('Correction batch exceeds the retained-byte budget.');
        pages.push({...page,digest:await hazardJsonDigest(rows,{signal}),packed});
      }
      return transaction(['runs','pages','rows'],async tx=>{const run=await tx.objectStore('runs').get(id);if(!run || run.clearedSnapshot || run.state!=='incomplete' || (run.revision||0)!==expectedRevision)throw conflict();for(const page of pages){await tx.objectStore('pages').put(page);await tx.objectStore('rows').delete(range(id,page.offset,page.offset+page.count-1));}const next={...run,...(cliProgress?{metadata:{...run.metadata,cliReview:{...run.metadata.cliReview,...cliProgress,basisRevision:expectedRevision+1}}}:{}),revision:expectedRevision+1,semanticReview:semanticDirty?{...run.semanticReview,status:'running',changed:true}:run.semanticReview};await tx.objectStore('runs').put(next);return next;});
    },
    async publish(id,{signal,onProgress=()=>{}}={}) {
      check(signal);
      // A completed head stays editable while its replacement is generated.
      // Refresh ownership in bounded pages, then fence publication against edits
      // arriving during this pass. A conflict keeps the old head authoritative;
      // retrying publication reuses all generated pages.
      const candidate=await db.get('runs',id);
      const previous=candidate?.previousCompleted && await db.get('runs',candidate.previousCompleted);
      const previousRevision=previous?.revision || 0;
      let candidateRevision=candidate?.revision || 0;
      if(candidate?.state==='incomplete' && previous){
        for(let offset=0;offset<candidate.committed;offset+=RESULT_PAGE_ROWS){
          check(signal);
          const rows=await store.readPage(id,offset,RESULT_PAGE_ROWS,{signal});
          const identities=[];
          for(const row of rows)identities.push(row.cells?await ownershipIdentity(row.cells):null);
          await transaction(['runs','ownership','edits'],async tx=>{
            const current=await tx.objectStore('runs').get(id);
            const prior=await tx.objectStore('runs').get(previous.id);
            if(!current || current.clearedSnapshot || current.state!=='incomplete' || (current.revision||0)!==candidateRevision || !prior || (prior.revision||0)!==previousRevision)throw conflict();
            let changed=false;
            for(let i=0;i<identities.length;i++){
              const owner=identities[i] && await tx.objectStore('ownership').get([current.scope,identities[i]]);
              if(owner){
                const edit=await tx.objectStore('edits').get([id,offset+i]);
                if(JSON.stringify(edit?.values)!==JSON.stringify(owner.values)){
                  await tx.objectStore('edits').put({runId:id,ordinal:offset+i,values:owner.values,owner:'analyst',basisChanged:owner.architectureSnapshotHash!==current.metadata.architectureSnapshotHash});
                  changed=true;
                }
              }
            }
            if(changed){candidateRevision++;await tx.objectStore('runs').put({...current,revision:candidateRevision});}
          });
          onProgress({completed:Math.min(offset+RESULT_PAGE_ROWS,candidate.committed),total:candidate.committed,message:'Reconciling saved analyst values before publication…'});
        }
      }
      check(signal);
      return transaction(['runs','rows','pages','heads'],async tx=>{
        const run=await tx.objectStore('runs').get(id);
        if(run?.metadata.requiresCliReview && run.metadata.cliReview?.status!=='complete')throw Error('Cannot publish before automatic whole-dataset CLI review completes.');
        if(run?.metadata.requiresSemanticReview && run.semanticReview?.status!=='complete')throw Error('Cannot publish before cross-batch semantic review completes.');
        if(!run || run.clearedSnapshot || run.committed!==run.total || run.sourcesCommitted!==run.sourceCount)throw Error('Cannot publish incomplete hazard results.');
        let cursor=await tx.objectStore('pages').openCursor(range(id)),count=0;
        while(cursor){check(signal);const page=cursor.value;if(page.offset!==count || page.count<1 || page.count>RESULT_PAGE_ROWS || (!page.packed && await tx.objectStore('rows').count(range(id,page.offset,page.offset+page.count-1))!==page.count))throw Error('Cannot publish missing hazard results.');count+=page.count;cursor=await cursor.continue();}
        if(count!==run.total)throw Error('Cannot publish missing hazard results.');
        if(run.state==='complete')return run;
        if((run.revision||0)!==candidateRevision)throw conflict();
        if(previous){const prior=await tx.objectStore('runs').get(previous.id);if(!prior || (prior.revision||0)!==previousRevision)throw conflict();}
        const attempt=await tx.objectStore('heads').get(['attempt',run.scope,run.identity]);
        if(attempt && attempt.runId!==id)throw conflict();
        const head=await tx.objectStore('heads').get(run.scope);
        if((head?.runId || null)!==run.previousCompleted)throw conflict();
        check(signal);
        const complete={...run,state:'complete',completedAt:new Date().toISOString()};
        await tx.objectStore('runs').put(complete);
        await tx.objectStore('heads').put({scope:run.scope,runId:id});
        return complete;
      });
    },
  };
  Object.assign(store,attachBoundedHazardQueries(db,store,transaction,{editableFields,queryColumns}),attachBoundedHazardReset(db,store,transaction));
  return store;
}
