import {createHazardAnalysisGroupReader,createHazardAssociationMatcher,isHazardAssociationHeader} from './hazardAssociationMatcher';
import {ownershipIdentity} from './hazardAnalystOwnership';
import {hazardJsonDigest} from './hazardJson';
const pageSize=256;
const facetColumns=['Guide Phrase','Guide Phrase Applicable','Safety Significant','Safety Classification','Operational Context ID'];
const range=id=>IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER]);
const check=signal=>{if(signal?.aborted)throw new DOMException('Hazard query cancelled.','AbortError');};
const yieldTask=()=>new Promise(resolve=>setTimeout(resolve,0));
const text=value=>typeof value==='string'?value:value==null?'':JSON.stringify(value);
export function attachBoundedHazardQueries(db,store,transaction,{editableFields,queryColumns={}}={}){
 const computed=Object.keys(queryColumns);
 const cell=(cells,column)=>computed.includes(column)?queryColumns[column](cells || {}):cells?.[column];
 return {
  async prepareQuery(id,{search='',filters={},context='all',sort='',direction='asc',target,analysisGroup,signal,onProgress=()=>{}}={}){
   const run=await store.manifest(id);if(!run || run.clearedSnapshot)throw Error('Saved hazard run was deleted.');
   const revision=run.revision || 0;
   const headers=run.metadata.headers || Object.keys((await store.readPage(id,0,1,{signal}))[0]?.cells || {});
   const associationHeaders=analysisGroup?headers.filter(isHazardAssociationHeader):headers;
   const matchesTarget=createHazardAssociationMatcher(associationHeaders,target);
   const readGroup=analysisGroup && createHazardAnalysisGroupReader(associationHeaders);
   // Abandoned query builds have durable leases. Reclaim crashed builds without
   // deleting a live query in another window or retaining an all-query ID set.
   let orphanAfter;
   for(;;){const tx=db.transaction('queries');let cursor=await tx.store.openCursor(orphanAfter?IDBKeyRange.lowerBound(orphanAfter,true):undefined);while(cursor && !(cursor.value.state==='building' && cursor.value.leaseAt<Date.now()-600000))cursor=await cursor.continue();const orphan=cursor?.value;await tx.done;if(!orphan)break;orphanAfter=orphan.id;
    await transaction(['queries','queryPages','querySort'],async write=>{const current=await write.objectStore('queries').get(orphan.id);if(current?.state!=='building'||current.leaseAt>=Date.now()-600000)return;await write.objectStore('queryPages').delete(range(orphan.pages));await write.objectStore('querySort').delete(IDBKeyRange.bound([orphan.pages],[orphan.pages,[]]));await write.objectStore('queries').delete(orphan.id);});
   }
   if(!target && !analysisGroup && !search.trim() && !Object.keys(filters).length && context==='all' && !sort && direction==='asc')return {runId:id,revision,committed:run.committed,count:run.committed,headers,direct:true};
   const key=await hazardJsonDigest([id,revision,run.committed,search,filters,context,sort,direction,target || null,...computed,...(analysisGroup?[analysisGroup]:[])],{signal});
   const existing=await db.get('queries',key);if(existing?.state==='complete')return existing;
   // A private build key prevents a concurrent reader/writer from observing staging rows.
   const staging=key+':'+crypto.randomUUID();let count=0,lastLease=Date.now();
   await db.put('queries',{id:staging,runId:id,pages:staging,state:'building',leaseAt:lastLease});
   const renew=async()=>{if(Date.now()-lastLease<1000)return;await transaction(['queries'],async tx=>{const lease=await tx.store.get(staging);if(!lease)throw Error('Query preparation expired. Retry.');lastLease=Date.now();await tx.store.put({...lease,leaseAt:lastLease});});};
   const needle=search.trim().toLocaleLowerCase();
   // Small global facets are collected during an already-required scan. They
   // remain durable across reloads, avoiding a second full scan to open a menu.
   const facets=new Map((analysisGroup ? [] : facetColumns).map(column=>[column,{values:new Set(),bytes:0,complete:true}]));
   try{
    for await(const page of store.pages(id,{signal})){
     await renew();const selected=[];
     page.rows.forEach((row,index)=>{
      const cells=row.cells || {};
      for(const [column,facet] of facets){if(!facet.complete)continue;const value=text(cells[column]);if(facet.values.has(value))continue;const size=value.length*2+8;if(facet.values.size>=100 || facet.bytes+size>4096){facet.complete=false;facet.values.clear();continue;}facet.values.add(value);facet.bytes+=size;}
      const associationCells=(target||readGroup) && associationHeaders.map(header=>cells[header]);
      if(readGroup && readGroup(associationCells)!==analysisGroup)return;
      if(target && !matchesTarget(associationCells))return;
      if(context!=='all' && cells['Operational Context ID']!==context)return;
      if(needle && !Object.values(cells).some(value=>text(value).toLocaleLowerCase().includes(needle)) &&
          !computed.some(column=>text(cell(cells,column)).toLocaleLowerCase().includes(needle)))return;
      if(Object.entries(filters).some(([column,values])=>values.length && !values.includes(text(cell(cells,column)))))return;
      selected.push({queryId:staging,value:sort?text(cell(cells,sort)):'',ordinal:page.offset+index});
     });
     await transaction(['querySort'],async tx=>{for(const row of selected)await tx.store.put(row);});
     count+=selected.length;onProgress({completed:page.offset+page.rows.length,total:run.committed});check(signal);
    }
    let after,offset=0;
    for(;;){
     check(signal);await renew();
     const tx=db.transaction('querySort');
     const bounds=after?(direction==='desc'?IDBKeyRange.bound([staging],after,false,true):IDBKeyRange.bound(after,[staging,[]],true,false)):IDBKeyRange.bound([staging],[staging,[]]);
     let cursor=await tx.store.openCursor(bounds,direction==='desc'?'prev':'next');const ordinals=[];
     while(cursor && ordinals.length<pageSize){ordinals.push(cursor.value.ordinal);after=cursor.primaryKey;cursor=await cursor.continue();}
     await tx.done;if(!ordinals.length)break;
     await db.put('queryPages',{queryId:staging,offset,ordinals});offset+=ordinals.length;await yieldTask();
    }
    const result={id:key,runId:id,revision,committed:run.committed,count,pages:staging,state:'complete',facets:Object.fromEntries([...facets].filter(([,facet])=>facet.complete).map(([column,facet])=>[column,[...facet.values].sort()])),headers};
    await transaction(['runs','queries','heads','queryPages'],async tx=>{
     const current=await tx.objectStore('runs').get(id);
     if(!current || current.clearedSnapshot || (current.revision||0)!==revision || current.committed!==run.committed)throw Error('Hazard results changed during query preparation. Retry.');
     if(!await tx.objectStore('queries').get(staging))throw Error('Query preparation expired. Retry.');
     const previous=await tx.objectStore('queries').get(key);
     if(previous?.pages && previous.pages!==staging)await tx.objectStore('queryPages').delete(range(previous.pages));
     await tx.objectStore('queries').put(result);await tx.objectStore('queries').delete(staging);
     const cacheKey=['queries',id],cache=await tx.objectStore('heads').get(cacheKey);
     const ids=[...(cache?.ids || []).filter(value=>value!==key),key];
     while(ids.length>8){const retired=ids.shift(),old=await tx.objectStore('queries').get(retired);if(old)await tx.objectStore('queryPages').delete(range(old.pages));await tx.objectStore('queries').delete(retired);}
     await tx.objectStore('heads').put({scope:cacheKey,runId:id,ids});
    });
    return result;
   }catch(error){await db.delete('queryPages',range(staging));throw error;}
   finally{await db.delete('querySort',IDBKeyRange.bound([staging],[staging,[]]));await db.delete('queries',staging);}
  },
  async queryPage(query,offset=0,{signal,startAt=0,limit=pageSize}={}){
   check(signal);if(offset%pageSize || offset<0)throw Error('Invalid query page offset.');
   const run=await store.manifest(query.runId);if(!run || run.clearedSnapshot || (run.revision||0)!==query.revision)throw Error('Saved hazard results changed. Refresh the table.');
   const assertSnapshot=async()=>{const current=await store.manifest(query.runId);if(!current || current.clearedSnapshot || (current.revision||0)!==query.revision || current.committed<query.committed)throw Error('Saved hazard results changed. Refresh the table.');};
   if(query.direct){const start=offset+startAt,count=Math.max(0,Math.min(pageSize-startAt,limit,query.count-start));const rows=count?await store.readPage(query.runId,start,count,{signal}):[];await assertSnapshot();return {rows,rowIndices:rows.map((_,i)=>start+i),headers:query.headers,total:query.count};}
   const page=await db.get('queryPages',[query.pages,offset]);
   if(!page){if(offset<query.count)throw Error('Saved query page is missing.');return {rows:[],rowIndices:[],headers:query.headers,total:query.count};}
   const rowIndices=page.ordinals.slice(startAt,startAt+limit),rows=[];
   // Bound decoded result pages even when the selected ordering scatters rows.
   let cachedOffset=-1,cached=[];
   for(const ordinal of rowIndices){
    check(signal);const start=Math.floor(ordinal/pageSize)*pageSize;
    if(start!==cachedOffset){cached=await store.readPage(query.runId,start,pageSize,{signal});cachedOffset=start;}
    rows.push(cached[ordinal-start]);
   }
   await assertSnapshot();
   return {rows,rowIndices,headers:query.headers,total:query.count};
  },
  async filterOptions(id,column,{search='',signal,limit=100}={}){
   check(signal);const run=await store.manifest(id);if(!run || run.clearedSnapshot)throw Error('Saved hazard run was deleted.');
   const cache=await db.get('heads',['queries',id]);
   for(const key of [...(cache?.ids||[])].reverse()){
    const query=await db.get('queries',key);
    if(query?.state!=='complete' || query.revision!==(run.revision||0) || query.committed!==run.committed || !query.facets?.[column])continue;
    const options=query.facets[column].filter(value=>value.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
    const current=await store.manifest(id);if(!current || current.clearedSnapshot || current.revision!==run.revision || current.committed!==run.committed)throw Error('Saved results changed. Refresh filter options.');
    return {options:options.slice(0,limit),truncated:options.length>limit};
   }
   const values=new Set();let truncated=false;
   for await(const page of store.pages(id,{signal}))for(const row of page.rows){
    const value=text(cell(row.cells,column));if(!value.toLocaleLowerCase().includes(search.toLocaleLowerCase()) || values.has(value))continue;
    if(values.size===limit){truncated=true;continue;}values.add(value);
   }
   return {options:[...values].sort(),truncated};
  },
  async editCells(id,ordinal,patch,{expectedRevision,signal}={}){
   check(signal);const run=await store.manifest(id);
   if(!run || run.clearedSnapshot || ordinal<0 || ordinal>=run.committed || (run.revision||0)!==expectedRevision)throw Error('Saved hazard results changed. Reload before editing.');
   const editable=new Set(editableFields || ['Safety Constraint','Software Safety Requirement','Verification','Assumptions','Safety Significance Rationale','Guide Phrase Applicability Rationale']);
   for(const [field,value] of Object.entries(patch))if(!editable.has(field) || typeof value!=='string' || !value.trim() || value.length>32768)throw Error('Invalid analyst edit. Identity and source fields cannot be changed.');
   const row=(await store.readPage(id,ordinal,1,{signal}))[0],identity=await ownershipIdentity(row.cells);
   await transaction(['runs','edits','ownership'],async tx=>{
    const current=await tx.objectStore('runs').get(id);
    if(!current || current.clearedSnapshot || (current.revision||0)!==expectedRevision)throw Error('Saved hazard results changed. Reload before editing.');
    const previous=await tx.objectStore('edits').get([id,ordinal]);
    await tx.objectStore('edits').put({runId:id,ordinal,values:{...previous?.values,...patch},updatedAt:new Date().toISOString(),owner:'analyst'});
    await tx.objectStore('ownership').put({scope:run.scope,identity,values:{...previous?.values,...patch},architectureSnapshotHash:run.metadata.architectureSnapshotHash,sourceRunId:id});
    await tx.objectStore('runs').put({...current,revision:expectedRevision+1,updatedAt:new Date().toISOString()});
   });
   return store.manifest(id);
  },
  async remove(id){
   // Mark deleted first: an in-flight producer can no longer commit or publish.
   await transaction(['runs','heads','ownership'],async tx=>{
    const run=await tx.objectStore('runs').get(id);
    await tx.objectStore('runs').delete(id);
    if(run && !await tx.objectStore('runs').index('scope').count(run.scope))await tx.objectStore('ownership').delete(IDBKeyRange.bound([run.scope],[run.scope,[]]));
    let other=false,scan=await tx.objectStore('runs').openCursor();while(scan){if(String(scan.value.metadata.projectId)===String(run?.metadata.projectId)&&String(scan.value.metadata.repoId)===String(run?.metadata.repoId)){other=true;break;}scan=await scan.continue();}
    let cursor=await tx.objectStore('heads').openCursor();while(cursor){const entry=cursor.value;if(entry.runId===id || !other && entry.format==='ordinal-v1' && String(entry.projectId)===String(run?.metadata.projectId)&&String(entry.repoId)===String(run?.metadata.repoId))await cursor.delete();cursor=await cursor.continue();}
   });
   await transaction(['ownership'],async tx=>{let cursor=await tx.store.openCursor();while(cursor){if(cursor.value.sourceRunId===id)await cursor.delete();cursor=await cursor.continue();}});
   await db.delete('families',IDBKeyRange.bound([id],[id,[]]));await db.delete('familyOrder',IDBKeyRange.bound([id],[id,[]]));
   for(const name of ['rows','pages','sources','edits'])await db.delete(name,range(id));
   let after;
   for(;;){const tx=db.transaction('queries');let cursor=await tx.store.openCursor(after?IDBKeyRange.lowerBound(after,true):undefined);while(cursor && cursor.value.runId!==id)cursor=await cursor.continue();const query=cursor?.value;await tx.done;if(!query)break;after=query.id;await db.delete('queryPages',range(query.pages));await db.delete('querySort',IDBKeyRange.bound([query.pages],[query.pages,[]]));await db.delete('queries',query.id);}
  },
 };
}
