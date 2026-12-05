// Clearing an ordinal run moves its discovery pointers, not its result pages.
// The tombstone and pointer move share one transaction; recovery needs no copy.
export function attachBoundedHazardReset(db,store,transaction){
 const matches=(run,scope)=>String(run.metadata.projectId)===String(scope.projectId)&&String(run.metadata.repoId)===String(scope.repoId);
 const resetKey=scope=>['reset',String(scope.projectId),String(scope.repoId)];
 return {
  readReset:scope=>db.get('heads',resetKey(scope)),
  async clearResults({projectId,repoId,expectedRunId,expectedRevision,contexts=[],reviewItems=[],resetScope='results',contextRepoId=repoId}){
   const scope={projectId,repoId},snapshotId=crypto.randomUUID();
   return transaction(['runs','heads'],async tx=>{
    const expected=await tx.objectStore('runs').get(expectedRunId);
    if(!expected || expected.clearedSnapshot || !matches(expected,scope) || expectedRevision && expectedRevision!==`${expected.id}:${expected.revision||0}:${expected.committed}`)throw Error('Saved STPA results changed. Reopen the clear-analysis dialog.');
    let cursor=await tx.objectStore('runs').openCursor(),runCount=0;
    while(cursor){const run=cursor.value;if(!run.clearedSnapshot&&matches(run,scope)){await cursor.update({...run,clearedSnapshot:snapshotId});runCount++;}cursor=await cursor.continue();}
    cursor=await tx.objectStore('heads').openCursor();
    while(cursor){const entry=cursor.value;
     if(entry.runId && !entry.clearedSnapshot && (await tx.objectStore('runs').get(entry.runId))?.clearedSnapshot===snapshotId){
      await tx.objectStore('heads').put({...entry,scope:['cleared',snapshotId,entry.scope],originalScope:entry.scope,clearedSnapshot:snapshotId});await cursor.delete();
     }cursor=await cursor.continue();
    }
    const snapshot={scope:resetKey(scope),format:'ordinal-v1',snapshotId,projectId,repoId,contextRepoId,contexts,reviewItems,resetScope,runCount,createdAt:new Date().toISOString()};
    if(new TextEncoder().encode(JSON.stringify(snapshot)).length>65536)throw Error('Recovery metadata exceeds the bounded snapshot limit. Export these review records before clearing.');
    await tx.objectStore('heads').put(snapshot);return snapshot;
   });
  },
  async restoreResults(scope){
   return transaction(['runs','heads'],async tx=>{
    const snapshot=await tx.objectStore('heads').get(resetKey(scope));if(!snapshot)throw Error('The saved recovery snapshot is unavailable.');
    if(snapshot.restored)return snapshot;
    let cursor=await tx.objectStore('runs').openCursor(),count=0;
    while(cursor){const run=cursor.value;if(matches(run,scope)){
     if(!run.clearedSnapshot)throw Error('New hazard results exist. Export or clear them before restoring the previous analysis.');
     if(run.clearedSnapshot===snapshot.snapshotId){const {clearedSnapshot,...restored}=run;await cursor.update(restored);count++;}
    }cursor=await cursor.continue();}
    if(count!==snapshot.runCount)throw Error('The recovery snapshot is incomplete.');
    cursor=await tx.objectStore('heads').openCursor(IDBKeyRange.bound(['cleared',snapshot.snapshotId],['cleared',snapshot.snapshotId,[]]));
    while(cursor){const {clearedSnapshot,originalScope,...entry}=cursor.value;await tx.objectStore('heads').put({...entry,scope:originalScope});await cursor.delete();cursor=await cursor.continue();}
    const restored={...snapshot,restored:true};await tx.objectStore('heads').put(restored);return restored;
   });
  },
 };
}
