import {openCbaIndexedDB, XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {iterateRecordArray, rawRecord} from '../code-architecture-storage/chunkedRecord';
import {originalSourceCheckpoint, protectSourceCheckpoint} from './sourceCheckpoints';
import {activeSourceRevision, completeAutomaticUpdate, completeUnchangedSource, mergeReviewedSource} from './sourceVersions';
import {proposalKey, stageSourceChange, supportsScopedFile} from './incrementalSource';

const documentation = path => /(?:\.(?:md|txt|rst|adoc)|(?:^|\/)(?:LICENSE|NOTICE)(?:\.[^/]*)?)$/i.test(path);
const stopped = signal => {if (signal?.aborted) throw new DOMException('Automatic update stopped','AbortError');};

async function architecturePlan(scope, observation, openObservations, signal) {
  const jobs = new Map();
  const observations = await openObservations();
  try {
    for (let page = 0; page < Math.ceil(observation.total / 50); page++) {
      stopped(signal);
      const changes = await observations.get('changes',[observation.id,page]);
      if (!changes) throw Error('A changed-file page is missing. Check the repository again.');
      for (const change of changes) jobs.set(change.path,{...change,impacted:false,referenced:false});
    }
  } finally {observations.close();}
  const fileJobs = new Map([...jobs.values()].flatMap(change => [change.path,change.previousPath].filter(Boolean).map(path => [path,change])));
  const db = await openCbaIndexedDB();
  try {
    const rows = await rawRecord(db,STORE,scope,{signal});
    if (!rows) throw Error('This source has no saved architecture to update.');
    for await (const batch of iterateRecordArray(db,STORE,rows,{signal})) {
      for (const row of batch) {
        if (row.lineage?.status === 'historical') continue;
        const paths = [row.fromFile,row.toFile].filter(Boolean);
        for (const path of paths) if (fileJobs.has(path)) fileJobs.get(path).referenced = true;
      }
    }
    const metadata = await rawRecord(db,STORE,scope + ':metadata',{signal});
    const update = metadata?.assuranceUpdate;
    const reviewed = new Set();
    if (update?.rowsRoot && update.rowsRoot === rows.root && update?.baselineSha === observation.baselineSha && update?.targetSha === observation.targetSha && update.reviewed) {
      if(!update.synchronized && update.reviewedCount && !update.impactTargets)throw Error('This interrupted update predates saved dependency tracking. Restore the last completed architecture version before retrying.');
      for await (const batch of iterateRecordArray(db,STORE,update.reviewed,{signal})) for (const path of batch) reviewed.add(path);
      if(update.impactTargets)for await(const batch of iterateRecordArray(db,STORE,update.impactTargets,{signal}))for(const path of batch){
        if(!jobs.has(path))jobs.set(path,{kind:'modified',path,impacted:true,referenced:true});
      }
    }
    return {jobs,reviewed};
  } finally {db.close();}
}

async function applyUpdate({scope,repo,observation,openObservations,signal,onProgress,stage}) {
  if (!observation.baselineSha || observation.origin === 'runner' || observation.coverage) {
    throw Error('Check the repository against its original commit before automatic updates.');
  }
  stopped(signal);
  const current = await activeSourceRevision(scope);
  if (current.sequence !== (observation.generation || 0) ||
      (current.commitSha && current.commitSha !== observation.baselineSha)) {
    throw Error('The baseline changed. Run a new repository check before automatic analysis.');
  }
  const stateDb=await openCbaIndexedDB();
  try{
    const metadata=await rawRecord(stateDb,STORE,scope+':metadata');
    const update=metadata?.assuranceUpdate;
    if(update&&!update.synchronized&&update.baselineSha===current.commitSha&&update.targetSha!==observation.targetSha)
      throw Error('A previous automatic update is partially applied to another revision. Restore the last completed architecture version before updating to the new repository head.');
  }finally{stateDb.close();}
  if(!observation.total){
    if(current.commitSha===observation.targetSha)return {files:0,counts:{new:0,modified:0,removed:0,impacted:0,unchangedFiles:0},revision:current};
    if(!await originalSourceCheckpoint(scope))await protectSourceCheckpoint(scope,{baselineSha:observation.baselineSha});
    return completeUnchangedSource(scope,{sequence:current.sequence,baselineSha:observation.baselineSha,targetSha:observation.targetSha,signal});
  }
  onProgress({status:'running',phase:'Preparing scoped analysis',completed:0});
  const {jobs,reviewed} = await architecturePlan(scope,observation,openObservations,signal);
  if (!await originalSourceCheckpoint(scope)) await protectSourceCheckpoint(scope,{baselineSha:observation.baselineSha});
  let completed = 0;
  for (const change of jobs.values()) {
    stopped(signal);
    if (!reviewed.has(change.path)) {
      const source = supportsScopedFile(change.path);
      const noArchitecture = !source && !change.referenced && documentation(change.path);
      onProgress({status:'running',phase:change.impacted ? 'Analyzing impacted architecture' : 'Analyzing changed source',
        path:change.path,completed,total:jobs.size});
      const revision = await activeSourceRevision(scope);
      const observed = {...observation,generation:revision.sequence};
      const progressBase = {path:change.path,completed,total:jobs.size};
      const args = {scope,repo,observation:observed,change,signal,deferBaselineAdvance:true,automatic:true,
        provider:!noArchitecture && (change.impacted || !change.path.endsWith('.py')) && change.kind !== 'deleted',
        reviewReason:noArchitecture ? 'Documentation assessment found no saved architecture relationships for this file.' : undefined,
        onProgress:progress => onProgress({status:'running',...progressBase,
          phase:progress.message || 'Analyzing scoped architecture'})};
      let proposal = await stage(args);
      if (source && change.kind !== 'deleted' && !args.provider && (proposal.unmanaged || proposal.sourceChanged)) {
        proposal = await stage({...args,provider:true,semanticChanges:proposal.changedSymbols});
      }
      stopped(signal);
      if (proposal.unmanaged) throw Error('Scoped analysis could not reconcile all relationships for ' + change.path + '. Review its proposal manually.');
      for (const path of proposal.impactFiles || []) {
        if (path !== change.path && !jobs.has(path)) jobs.set(path,{kind:'modified',path,impacted:true,referenced:true});
      }
      await mergeReviewedSource(scope,proposalKey(scope,observed,change),proposal.id);
      reviewed.add(change.path);
    }
    completed++;
    onProgress({status:'running',phase:'Architecture updated',path:change.path,completed,total:jobs.size});
  }
  stopped(signal);
  const db = await openCbaIndexedDB();
  let counts;
  try { counts = (await rawRecord(db,STORE,scope + ':metadata')).assuranceUpdate.automaticTotals ||
    {new:0,modified:0,removed:0,impacted:0,unchangedFiles:0}; } finally {db.close();}
  const latest = await activeSourceRevision(scope);
  const report = {id:crypto.randomUUID(),files:jobs.size,impactedFiles:[...jobs.values()].filter(job => job.impacted).length,detectedFiles:observation.total,counts};
  const revision = await completeAutomaticUpdate(scope,{sequence:latest.sequence,baselineSha:observation.baselineSha,
    targetSha:observation.targetSha,report,signal});
  return {...report,revision};
}

export async function runAutomaticArchitectureUpdate({stage=stageSourceChange,onProgress=()=>{},...options}) {
  const run = () => applyUpdate({...options,stage,onProgress});
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('xhandle:automatic-architecture:' + options.scope,{ifAvailable:true},lock => {
      if (!lock) throw Error('An architecture update is already running for this source in another window.');
      return run();
    });
  }
  return run();
}
