import {createAnalysisLookahead,independentLookahead} from './analysisLookahead';
import {deferAutomaticBackups} from '../../lib/localBackupEvents';
import {listGitHubSnapshot} from '../code-architecture-context/codeSourceAcquisition';
import {compareInventories} from './repositoryAssessment';
import {DependencyReviewScheduler} from './dependencyReviewScheduler';
import {assessSourceDiff} from './sourceDiffTriage';
import {baselineFileTypes,architectureFileType} from './baselineFileTypes';
import {withDiagnosticOperation} from '../../lib/diagnosticOperations';
import {openCbaIndexedDB, XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {iterateRecordArray, iterateRecordFields, rawRecord} from '../code-architecture-storage/chunkedRecord';
import {originalSourceCheckpoint, protectSourceCheckpoint} from './sourceCheckpoints';
import {activeSourceRevision,sourceSnapshotForReview,previewSourceVersion, completeAutomaticUpdate, completeUnchangedSource, mergeReviewedSource} from './sourceVersions';
import {proposalKey, stageSourceChange, supportsScopedFile, analyzeWithProvider, scopedProviderContext} from './incrementalSource';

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
  const affectedCallers = new Set(), dependencies = new Map();
  try {
    const rows = await rawRecord(db,STORE,scope,{signal});
    if (!rows) throw Error('This source has no saved architecture to update.');
    for await (const batch of iterateRecordFields(db,STORE,rows,['fromFile','toFile','lineage'],{signal})) {
      for (const row of batch) {
        if (row.fromFile && row.lineage?.impactedAtCommit === observation.targetSha && row.lineage?.impactAssessedAtCommit !== observation.targetSha) affectedCallers.add(row.fromFile);
        if (row.fromFile && row.fromFile !== row.toFile && fileJobs.get(row.toFile)?.kind === 'deleted') affectedCallers.add(row.fromFile);
        if (row.lineage?.status === 'historical') continue;
        if(row.fromFile && row.toFile && row.fromFile!==row.toFile){
          if(!dependencies.has(row.fromFile))dependencies.set(row.fromFile,new Set());
          dependencies.get(row.fromFile).add(row.toFile);
        }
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
        if((affectedCallers.has(path) || reviewed.has(path)) && !jobs.has(path))jobs.set(path,{kind:'modified',path,impacted:true,referenced:true});
      }
    }
    for(const path of affectedCallers){
      if(jobs.get(path)?.kind==='deleted')continue;
      jobs.set(path,{...(jobs.get(path)||{kind:'modified',path}),impacted:true,referenced:true});
      reviewed.delete(path);
    }
    return {jobs,reviewed,dependencies};
  } finally {db.close();}
}

async function applyUpdate({scope,repo,observation,openObservations,signal,onProgress,stage,assessDiff,inventory=listGitHubSnapshot}) {
  if (!observation.baselineSha || observation.origin === 'runner' || observation.coverage) {
    throw Error('Check the repository against its original commit before automatic updates.');
  }
  stopped(signal);
  const current = await activeSourceRevision(scope);
  if (current.sequence !== (observation.generation || 0) ||
      (current.commitSha && current.commitSha !== observation.baselineSha)) {
    throw Error('The baseline changed. Run a new repository check before automatic analysis.');
  }
  let interrupted;
  const stateDb=await openCbaIndexedDB();
  try{
    const metadata=await rawRecord(stateDb,STORE,scope+':metadata');
    const update=metadata?.assuranceUpdate;
    if(update&&!update.synchronized&&update.baselineSha===current.commitSha&&update.targetSha!==observation.targetSha)
      interrupted=update;
  }finally{stateDb.close();}
  if(interrupted){
    onProgress({status:'running',phase:'Preparing recovery',completed:0,updateStage:'recovery',updateTargetSha:interrupted.targetSha,latestTargetSha:observation.targetSha});
    const token=repo.token || (typeof localStorage!=='undefined' && localStorage.getItem('githubToken')) || '';
    const trees=new Map();
    const tree=async sha=>{
      stopped(signal);
      if(!trees.has(sha))trees.set(sha,await inventory(repo.owner,repo.repo,token,sha,signal));
      return trees.get(sha);
    };
    const changesBetween=async(before,after)=>compareInventories(await tree(before),await tree(after),{includeEntryEvidence:true});
    // Read all evidence before publishing recovery work. Pin both phases so a
    // moving branch cannot change their meaning partway through the update.
    const remaining=await changesBetween(observation.baselineSha,interrupted.targetSha);
    const next=await changesBetween(interrupted.targetSha,observation.targetSha);
    const runPhase=async(baselineSha,targetSha,changes,updateStage)=>{
      stopped(signal);
      const revision=await activeSourceRevision(scope);
      return applyUpdate({scope,repo,signal,onProgress:progress=>onProgress({...progress,updateStage,updateTargetSha:targetSha,latestTargetSha:observation.targetSha}),stage,assessDiff,inventory,
        observation:{...observation,baselineSha,targetSha,generation:revision.sequence,total:changes.length},
        openObservations:async()=>({get:async(_,key)=>changes.slice(key[1]*50,key[1]*50+50),close(){}})});
    };
    await runPhase(observation.baselineSha,interrupted.targetSha,remaining,'recovery');
    return runPhase(interrupted.targetSha,observation.targetSha,next,'latest');
  }
  if(!observation.total){
    if(current.commitSha===observation.targetSha)return {files:0,counts:{new:0,modified:0,removed:0,impacted:0,unchangedFiles:0},revision:current};
    if(!await originalSourceCheckpoint(scope))await protectSourceCheckpoint(scope,{baselineSha:observation.baselineSha});
    return completeUnchangedSource(scope,{sequence:current.sequence,baselineSha:observation.baselineSha,targetSha:observation.targetSha,signal});
  }
  onProgress({status:'running',phase:'Preparing scoped analysis',completed:0});
  const {jobs,reviewed,dependencies} = await architecturePlan(scope,observation,openObservations,signal);
  if (!await originalSourceCheckpoint(scope)) await protectSourceCheckpoint(scope,{baselineSha:observation.baselineSha});
  await previewSourceVersion(scope,0); // Verify recovery and live state once before this run.
  const fileScope = await baselineFileTypes(scope,signal);
  const scheduler=new DependencyReviewScheduler(dependencies,reviewed);
  const lookahead=stage===stageSourceChange ? createAnalysisLookahead({prepare:scopedProviderContext,analyze:analyzeWithProvider,signal}) : null;
  try {
  while([...jobs.keys()].some(path=>!reviewed.has(path))) {
    const change=jobs.get(scheduler.next([...jobs.keys()].filter(path=>!reviewed.has(path))));
    const completed=[...jobs.keys()].filter(path=>reviewed.has(path)).length;
    stopped(signal);
    if (!reviewed.has(change.path)) {
      scheduler.begin(change.path);
      const source = supportsScopedFile(change.path);
      let diffAssessment;
      if(change.kind==='added'){
        if(!fileScope.types.length)throw Object.assign(new Error('The baseline file types are unavailable. Restore the baseline analysis selection before analyzing new files.'),{code:'BASELINE_FILE_TYPES_UNAVAILABLE'});
        const type=architectureFileType(change.path);
        if(!fileScope.types.includes(type))diffAssessment={decision:'outside-scope',evidence:{version:1,method:'baseline-file-type-filter-v1',decision:'outside-scope',path:change.path,baselineSha:observation.baselineSha,targetSha:observation.targetSha,fileType:type,baselineFileTypes:fileScope.types,scopeMethod:fileScope.method,reason:'This new file type was not considered in the baseline analysis.'}};
      }
      if(change.kind==='modified' && !change.impacted && !documentation(change.path)){
        onProgress({status:'running',phase:'Checking architecture impact of the source diff',path:change.path,completed,total:jobs.size});
        diffAssessment=await assessDiff({scope,repo,observation,change,signal});
        stopped(signal);
      }
      const noArchitecture = !source && !change.referenced && documentation(change.path);
      onProgress({status:'running',phase:diffAssessment?.decision==='outside-scope'?'Recording new file outside baseline types':diffAssessment?.decision==='no-impact'?'Retaining architecture: diff has no impact':change.impacted ? 'Analyzing impacted architecture' : 'Analyzing changed source',
        path:change.path,completed,total:jobs.size});
      const revision = await activeSourceRevision(scope);
      const observed = {...observation,generation:revision.sequence};
      const progressBase = {path:change.path,completed,total:jobs.size};
      const args = {scope,repo,observation:observed,change,signal,diffAssessment,deferBaselineAdvance:true,automatic:true,
        provider:!noArchitecture && (change.impacted || !change.path.endsWith('.py')) && change.kind !== 'deleted',
        reviewReason:noArchitecture ? 'Documentation assessment found no saved architecture relationships for this file.' : undefined,
        onProgress:progress => onProgress({...progress,status:'running',...progressBase,
          phase:progress.message || 'Analyzing scoped architecture'})};
      if(lookahead){
        args.analyze=lookahead.consume;
        if(!lookahead.busy){
          const pending=[...jobs.keys()].filter(path=>!reviewed.has(path));
          const eligible=pending.filter(path=>{
            const job=jobs.get(path);
            return supportsScopedFile(path) && !path.endsWith('.py') &&
              (job.impacted || (job.kind==='added' && fileScope.types.includes(architectureFileType(path))));
          });
          const candidate=eligible.find(path=>independentLookahead(change.path,[path,...pending.filter(other=>other!==path)],scheduler.dependencies)===path);
          if(candidate){
            const snapshot=await sourceSnapshotForReview(scope);
            lookahead.start({scope,repo,observation:observed,change:jobs.get(candidate),baseRows:snapshot.current.rows});
          }
        }
      }
      let proposal = await stage(args);
      if (source && change.kind !== 'deleted' && !args.provider && (proposal.unmanaged || proposal.sourceChanged)) {
        proposal = await stage({...args,provider:true,semanticChanges:proposal.changedSymbols});
      }
      stopped(signal);
      if (proposal.unmanaged) throw Error('Scoped analysis could not reconcile all relationships for ' + change.path + '. Review its proposal manually.');
      await mergeReviewedSource(scope,proposalKey(scope,observed,change),proposal.id);
      reviewed.add(change.path);
      scheduler.completed(change.path);
      for (const path of proposal.impactFiles || []) {
        if(path===change.path || jobs.get(path)?.kind==='deleted')continue;
        scheduler.invalidatedBy(path,change.path);
        jobs.set(path,{...(jobs.get(path)||{kind:'modified',path}),impacted:true,referenced:true});
        reviewed.delete(path);
      }
    }
    onProgress({status:'running',phase:'Architecture updated',path:change.path,completed:[...jobs.keys()].filter(path=>reviewed.has(path)).length,total:jobs.size});
  }
  } finally {await lookahead?.close();}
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

export async function runAutomaticArchitectureUpdate({stage=stageSourceChange,assessDiff=assessSourceDiff,onProgress=()=>{},...options}) {
  const run = async () => {
    const release=deferAutomaticBackups();
    try {return await applyUpdate({...options,stage,assessDiff,onProgress});}
    finally {release();}
  };
  return withDiagnosticOperation('architecture.automatic-update',{},async () => {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request('xhandle:automatic-architecture:' + options.scope,{ifAvailable:true},lock => {
        if (!lock) throw Error('An architecture update is already running for this source in another window.');
        return run();
      });
    }
    return run();
  });
}
