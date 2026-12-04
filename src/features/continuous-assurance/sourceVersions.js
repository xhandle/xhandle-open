import {flushArchitectureWrites,openCbaIndexedDB,withArchitectureStorageCleanup,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {inspectRecord,isChunkedRecord,requestValue,transactionDone,readRecordProperty} from '../code-architecture-storage/chunkedRecord';
import {digestText} from '../code-architecture-context/codeSourceAcquisition';
import {notifyBackupDataChanged} from '../../lib/localBackupEvents';

const original = scope => scope + ':assurance:original-source-checkpoint';
const versionPrefix = scope => scope + ':assurance:version:';
const sequenceKey = scope => scope + ':assurance:sequence';
const liveKeys = scope => [scope,scope+':run',scope+':metadata',scope+':storage-deleted',scope+':storage-cleanup-pending'];
const equal = (left,right) => JSON.stringify(left)===JSON.stringify(right);

async function readSet(db,keys) {
  const store=db.transaction(STORE).objectStore(STORE);
  return Promise.all(keys.map(key=>requestValue(store.get(key)).then(item=>item?.value)));
}

async function verify(db,scope,record) {
  if(!record || !record.rows)throw Error('The selected source version is unavailable.');
  async function check(value) {
    if(!isChunkedRecord(value))return inspectRecord(db,STORE,value);
    const prefix=value.root.split(':$part:')[0];
    if(prefix!==scope && !prefix.startsWith(scope+':run:'))throw Error('Source version contains a foreign record.');
    return inspectRecord(db,STORE,value,{prefix,verifyHashes:true});
  }
  const rows=await check(record.rows);
  if(rows.kind!=='array'||(record.summary && rows.count!==record.summary.rowCount))throw Error('Source version failed row validation.');
  if(record.run)await check(record.run);
  const update=record.metadata?.assuranceUpdate;
  if(update?.reviewed) {
    const status=await inspectRecord(db,STORE,update.reviewed,{prefix:scope+':assurance:reviewed-files',verifyHashes:true});
    if(status.kind!=='array'||status.count!==update.reviewedCount)throw Error('Version file-review history failed validation.');
  }
  return rows.count;
}

export async function activeSourceRevision(scope) {
  const db=await openCbaIndexedDB();
  try {
    const [sequence,metadata]=await readSet(db,[sequenceKey(scope),scope+':metadata']);
    if (!sequence) {
      const validCommit = value => /^[a-f0-9]{40}$/i.test(value || '') ? value : '';
      let commitSha = validCommit(metadata?.commitSha) ||
        (metadata?.sourceType !== 'local' ? validCommit(metadata?.snapshotId) : '');
      if (!commitSha) {
        const [run] = await readSet(db, [scope + ':run']);
        const source = run && await readRecordProperty(db, STORE, run, 'source');
        if (source?.sourceType === 'github') commitSha = validCommit(source.snapshotId);
      }
      return { sequence: 0, commitSha };
    }
    const [record]=await readSet(db,[versionPrefix(scope)+sequence+':summary']);
    return {sequence,commitSha:record?.commitSha || ''};
  } finally {db.close();}
}

export async function savedFileManifest(scope,signal) {
  const db=await openCbaIndexedDB();
  try {
    const [run]=await readSet(db,[scope+':run']);
    return run ? await readRecordProperty(db,STORE,run,'inputManifest',{signal}) : null;
  } finally {db.close();}
}

export async function listSourceVersions(scope, beforeId = Infinity, limit = 25) {
  const db=await openCbaIndexedDB();
  try{
    const [first,sequence]=await readSet(db,[original(scope),sequenceKey(scope)]);
    if(!first)return [];
    const newest = Math.min(sequence || 0, beforeId - 1);
    const oldest = Math.max(0, newest - limit + 1);
    const keys = [];
    for (let id = newest; id >= Math.max(1, oldest); id--) keys.push(versionPrefix(scope)+id+':summary');
    const summaries=await readSet(db,keys);
    if (oldest === 0 && newest >= 0) summaries.push({id:0,kind:'Original',...first.summary});
    return summaries;
  }finally{db.close();}
}

export async function previewSourceVersion(scope,id,comparisonId = null) {
  if(!Number.isSafeInteger(id)||id<0)throw Error('Invalid source version.');
  const db=await openCbaIndexedDB();
  try{
    const versionKey = key => key === 0 ? original(scope) : versionPrefix(scope)+key;
    const [target,sequence,...live]=await readSet(db,[versionKey(id),sequenceKey(scope),...liveKeys(scope),
      ...(comparisonId === null ? [] : [versionKey(comparisonId)])]);
    if(live[3]||live[4])throw Error('The source was deleted or storage cleanup is pending.');
    const current=comparisonId === null ? {rows:live[0],run:live[1],metadata:live[2]} : live[5];
    const [targetCount,currentCount]=await Promise.all([verify(db,scope,target),verify(db,scope,current)]);
    return {id,scope,comparisonId,sequence:sequence || 0,targetCount,currentCount,current,target,rowsChanged:!equal(current.rows,target.rows),runChanged:!equal(current.run,target.run),metadataChanged:!equal(current.metadata,target.metadata)};
  }finally{db.close();}
}

export async function restoreSourceVersion(scope,preview) {
  if(preview?.scope!==scope || preview.comparisonId !== null)throw Error('Open a comparison for the current source.');
  await flushArchitectureWrites(scope);
  return withArchitectureStorageCleanup(scope,async()=>{
    const db=await openCbaIndexedDB();
    try{
      const fresh=await previewSourceVersion(scope,preview.id);
      if(fresh.sequence !== preview.sequence || !equal(fresh.current,preview.current)||!equal(fresh.target,preview.target))throw Error('Source changed. Review a new comparison.');
      await publishVersion(db,scope,fresh,preview.id===0?original(scope):versionPrefix(scope)+preview.id,fresh.target,false);
    }finally{db.close();}
  });
}

async function publishVersion(db,scope,fresh,targetKey,expectedTarget,merging) {
  const tx=db.transaction(STORE,'readwrite'),done=transactionDone(tx),store=tx.objectStore(STORE);
  const keys=[...liveKeys(scope),sequenceKey(scope),targetKey];
  const reads=keys.map(key=>store.get(key));let failure;
  reads.at(-1).onsuccess=()=>{
    try{
      const [rows,run,metadata,deleted,cleanup,sequence,target]=reads.map(r=>r.result?.value);
      if((sequence || 0)!==fresh.sequence||deleted||cleanup||!equal({rows,run,metadata},fresh.current)||!equal(target,expectedTarget))throw Error('Concurrent edit detected. Reopen the comparison.');
      const at=new Date().toISOString(),prior=(sequence || 0)+1,restored=prior+1;
      function append(id,kind,record,count){
        const summary={id,kind,createdAt:at,rowCount:count,commitSha:record.metadata?.assuranceBaselineSha || record.metadata?.commitSha || record.summary?.commitSha || '',restoredFrom:kind==='Restored'?fresh.id:null, ...(merging && kind==='Merged' ? {file:expectedTarget.file,targetSha:expectedTarget.targetSha,operations:expectedTarget.counts,pagesKey:expectedTarget.pagesKey,pages:expectedTarget.pages} : {})};
        store.add({key:versionPrefix(scope)+id,value:{...record,summary}});
        store.add({key:versionPrefix(scope)+id+':summary',value:summary});
      }
      append(prior,merging?'Before merge':'Before restoration',fresh.current,fresh.currentCount);
      append(restored,merging?'Merged':'Restored',fresh.target,fresh.targetCount);
      store.put({key:sequenceKey(scope),value:restored});
      const values=[fresh.target.rows,fresh.target.run,fresh.target.metadata];
      liveKeys(scope).slice(0,3).forEach((key,i)=>{if(values[i]==null)store.delete(key);else store.put({key,value:values[i]});});
    }catch(error){failure=error;tx.abort();}
  };
  try{await done;}catch(error){throw failure || error;}
  notifyBackupDataChanged({db:db.name,stores:[STORE]});
}

export async function mergeReviewedSource(scope, stageKey, approvalId) {
  if (!stageKey.startsWith(scope+':assurance:proposal:')) throw Error('Invalid proposal scope.');
  await flushArchitectureWrites(scope);
  return withArchitectureStorageCleanup(scope, async () => {
    const db = await openCbaIndexedDB();
    try {
      const [proposal,checkpoint] = await readSet(db,[stageKey,original(scope)]);
      if (!checkpoint || !proposal || proposal.id !== approvalId) throw Error('Review the current proposal before merging.');
      const [currentCount,targetCount] = await Promise.all([verify(db,scope,proposal.base),verify(db,scope,proposal.result)]);
      if(proposal.pageHashes?.length!==proposal.pages)throw Error('Rebuild the proposal to verify the review record.');
      for(let i=0;i<proposal.pages;i++){
        const [page]=await readSet(db,[proposal.pagesKey+i]);
        if(!Array.isArray(page) || await digestText(JSON.stringify(page))!==proposal.pageHashes[i])throw Error('Review evidence changed. Rebuild the proposal.');
      }
      await publishVersion(db,scope,{sequence:proposal.sequence,current:proposal.base,target:proposal.result,currentCount,targetCount},stageKey,proposal,true);
    } finally { db.close(); }
  });
}
