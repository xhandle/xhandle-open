import {relationshipIndex,pinnedReviewReader} from './repositoryReviewPlan';
import {reviewRowCache} from './reviewRowCache';
import {isExcludedArchitecturePath,isTestSourcePath,architectureExclusionReason} from '../code-architecture-context/architectureSourceScope';
import {createAnalysisLookahead,independentCandidates} from './analysisLookahead';
import {assuranceLookaheadLimit} from './assuranceCapacity';
import {deferAutomaticBackups} from '../../lib/localBackupEvents';
import {DependencyReviewScheduler} from './dependencyReviewScheduler';
import {assessDiagnosticSource,diagnosticCandidate} from './diagnosticSourceImpact';
import {assessNpmPair} from './npmDependencyImpact';
import {assessSourceDiff} from './sourceDiffTriage';
import {baselineFileTypes,architectureFileType} from './baselineFileTypes';
import {withDiagnosticOperation} from '../../lib/diagnosticOperations';
import {openCbaIndexedDB, XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {hydrateRecordRows,stageRecord,iterateRecordArray, iterateRecordFields, rawRecord} from '../code-architecture-storage/chunkedRecord';
import {originalSourceCheckpoint, protectSourceCheckpoint} from './sourceCheckpoints';
import {reconcileInterruptedSource,activeSourceRevision,sourceSnapshotForReview,previewSourceVersion, completeAutomaticUpdate, completeUnchangedSource, mergeReviewedSource} from './sourceVersions';
import {proposalKey, stageSourceChange, supportsScopedFile, analyzeWithProvider, scopedProviderContext} from './incrementalSource';

const documentation = path => /(?:\.(?:md|txt|rst|adoc)|(?:^|\/)(?:LICENSE|NOTICE)(?:\.[^/]*)?)$/i.test(path);
const stopped = signal => {if (signal?.aborted) throw new DOMException('Automatic update stopped','AbortError');};

async function netChanges(observation,openObservations,signal) {
  if(!Number.isSafeInteger(observation.total)||observation.total<0||!/^[a-f0-9]{40}$/i.test(observation.targetSha))
    throw Error('A complete pinned repository comparison is required.');
  if(!observation.total)return new Map();
  const jobs = new Map();
  const observations = await openObservations();
  try {
    for (let page = 0; page < Math.ceil(observation.total / 50); page++) {
      stopped(signal);
      const changes = await observations.get('changes',[observation.id,page]);
      if(!Array.isArray(changes)||changes.length!==Math.min(50,observation.total-page*50))
        throw Error('A changed-file page is missing. Check the repository again.');
      for(const change of changes){
        if(!change?.path||jobs.has(change.path)||!['added','modified','deleted','renamed'].includes(change.kind)||
           (change.kind==='renamed'&&!change.previousPath))throw Error('Invalid or duplicate net source change.');
        jobs.set(change.path,{...change,impacted:false,referenced:false});
      }
    }
  } finally {observations.close();}
  return jobs;
}

async function architecturePlan(scope, observation, jobs, signal) {
  const fileJobs = new Map([...jobs.values()].flatMap(change => [change.path,change.previousPath].filter(Boolean).map(path => [path,change])));
  const db = await openCbaIndexedDB();
  const pendingCallers=new Set(),index=relationshipIndex();
  let rowCount=0,hasFunctionalModel=false;
  const affectedCallers = new Set(), dependencies = new Map();
  try {
    const rows = await rawRecord(db,STORE,scope,{signal});
    if (!rows) throw Error('This source has no saved architecture to update.');
    // Stop fetching functional annotations after establishing that this
    // source has a model. Detailed-only sources never need a full hydration.
    const fields=['fromFile','toFile','lineage','functionalAbstraction'];
    for await (const batch of iterateRecordFields(db,STORE,rows,fields,{signal})) {
      if(!hasFunctionalModel&&batch.some(row=>row.functionalAbstraction)){
        hasFunctionalModel=true;
        fields.pop();
      }
      rowCount+=batch.length;
      for (const row of batch) {
        index.add(row);
        if (isExcludedArchitecturePath(row.fromFile)) {
          // Excluded callers cannot invalidate production work. A removed file
          // that owns saved rows still needs metadata-only retirement.
          if(row.lineage?.status!=='historical' && fileJobs.has(row.fromFile))fileJobs.get(row.fromFile).referenced=true;
          continue;
        }
        if (row.fromFile && row.lineage?.impactedAtCommit === observation.targetSha && row.lineage?.impactAssessedAtCommit !== observation.targetSha) {affectedCallers.add(row.fromFile);pendingCallers.add(row.fromFile);}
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
        if(!isExcludedArchitecturePath(path) && (affectedCallers.has(path) || reviewed.has(path)) && !jobs.has(path))jobs.set(path,{kind:'modified',path,impacted:true,referenced:true});
      }
    }
    for(const path of affectedCallers){
      if(jobs.get(path)?.kind==='deleted')continue;
      jobs.set(path,{...(jobs.get(path)||{kind:'modified',path}),impacted:true,referenced:true});
      reviewed.delete(path);
    }
    return {jobs,reviewed,dependencies,hasFunctionalModel,rowIndex:{root:rows.root,rowCount,pendingCallers,relationships:index.finish(rows.root)}};
  } finally {db.close();}
}

async function applyUpdate({repositoryMode,repositoryTools,scope,repo,observation,openObservations,signal,onProgress:emit,stage,assessDiff}) {
  if (!observation.baselineSha || observation.origin === 'runner' || observation.coverage) {
    throw Error('Check the repository against its original commit before automatic updates.');
  }
  stopped(signal);
  const current = await activeSourceRevision(scope);
  if (current.sequence !== (observation.generation || 0) ||
      (current.commitSha && current.commitSha !== observation.baselineSha)) {
    throw Error('The baseline changed. Run a new repository check before automatic analysis.');
  }
  // Validate all pages of the pinned comparison before touching partial work.
  const jobs=await netChanges(observation,openObservations,signal);
  const countsByKind={added:0,modified:0,deleted:0,renamed:0};
  for(const job of jobs.values())countsByKind[job.kind]++;
  if(observation.counts && Object.keys(countsByKind).some(kind=>countsByKind[kind]!==observation.counts[kind]))
    throw Error('The net file comparison changed. Check the repository again.');
  // Normalize moves into excluded paths as removal of the old source.
  // Keep deletions until we know whether any stored rows need retirement.
  let excludedTests=0,excludedNonProduction=0;
  const exclusions=[];
  const recordExclusion=path=>{
    if(isTestSourcePath(path))excludedTests++;else excludedNonProduction++;
    exclusions.push({path,reason:architectureExclusionReason(path)});
  };
  for(const [path,job] of jobs){
    if(!isExcludedArchitecturePath(path))continue;
    if(job.kind==='deleted')continue;
    jobs.delete(path);
    if(job.previousPath){
      jobs.set(job.previousPath,{kind:'deleted',path:job.previousPath,impacted:false,referenced:false});
    }else recordExclusion(path);
  }
  let sequence=current.sequence,previousTarget,pendingPublication;
  const stateDb=await openCbaIndexedDB();
  try{
    const metadata=await rawRecord(stateDb,STORE,scope+':metadata',{signal});
    const update=metadata?.assuranceUpdate;
    if(update&&!update.synchronized){
      if(update.baselineSha!==observation.baselineSha)throw Error('The interrupted baseline changed. Check the repository again.');
      if(update.targetSha!==observation.targetSha)previousTarget=update.targetSha;
      else if(update.repositoryReview?.publication)pendingPublication=update.repositoryReview.publication;
    }
  }finally{stateDb.close();}
  const plan={...countsByKind,baselineSha:observation.baselineSha,targetSha:observation.targetSha,previousTarget,
    excludedTests,excludedNonProduction,exclusions,resumed:0,reused:0,additional:0};
  let lookahead;
  const onProgress=progress=>emit({...progress,plan:{...plan,...(lookahead && {lookahead:lookahead.progress})},updateStage:'aggregate',updateTargetSha:observation.targetSha});
  stopped(signal);
  if(previousTarget){
    onProgress({status:'running',phase:'Verifying completed baseline',completed:0});
    sequence=await reconcileInterruptedSource(scope,{sequence,baselineSha:observation.baselineSha,targetSha:previousTarget,signal});
  }
  stopped(signal);
  if(pendingPublication){
    // A repository merge already committed all rows. Only finalize that exact
    // merge, even if the application restarted with repository mode disabled.
    const {report,changes,paths,mergeSequence}=pendingPublication;
    if(mergeSequence!==sequence || changes.length!==jobs.size ||
       changes.some(([path,kind])=>jobs.get(path)?.kind!==kind) ||
       paths.length!==report.files || [...jobs.keys()].some(path=>!paths.includes(path)))
      throw Error('The interrupted repository comparison changed. Check source history.');
    onProgress({status:'running',phase:'Completing saved repository update',completed:paths.length,total:paths.length});
    const revision=await completeAutomaticUpdate(scope,{sequence,expectedPaths:new Set(paths),baselineSha:observation.baselineSha,
      targetSha:observation.targetSha,report,signal});
    return {...report,revision};
  }
  if(!observation.total){
    if(current.commitSha===observation.targetSha)return {files:0,counts:{new:0,modified:0,removed:0,impacted:0,unchangedFiles:0},plan,revision:{...current,sequence}};
    if(!await originalSourceCheckpoint(scope))await protectSourceCheckpoint(scope,{baselineSha:observation.baselineSha});
    return completeUnchangedSource(scope,{sequence,baselineSha:observation.baselineSha,targetSha:observation.targetSha,signal});
  }
  onProgress({status:'running',phase:'Preparing scoped analysis',completed:0});
  onProgress({status:'running',phase:'Indexing dependencies across the repository comparison',completed:0});
  const changedPaths=new Set(jobs.keys());
  const {reviewed,dependencies,rowIndex,hasFunctionalModel} = await architecturePlan(scope,observation,jobs,signal);
  for(const [path,job] of jobs){
    if(isExcludedArchitecturePath(path) && job.kind==='deleted' && !job.referenced && !reviewed.has(path)){
      jobs.delete(path);
      recordExclusion(path);
      plan.excludedTests=excludedTests;plan.excludedNonProduction=excludedNonProduction;
    }
  }
  const repositoryReview=repositoryMode && [...jobs.values()].every(change=>['added','modified'].includes(change.kind));
  if(repositoryReview){
    // Changing a target can affect an unchanged caller. Only follow direct
    // active edges into the original diff, never recursively expand the graph.
    for(const [path,targets] of dependencies){
      if(jobs.has(path)||isExcludedArchitecturePath(path))continue;
      for(const dependency of targets)if(changedPaths.has(dependency)){
        jobs.set(path,{kind:'modified',path,impacted:true,referenced:true});
        break;
      }
    }
  }
  const inScope=observation.total-plan.excludedTests-plan.excludedNonProduction;
  plan.resumed=[...jobs.keys()].filter(path=>reviewed.has(path)).length;
  plan.additional=jobs.size-inScope;
  if (!await originalSourceCheckpoint(scope)) await protectSourceCheckpoint(scope,{baselineSha:observation.baselineSha});
  if(!jobs.size && !reviewed.size){
    return completeUnchangedSource(scope,{sequence,baselineSha:observation.baselineSha,targetSha:observation.targetSha,signal,plan});
  }
  const start=await previewSourceVersion(scope,0);
  if(start.sequence!==sequence)throw Error('The architecture changed while planning. Check the repository again.');
  if(repositoryReview){
    const {savedRepositoryUpdate}=await import('./savedRepositoryUpdate');
    return savedRepositoryUpdate({scope,repo,start,jobs,changedPaths,plan,signal,onProgress,read:repositoryTools?.read,request:repositoryTools?.request});
  }
  const fileScope = await baselineFileTypes(scope,signal);
  rowIndex.readMetadata=reviewRowCache(['rowRef','fromFile','toFile','lineage']);
  const readRelationships=reviewRowCache(['fromFile','toFile','from','to','action','lineage']);
  const pairedAssessments=new Map();
  function knownAssessment(change) {
    if(change.kind==='added'){
      if(!fileScope.types.length)throw Object.assign(new Error('The baseline file types are unavailable. Restore the baseline analysis selection before analyzing new files.'),{code:'BASELINE_FILE_TYPES_UNAVAILABLE'});
      const type=architectureFileType(change.path);
      if(!fileScope.types.includes(type))return {decision:'outside-scope',evidence:{version:1,method:'baseline-file-type-filter-v1',decision:'outside-scope',path:change.path,baselineSha:observation.baselineSha,targetSha:observation.targetSha,fileType:type,baselineFileTypes:fileScope.types,scopeMethod:fileScope.method,reason:'This new file type was not considered in the baseline analysis.'}};
    }
    return pairedAssessments.get(change.path);
  }
  const scheduler=new DependencyReviewScheduler(dependencies,reviewed);
  scheduler.plan(jobs.keys());
  const readFile=pinnedReviewReader();
  const endpoints=new Map();
  lookahead=stage===stageSourceChange ? createAnalysisLookahead({
    prepare:args=>scopedProviderContext({...args,endpoints,relationships:rowIndex.relationships}),
    analyze:args=>analyzeWithProvider({...args,endpoints,readFile,relationships:rowIndex.relationships}),signal,limit:assuranceLookaheadLimit,
  }) : null;
  const deferred=new Map();
  const pending=()=>[...jobs.keys()].filter(path=>!reviewed.has(path)&&!deferred.has(path));
  const deferCallers=()=>{
    if(!deferred.size)return;
    let changed=true;
    while(changed){
      changed=false;
      for(const [caller,targets] of scheduler.dependencies){
        const dependency=[...targets].find(path=>deferred.has(path));
        if(!dependency || deferred.has(caller))continue;
        jobs.set(caller,jobs.get(caller)||{kind:'modified',path:caller,impacted:true,referenced:true});
        reviewed.delete(caller);
        deferred.set(caller,{path:caller,reason:'Waiting for review of '+dependency,dependency});
        changed=true;
      }
    }
  };
  try {
  for(;;) {
    const remaining=pending();
    if(!remaining.length)break;
    const change=jobs.get(scheduler.next(remaining));
    const completed=[...jobs.keys()].filter(path=>reviewed.has(path)).length;
    stopped(signal);
    if (!reviewed.has(change.path)) {
      scheduler.begin(change.path);
      try {
      const source = supportsScopedFile(change.path);
      let diffAssessment=knownAssessment(change);
      if(!diffAssessment && diagnosticCandidate(change)){
        onProgress({status:'running',phase:'Checking diagnostic script for application impact',path:change.path,completed,total:jobs.size});
        diffAssessment=await assessDiagnosticSource({repo,change,observation,signal});
        stopped(signal);
      }
      if(change.kind==='modified' && !change.impacted && !documentation(change.path)){
        onProgress({status:'running',phase:'Checking architecture impact of the source diff',path:change.path,completed,total:jobs.size});
        if(!pairedAssessments.has(change.path)){
          const pair=await assessNpmPair({repo,observation,change,jobs,signal});
          if(pair)for(const [path,result] of pair)pairedAssessments.set(path,result);
        }
        if(lookahead?.has(change.path)){
          const snapshot=await sourceSnapshotForReview(scope);
          if(snapshot.sequence!==sequence)throw Error('The architecture changed during analysis. Check the repository again.');
          diffAssessment=await lookahead.assessment({scope,observation,change,baseRows:snapshot.current.rows});
        }
        diffAssessment=pairedAssessments.get(change.path) || diffAssessment || await assessDiff({scope,repo,observation,change,signal,readRelationships,readFile,relationships:rowIndex.relationships});
        stopped(signal);
      }
      const noArchitecture = !source && !change.referenced && documentation(change.path);
      onProgress({status:'running',phase:diffAssessment?.decision==='outside-scope'?'Recording new file outside baseline types':diffAssessment?.decision==='no-impact'?'Retaining architecture: diff has no impact':change.impacted ? 'Analyzing impacted architecture' : 'Analyzing changed source',
        path:change.path,completed,total:jobs.size});
      const revision = await activeSourceRevision(scope);
      if(revision.sequence!==sequence)throw Error('The architecture changed during analysis. Check the repository again.');
      const observed = {...observation,generation:revision.sequence,previousTarget};
      const progressBase = {path:change.path,completed,total:jobs.size,impactReason:change.impactReason};
      const args = {scope,repo,rowIndex,observation:observed,change,signal,diffAssessment,deferBaselineAdvance:true,automatic:true,
        provider:!noArchitecture && (change.impacted || !change.path.endsWith('.py')) && change.kind !== 'deleted',
        reviewReason:noArchitecture ? 'Documentation assessment found no saved architecture relationships for this file.' : undefined,
        onProgress:progress => onProgress({...progress,status:'running',...progressBase,
          phase:progress.message || 'Analyzing scoped architecture'})};
      if(lookahead){
        args.analyze=lookahead.consume;
        await lookahead.promote(change.path,args.provider && !['outside-scope','no-impact'].includes(diffAssessment?.decision));
        if(lookahead.available){
          const eligible=remaining.filter(path=>{
            const job=jobs.get(path);
            return !lookahead.has(path) && job.kind!=='deleted' && !diagnosticCandidate(job) && supportsScopedFile(path) && !path.endsWith('.py') &&
              (job.impacted || job.kind==='modified' || (job.kind==='added' && fileScope.types.includes(architectureFileType(path))));
          });
          let snapshot;
          for(const candidate of independentCandidates(change.path,remaining,scheduler.dependencies,eligible)){
            if(!snapshot)snapshot=await sourceSnapshotForReview(scope);
            if(snapshot.sequence!==sequence)throw Error('The architecture changed during analysis. Check the repository again.');
            const job=jobs.get(candidate);
            const triage=job.kind==='modified' && !job.impacted
              ? inputs=>assessDiff({...inputs,readRelationships,readFile,relationships:rowIndex.relationships}) : undefined;
            lookahead.start({scope,repo,observation:observed,change:job,baseRows:snapshot.current.rows},triage);
            if(!lookahead.available)break;
          }
        }
      }
      let nextIndex;
      args.onIndexed=index=>{nextIndex=index;};
      let proposal = await stage(args);
      if (source && change.kind !== 'deleted' && !args.provider && (proposal.unmanaged || proposal.sourceChanged)) {
        nextIndex=null;
        proposal = await stage({...args,provider:true,semanticChanges:proposal.changedSymbols});
      }
      stopped(signal);
      if (proposal.unmanaged) throw Object.assign(Error('Scoped analysis could not reconcile all relationships. Review its proposal manually.'),{code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED'});
      // Only combine decisions already known without fetching or analyzing another file.
      // A dependency, uncertain verdict or changed source ends the batch.
      const batch=[change], extra=[];
      let last=proposal;
      if (proposal.unchangedReview) {
        let candidates=remaining.filter(path=>path!==change.path);
        while(candidates.length && batch.length<32){
          const next=jobs.get(scheduler.next(candidates));
          if(next.impacted || next.referenced || !['modified','added'].includes(next.kind) ||
             isExcludedArchitecturePath(next.path) || (next.kind==='added' && !fileScope.types.length))break;
          const assessment=knownAssessment(next);
          const doc=documentation(next.path);
          if(!['outside-scope','no-impact'].includes(assessment?.decision) &&
             (!doc || !rowIndex.relationships || rowIndex.relationships.positions.has(next.path)))break;
          stopped(signal);
          const generation=sequence+2*batch.length;
          const nextObservation={...observed,generation};
          const staged=await stage({...args,change:next,observation:nextObservation,
            priorReview:{sequence:generation,current:last.result},provider:!doc,
            reviewReason:doc?'Documentation assessment found no saved architecture relationships for this file.':undefined,
            diffAssessment:assessment,onProgress:undefined});
          if(!staged.unchangedReview)throw Error('Architecture changed during batch review.');
          extra.push({key:proposalKey(scope,nextObservation,next),id:staged.id});
          last=staged;
          batch.push(next);
          candidates=candidates.filter(path=>path!==next.path);
        }
      }
      stopped(signal);
      if(extra.length)onProgress({status:'running',phase:'Saving '+batch.length+' unchanged file reviews',...progressBase});
      await mergeReviewedSource(scope,proposalKey(scope,observed,change),proposal.id,extra,signal);
      sequence+=2*batch.length;
      if(nextIndex && nextIndex.root===proposal.result.rows.root){
        Object.assign(rowIndex,nextIndex);
        for(const target of nextIndex.targets)scheduler.invalidatedBy(change.path,target);
      }
      if(proposal.reused)plan.reused++;
      for(const item of batch){reviewed.add(item.path);scheduler.completed(item.path);}
      for (const path of proposal.impactFiles || []) {
        if(isExcludedArchitecturePath(path) || path===change.path || jobs.get(path)?.kind==='deleted')continue;
        scheduler.invalidatedBy(path,change.path);
        jobs.set(path,{...(jobs.get(path)||{kind:'modified',path}),impacted:true,referenced:true,impactReason:change.path});
        reviewed.delete(path);
      }
      plan.additional=jobs.size-inScope;
      } catch(error) {
        stopped(signal);
        if(!['ARCHITECTURE_IMPACT_REVIEW_REQUIRED','ARCHITECTURE_GROUNDING_REVIEW_REQUIRED'].includes(error.code))throw error;
        deferred.set(change.path,{path:change.path,reason:error.message});
        deferCallers();
        plan.additional=jobs.size-inScope;
        onProgress({status:'running',phase:'File deferred for review; continuing independent work',path:change.path,
          completed:[...jobs.keys()].filter(path=>reviewed.has(path)).length,total:jobs.size,deferredFiles:[...deferred.values()]});
        continue;
      }
      deferCallers();
    }
    onProgress({status:'running',phase:'Architecture updated',path:change.path,completed:[...jobs.keys()].filter(path=>reviewed.has(path)).length,total:jobs.size});
  }
  } finally {await lookahead?.close();}
  stopped(signal);
  if(deferred.size){
    const completed=[...jobs.keys()].filter(path=>reviewed.has(path)).length;
    throw Object.assign(Error('Independent work finished. '+deferred.size+' files remain unresolved; completed updates are saved and the baseline has not advanced.'),{
      code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED',deferredFiles:[...deferred.values()],completed,total:jobs.size,
    });
  }
  const db = await openCbaIndexedDB();
  let counts;
  try { counts = (await rawRecord(db,STORE,scope + ':metadata')).assuranceUpdate.automaticTotals ||
    {new:0,modified:0,removed:0,impacted:0,unchangedFiles:0}; } finally {db.close();}
  const report = {plan,id:crypto.randomUUID(),files:jobs.size,impactedFiles:[...jobs.values()].filter(job => job.impacted).length,detectedFiles:observation.total,counts};
  // File-by-file updates may have already saved their detailed progress.
  // Keep that progress resumable if the derived model cannot be validated.
  let prepareFunctional;
  if(hasFunctionalModel){
    const modelDb=await openCbaIndexedDB();
    try{
      const record=await rawRecord(modelDb,STORE,scope,{signal});
      const rows=await hydrateRecordRows(modelDb,STORE,record,{signal,immutableEvidence:true});
      const {synchronizeFunctionalRows}=await import('./functionalSync');
      const affected=rows.filter(row=>row.lineage?.retiredAtCommit===observation.targetSha);
      const {rows:updated,functional}=await synchronizeFunctionalRows(rows,{scope,signal,affected,initialize:true,
        progress:phase=>onProgress({status:'running',phase,path:repo.repo,completed:jobs.size,total:jobs.size})});
      const staged=await stageRecord(modelDb,STORE,scope,updated,{signal});
      prepareFunctional=current=>{
        if(!record.root||current.root!==record.root)throw Error('Architecture changed during functional validation.');
        return {functional,rows:staged};
      };
    }finally{modelDb.close();}
  }
  const revision = await completeAutomaticUpdate(scope,{sequence,prepareFunctional,
    expectedPaths:new Set(jobs.keys()),baselineSha:observation.baselineSha,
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
