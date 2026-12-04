import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {rawRecord,readRecordProperty} from '../code-architecture-storage/chunkedRecord';
import {historyKey} from './repositoryChangeHistory';

// Replay the monitored branch's first-parent sequence. A merge is applied once
// against its first parent; its other parents remain available in the audit log.
export async function manualReviewQueue(scope,repo,{offset=0,limit=10}={}) {
  const db=await openCbaIndexedDB(),key=historyKey(scope,repo);
  try {
    const root=await rawRecord(db,STORE,key);
    if(!root)return {root:null,commits:[],total:0};
    const sequence=await rawRecord(db,STORE,scope+':assurance:sequence') || 0;
    const summary=sequence?await rawRecord(db,STORE,scope+':assurance:version:'+sequence+':summary'):null;
    const metadata=await rawRecord(db,STORE,scope+':metadata');
    let baselineSha=summary?.commitSha || metadata?.assuranceBaselineSha || metadata?.commitSha;
    if(!baselineSha){const run=await rawRecord(db,STORE,scope+':run'),source=run&&await readRecordProperty(db,STORE,run,'source');if(source?.sourceType==='github')baselineSha=source.snapshotId;}
    baselineSha ||= root.anchorSha;
    let revision=root.cursor;
    const chain=[],seen=new Set();
    while(revision!==baselineSha){
      if(seen.has(revision))throw Error('Repository history contains a cycle.');
      seen.add(revision);
      const commit=await rawRecord(db,STORE,key+':commit:'+revision);
      if(!commit || !commit.parents.length)return {key,root,baselineSha,generation:sequence,next:null,total:0,commits:[],error:'The architecture baseline is outside the captured branch sequence. Reconcile the branch history before merging.'};
      chain.push(commit);revision=commit.parents[0];
    }
    const update=metadata?.assuranceUpdate;
    if(update?.automaticTotals&&!update.synchronized&&((update.targetSha!==chain.at(-1)?.sha) || update.pendingImpactCount>0 || !update.impactTargets))
      return {key,root,baselineSha,generation:sequence,next:null,total:chain.length,commits:[],error:'An automatic update is partially applied. Resume it or restore the last completed architecture version before reviewing commits in order.'};
    chain.reverse();
    return {key,root,baselineSha,generation:sequence,next:chain[0] || null,total:chain.length,commits:chain.slice(offset,offset+limit)};
  }finally{db.close();}
}

export async function assertManualReviewOrder(scope,repo,observation) {
  const queue=await manualReviewQueue(scope,repo);
  if(!queue.root)return null; // Legacy sources acquire a journal at their next verified check.
  if(queue.error)throw Error(queue.error);
  if(queue.root.capturePending || queue.root.lastError)throw Error('Wait for repository history capture before merging.');
  if(!queue.next || queue.next.sha!==observation.targetSha || queue.baselineSha!==observation.baselineSha)
    throw Error('Review and merge the oldest pending commit first.');
  const total=queue.next.comparisons.find(parent=>parent.parentSha===queue.baselineSha)?.total;
  if(observation.total!==undefined&&observation.total!==total)throw Error('The commit file count changed. Reopen the review queue.');
  return {key:queue.key,root:queue.root,baselineSha:queue.baselineSha,targetSha:queue.next.sha,total};
}

export async function assertCommitFile(scope,repo,observation,change,guard) {
  if(!guard)return;
  const db=await openCbaIndexedDB();
  try{
    for(let page=0;page<Math.ceil(guard.total/50);page++){
      const files=await rawRecord(db,STORE,guard.key+':commit:'+guard.targetSha+':'+guard.baselineSha+':'+page);
      if(!files)throw Error('Captured commit files are incomplete.');
      if(files.some(file=>file.path===change.path && file.kind===change.kind && file.previousPath===change.previousPath))return;
    }
    throw Error('This file does not belong to the oldest pending commit.');
  }finally{db.close();}
}
