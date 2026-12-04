import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE,flushArchitectureWrites} from '../code-architecture-assurance/codeArchitectureStorage';
import {inspectRecord,isChunkedRecord,transactionDone} from '../code-architecture-storage/chunkedRecord';

const checkpointKey = scope => scope + ':assurance:original-source-checkpoint';
const recordKeys = scope => [scope, scope + ':run', scope + ':metadata', scope + ':storage-deleted'];

export async function originalSourceCheckpoint(scope) {
  const db = await openCbaIndexedDB();
  try {
    const tx = db.transaction(STORE);
    const request = tx.objectStore(STORE).get(checkpointKey(scope));
    await transactionDone(tx);
    return request.result?.value?.summary || null;
  } finally {db.close();}
}

export async function protectSourceCheckpoint(scope, {baselineSha} = {}) {
  await flushArchitectureWrites(scope);
  const db = await openCbaIndexedDB();
  try {
    const read = db.transaction(STORE);
    const requests = recordKeys(scope).map(key => read.objectStore(STORE).get(key));
    await transactionDone(read);
    const [rows,run,metadata,deleted] = requests.map(request => request.result?.value);
    if (deleted || !rows) throw Error('This source has no saved architecture to protect.');
    const inspect = value => {
      if (!isChunkedRecord(value)) return inspectRecord(db,STORE,value);
      const prefix=value.root.split(':$part:')[0];
      if (prefix!==scope && !prefix.startsWith(scope+':')) throw Error('Source checkpoint references another architecture.');
      return inspectRecord(db,STORE,value,{prefix,verifyHashes:true});
    };
    const inspected = await inspect(rows);
    if(inspected.kind!=='array')throw Error('The saved architecture has an invalid row format.');
    if(run)await inspect(run);
    const commitSha=metadata?.commitSha || (/^[a-f0-9]{40}$/i.test(baselineSha || '') ? baselineSha : '');
    const summary={commitSha,createdAt:new Date().toISOString(),rowCount:inspected.count,hasRun:Boolean(run)};
    const write=db.transaction(STORE,'readwrite');
    const done=transactionDone(write);
    const store=write.objectStore(STORE);
    const check=recordKeys(scope).map(key=>store.get(key));
    let failure;
    check.at(-1).onsuccess=()=>{
      try {
        const before=[rows,run,metadata,deleted];
        if(check.some((request,index)=>JSON.stringify(request.result?.value)!==JSON.stringify(before[index])))throw Error('The architecture changed during capture. Retry with the current source.');
        store.add({key:checkpointKey(scope),value:{summary,rows,run,metadata}});
      } catch(error){failure=error;write.abort();}
    };
    try {await done;} catch(error){throw failure || error;}
    return summary;
  } finally {db.close();}
}
