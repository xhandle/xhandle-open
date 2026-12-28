import {isExcludedArchitecturePath} from '../code-architecture-context/architectureSourceScope';
import {assertManualReviewOrder} from './manualReviewQueue';
import {flushArchitectureWrites,openCbaIndexedDB,withArchitectureStorageCleanup,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {hydrateRecordRows,iterateRecordArray,inspectRecord,isChunkedRecord,requestValue,transactionDone,readRecordProperty,putRawRecord,createRecordVerificationSession} from '../code-architecture-storage/chunkedRecord';
import {digestText} from '../code-architecture-context/codeSourceAcquisition';
import {notifyBackupDataChanged} from '../../lib/localBackupEvents';
import {architectureFollowOnIdentity} from '../code-architecture-context/architectureFollowOnCheckpoint';

const original = scope => scope + ':assurance:original-source-checkpoint';
const versionPrefix = scope => scope + ':assurance:version:';
const sequenceKey = scope => scope + ':assurance:sequence';
const liveKeys = scope => [scope,scope+':run',scope+':metadata',scope+':storage-deleted',scope+':storage-cleanup-pending'];
const equal = (left,right) => JSON.stringify(left)===JSON.stringify(right);

async function readSet(db,keys) {
  const store=db.transaction(STORE).objectStore(STORE);
  return Promise.all(keys.map(key=>requestValue(store.get(key)).then(item=>item?.value)));
}

async function verify(db,scope,record,verificationSession) {
  if(!record || !record.rows)throw Error('The selected source version is unavailable.');
  async function check(value) {
    if(!isChunkedRecord(value))return inspectRecord(db,STORE,value);
    const prefix=value.root.split(':$part:')[0];
    if(prefix!==scope && !prefix.startsWith(scope+':run:'))throw Error('Source version contains a foreign record.');
    return inspectRecord(db,STORE,value,{prefix,verifyHashes:true,verificationSession});
  }
  const rows=await check(record.rows);
  if(rows.kind!=='array'||(record.summary && rows.count!==record.summary.rowCount))throw Error('Source version failed row validation.');
  if(record.run)await check(record.run);
  const update=record.metadata?.assuranceUpdate;
  if(update?.reviewed) {
    const status=await inspectRecord(db,STORE,update.reviewed,{prefix:scope+':assurance:reviewed-files',verifyHashes:true,verificationSession});
    if(status.kind!=='array'||status.count!==update.reviewedCount)throw Error('Version file-review history failed validation.');
  }
  if(update?.impactTargets){
    const targets=await inspectRecord(db,STORE,update.impactTargets,{prefix:scope+':assurance:impact-targets',verifyHashes:true,verificationSession});
    if(targets.kind!=='array'||targets.count!==update.impactTargetCount)throw Error('Version dependency tracking failed validation.');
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

// Staging needs a consistent current snapshot, not a restoration comparison.
// Publication still verifies both snapshots and rejects concurrent edits.
export async function sourceSnapshotForReview(scope) {
  const db=await openCbaIndexedDB();
  try {
    const [rows,run,metadata,deleted,cleanup,sequence,checkpoint]=await readSet(db,[...liveKeys(scope),sequenceKey(scope),original(scope)]);
    if(deleted || cleanup)throw Error('The source was deleted or storage cleanup is pending.');
    if(!rows || !checkpoint)throw Error('Protect the original source checkpoint before staging a review.');
    return {sequence:sequence || 0,current:{rows,run,metadata}};
  }finally{db.close();}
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
    const verificationSession=createRecordVerificationSession();
    const targetCount=await verify(db,scope,target,verificationSession);
    const currentCount=await verify(db,scope,current,verificationSession);
    return {id,scope,comparisonId,sequence:sequence || 0,targetCount,currentCount,current,target,rowsChanged:!equal(current.rows,target.rows),runChanged:!equal(current.run,target.run),metadataChanged:!equal(current.metadata,target.metadata)};
  }finally{db.close();}
}

export async function readSourceVersionRows(scope, sequence, expectedIdentity, signal) {
  if (!Number.isSafeInteger(sequence) || sequence < 0) return null;
  const db = await openCbaIndexedDB({signal});
  try {
    const [version] = await readSet(db, [sequence ? versionPrefix(scope) + sequence : original(scope)]);
    const rows = version?.rows;
    if (!rows || architectureFollowOnIdentity(isChunkedRecord(rows) ? rows.root : JSON.stringify(rows)) !== expectedIdentity) return null;
    return await hydrateRecordRows(db, STORE, rows, { signal, immutableEvidence:true });
  } finally { db.close(); }
}

// A partial merge has the baseline SHA but contains rows from the abandoned
// target. Follow automatic merge pairs back to the exact pre-update snapshot.
// Never roll back a manual merge, an unrelated edit or a missing history link.
export async function reconcileInterruptedSource(scope,{sequence,baselineSha,targetSha,signal}) {
  const db=await openCbaIndexedDB();
  const invalid=()=>Error('Cannot verify the last completed architecture. Review source version history before updating.');
  try {
    const [rows,run,metadata]=await readSet(db,liveKeys(scope));
    let expected={rows,run,metadata};
    for(let id=sequence;id>=2;id-=2){
      if(signal?.aborted)throw new DOMException('Automatic update stopped','AbortError');
      const [merged,before]=await readSet(db,[versionPrefix(scope)+id,versionPrefix(scope)+(id-1)]);
      const update=merged?.metadata?.assuranceUpdate;
      if(merged?.summary?.kind!=='Merged'||!merged.summary.automatic||merged.summary.targetSha!==targetSha||
          before?.summary?.kind!=='Before merge'||!update||update.synchronized||
          update.baselineSha!==baselineSha||update.targetSha!==targetSha||
          !equal({rows:merged.rows,run:merged.run,metadata:merged.metadata},expected))throw invalid();
      if(!before.metadata?.assuranceUpdate || before.metadata.assuranceUpdate.synchronized){
        const preview=await previewSourceVersion(scope,id-1);
        const sha=before.metadata?.assuranceBaselineSha || before.metadata?.commitSha || before.summary.commitSha;
        if((sha || (await originalBaseline()))!==baselineSha || preview.sequence!==sequence ||
            !equal(preview.current,{rows,run,metadata}) || !equal(preview.target,before))throw invalid();
        await restoreSourceVersion(scope,preview,signal);
        return sequence+2;
      }
      expected={rows:before.rows,run:before.run,metadata:before.metadata};
    }
    throw invalid();
  } finally {db.close();}

  async function originalBaseline(){
    const [checkpoint]=await readSet(db,[original(scope)]);
    return checkpoint?.summary?.commitSha;
  }
}

export async function restoreSourceVersion(scope,preview,signal) {
  if(preview?.scope!==scope || preview.comparisonId !== null)throw Error('Open a comparison for the current source.');
  await flushArchitectureWrites(scope);
  return withArchitectureStorageCleanup(scope,async()=>{
    const db=await openCbaIndexedDB();
    try{
      const fresh=await previewSourceVersion(scope,preview.id);
      if(fresh.sequence !== preview.sequence || !equal(fresh.current,preview.current)||!equal(fresh.target,preview.target))throw Error('Source changed. Review a new comparison.');
      if(signal?.aborted)throw new DOMException('Automatic update stopped','AbortError');
      await publishVersion(db,scope,fresh,preview.id===0?original(scope):versionPrefix(scope)+preview.id,fresh.target,false);
    }finally{db.close();}
  });
}

async function publishVersion(db,scope,fresh,targetKey,expectedTarget,merging,completion=false,additional=[]) {
  const tx=db.transaction(STORE,'readwrite'),done=transactionDone(tx),store=tx.objectStore(STORE);
  const keys=[...liveKeys(scope),sequenceKey(scope),targetKey,...additional.map(item=>item.key),...(fresh.manualGuard?[fresh.manualGuard.key]:[])];
  const reads=keys.map(key=>store.get(key));let failure;
  reads.at(-1).onsuccess=()=>{
    try{
      const [rows,run,metadata,deleted,cleanup,sequence,target,...others]=reads.map(r=>r.result?.value);
      if((sequence || 0)!==fresh.sequence||deleted||cleanup||!equal({rows,run,metadata},fresh.current)||!equal(target,expectedTarget))throw Error('Concurrent edit detected. Reopen the comparison.');
      if(fresh.manualGuard&&!equal(others.at(-1),fresh.manualGuard.root))throw Error('Repository history changed. Reopen the oldest pending review.');
      if(additional.some(({proposal},i)=>!equal(others[i],proposal)))throw Error('Concurrent review edit detected.');
      const at=new Date().toISOString();
      let restored=sequence || 0;
      function recordPair(fresh,expectedTarget){
        const prior=restored+1;
        restored=prior+1;
        function append(id,kind,record,count){
          const summary={id,kind,createdAt:at,rowCount:count,commitSha:record.metadata?.assuranceBaselineSha || record.metadata?.commitSha || record.summary?.commitSha || '',restoredFrom:kind==='Restored'?fresh.id:null, ...(completion && kind==='Automatic update' ? {automatic:record.metadata.automaticAssurance} : {}), ...(merging && kind==='Merged' ? {file:expectedTarget.file || 'Commit review',targetSha:expectedTarget.targetSha,automatic:expectedTarget.automatic || false,impact:expectedTarget.impact,operations:expectedTarget.counts,pagesKey:expectedTarget.pagesKey,pages:expectedTarget.pages} : {})};
          store.add({key:versionPrefix(scope)+id,value:{...record,summary}});
          store.add({key:versionPrefix(scope)+id+':summary',value:summary});
        }
        append(prior,expectedTarget.repair?'Before architecture repair':completion?'Before baseline update':merging?'Before merge':'Before restoration',fresh.current,fresh.currentCount);
        append(restored,expectedTarget.repair?'Architecture repair':completion?'Automatic update':merging?'Merged':'Restored',fresh.target,fresh.targetCount);
        if(merging&&expectedTarget.file){
          const impactKey=scope+':assurance:approved-impact:'+JSON.stringify(expectedTarget.file);
          if(expectedTarget.impactAssessment)store.put({key:impactKey,value:expectedTarget.impactAssessment});
          else store.delete(impactKey);
        }
      }
      recordPair(fresh,expectedTarget);
      for(const {proposal} of additional){
        recordPair({...fresh,current:proposal.base,target:proposal.result},proposal);
      }
      store.put({key:sequenceKey(scope),value:restored});
      const finalRecord=additional.at(-1)?.proposal.result || fresh.target;
      const values=[finalRecord.rows,finalRecord.run,finalRecord.metadata];
      liveKeys(scope).slice(0,3).forEach((key,i)=>{if(values[i]==null)store.delete(key);else store.put({key,value:values[i]});});
    }catch(error){failure=error;tx.abort();}
  };
  try{await done;}catch(error){throw failure || error;}
  notifyBackupDataChanged({db:db.name,stores:[STORE]});
}

export async function mergeReviewedSource(scope, stageKey, approvalId, extra=[], signal) {
  if (!stageKey.startsWith(scope+':assurance:proposal:')) throw Error('Invalid proposal scope.');
  await flushArchitectureWrites(scope);
  return withArchitectureStorageCleanup(scope, async () => {
    const db = await openCbaIndexedDB();
    try {
      const [proposal,checkpoint] = await readSet(db,[stageKey,original(scope)]);
      if (!checkpoint || !proposal || proposal.id !== approvalId) throw Error('Review the current proposal before merging.');
      const manualGuard=!proposal.automatic && proposal.repository ? await assertManualReviewOrder(scope,proposal.repository,{
        baselineSha:proposal.orderedReview?.baselineSha || proposal.base.metadata?.assuranceBaselineSha || proposal.base.metadata?.commitSha,targetSha:proposal.targetSha}) : null;
      const verificationSession=createRecordVerificationSession();
      const currentCount=await verify(db,scope,proposal.base,verificationSession);
      const targetCount=await verify(db,scope,proposal.result,verificationSession);
      if(proposal.pageHashes?.length!==proposal.pages)throw Error('Rebuild the proposal to verify the review record.');
      for(let i=0;i<proposal.pages;i++){
        const [page]=await readSet(db,[proposal.pagesKey+i]);
        if(!Array.isArray(page) || await digestText(JSON.stringify(page))!==proposal.pageHashes[i])throw Error('Review evidence changed. Rebuild the proposal.');
      }
      const additional=[];
      let previous=proposal;
      for(const {key,id} of extra){
        if(signal?.aborted)throw new DOMException('Automatic update stopped','AbortError');
        const [next]=await readSet(db,[key]);
        if(!key.startsWith(scope+':assurance:proposal:') || !next || next.id!==id ||
           !previous.automatic || !previous.unchangedReview || !next.automatic || !next.unchangedReview ||
           next.sequence!==previous.sequence+2 || next.targetSha!==proposal.targetSha ||
           !equal(next.base,previous.result) || next.pages!==0 || next.unmanaged ||
           !equal(next.result.rows,proposal.base.rows) || !equal(next.result.run,proposal.base.run))
          throw Error('Invalid unchanged file review chain.');
        await verify(db,scope,next.result,verificationSession);
        additional.push({key,proposal:next});
        previous=next;
      }
      if(signal?.aborted)throw new DOMException('Automatic update stopped','AbortError');
      await publishVersion(db,scope,{sequence:proposal.sequence,current:proposal.base,target:proposal.result,currentCount,targetCount,manualGuard},stageKey,proposal,true,false,additional);
    } finally { db.close(); }
  });
}

export async function completeAutomaticUpdate(scope, {sequence, expectedPaths, baselineSha, targetSha, report, signal, prepareFunctional}) {
  await flushArchitectureWrites(scope);
  return withArchitectureStorageCleanup(scope, async () => {
    const db = await openCbaIndexedDB();
    try {
      const fresh = await previewSourceVersion(scope, 0);
      const metadata = fresh.current.metadata || {};
      const update = metadata.assuranceUpdate;
      if (fresh.sequence !== sequence || update?.rowsRoot !== fresh.current.rows.root || update?.targetSha !== targetSha || update?.baselineSha !== baselineSha || !update.reviewed || expectedPaths.size!==report.files) {
        throw Error('The architecture changed during automatic analysis. Run a new repository check.');
      }
      // A resumed older run may already have reviewed some tests. Require
      // exact coverage of every current job even when those counts differ.
      const remaining=new Set(expectedPaths);
      for await(const batch of iterateRecordArray(db,STORE,update.reviewed,{signal})){
        for(const path of batch){
          if(!remaining.delete(path) && !isExcludedArchitecturePath(path))throw Error('Unexpected source review. Check the repository again.');
        }
      }
      if(remaining.size || update.pendingImpactCount!==0)throw Error('Architecture review is incomplete.');
      const verified=await prepareFunctional?.(fresh.current.rows);
      if(verified?.functional)report.functional=verified.functional;
      const rows=verified?.rows||fresh.current.rows;
      if(verified?.rows){
        const result=await inspectRecord(db,STORE,rows,{prefix:scope,verifyHashes:true,signal});
        if(result.kind!=='array'||result.count!==fresh.currentCount)throw Error('Functional update changed the source row count.');
      }
      const target = {...fresh.current,rows,metadata:{...metadata,commitSha:targetSha,
        ...(report.functional?{functionalProcessingError:''}:{}),
        ...(metadata.sourceType === 'github' ? {snapshotId:targetSha} : {}),
        assuranceBaselineSha:targetSha,assuranceUpdate:{...update,rowsRoot:rows.root,synchronized:true},
        automaticAssurance:{...report,targetSha,baselineSha,completedAt:new Date().toISOString()}}};
      const key = scope + ':assurance:automatic-completion:' + report.id;
      await putRawRecord(db, STORE, key, target);
      if (signal?.aborted) throw new DOMException('Automatic update stopped','AbortError');
      await publishVersion(db,scope,{...fresh,target,targetCount:fresh.currentCount},key,target,true,true);
      return activeSourceRevision(scope);
    } finally {db.close();}
  });
}

// Empty commits still receive an explicit review and an architecture version.
export async function confirmEmptyCommit(scope,repo,observation) {
  await flushArchitectureWrites(scope);
  return withArchitectureStorageCleanup(scope,async()=>{
    const db=await openCbaIndexedDB();
    try{
      const manualGuard=await assertManualReviewOrder(scope,repo,observation);
      if(!manualGuard)throw Error('Capture repository history before reviewing this commit.');
      const commit=await rawRecordForEmpty(db,manualGuard.key+':commit:'+observation.targetSha);
      if(commit.comparisons.find(parent=>parent.parentSha===observation.baselineSha)?.total!==0)throw Error('Review every changed file before completing this commit.');
      const fresh=await previewSourceVersion(scope,0);
      const target={...fresh.current,metadata:{...fresh.current.metadata,commitSha:observation.targetSha,assuranceBaselineSha:observation.targetSha}};
      const key=scope+':assurance:empty-review:'+crypto.randomUUID();
      await putRawRecord(db,STORE,key,target);
      await publishVersion(db,scope,{...fresh,target,targetCount:fresh.currentCount,manualGuard},key,target,true);
      return activeSourceRevision(scope);
    }finally{db.close();}
  });
}
async function rawRecordForEmpty(db,key){return (await requestValue(db.transaction(STORE).objectStore(STORE).get(key)))?.value;}

export async function completeUnchangedSource(scope,{sequence,baselineSha,targetSha,signal,plan}) {
  await flushArchitectureWrites(scope);
  return withArchitectureStorageCleanup(scope,async()=>{
    const db=await openCbaIndexedDB();
    try{
      const fresh=await previewSourceVersion(scope,0),metadata=fresh.current.metadata || {};
      const active=await activeSourceRevision(scope);
      if(fresh.sequence!==sequence || active.sequence!==sequence || active.commitSha!==baselineSha ||
        (metadata.assuranceUpdate&&!metadata.assuranceUpdate.synchronized))throw Error('The architecture changed. Check the current baseline again.');
      const report={id:crypto.randomUUID(),files:0,detectedFiles:(plan?.excludedTests || 0)+(plan?.excludedNonProduction || 0),plan,impactedFiles:0,counts:{new:0,modified:0,removed:0,impacted:0,unchangedFiles:0},
        targetSha,baselineSha,completedAt:new Date().toISOString(),reason:(plan?.excludedTests || plan?.excludedNonProduction)?'Only files outside the architecture scope changed.':'No file differences between pinned revisions.'};
      const target={...fresh.current,metadata:{...metadata,commitSha:targetSha,assuranceBaselineSha:targetSha,
        ...(metadata.sourceType==='github'?{snapshotId:targetSha}:{}),assuranceUpdate:null,automaticAssurance:report}};
      const key=scope+':assurance:automatic-completion:'+report.id;
      await putRawRecord(db,STORE,key,target);
      if(signal?.aborted)throw new DOMException('Automatic update stopped','AbortError');
      await publishVersion(db,scope,{...fresh,target,targetCount:fresh.currentCount},key,target,true,true);
      return {...report,revision:await activeSourceRevision(scope)};
    }finally{db.close();}
  });
}
