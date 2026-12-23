import {isMarkdown} from '../code-architecture-context/sourceLanguages';
import {relationshipIndex,reviewDescriptors} from './repositoryReviewPlan';
import {functionIncrementalPlan} from './functionIncrementalPlan';
import {isExcludedArchitecturePath,isExcludedArchitectureRelationship} from '../code-architecture-context/architectureSourceScope';
import {rememberExplicitAllocations} from './scopedArchitectureAllocations';
import {indexSavedEndpoints, endpointKey} from './savedEndpointIdentity';
import {assessScopedFileImpact} from './scopedFileImpact';
import {assertManualReviewOrder,assertCommitFile} from './manualReviewQueue';
import {openCbaIndexedDB, readLatestArchitectureCheckpoint, recoverArchitecturePublication, readPublishedArchitectureState, XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {isChunkedRecord, iterateRecordArray, iterateRecordDescriptorBatches, readRecordFieldsBatch, putRawRecord, rawRecord, stageArrayBatches, stageRecord, hydrateRecord,transactionDone} from '../code-architecture-storage/chunkedRecord';
import {completeSupportedRelationships, pythonRelationshipInventory, comparisonId} from '../code-architecture-context/codeRelationshipEvidence';
import {decompositionRowsAllowed} from '../code-architecture-context/functionalDecompositionScope';
import {digestText,readGitHubSnapshotFile} from '../code-architecture-context/codeSourceAcquisition';
import {ensureCodeArchitectureTraceIds} from '../code-architecture-hazard-analysis/codeArchitectureHazardUtils';
import {sourceSnapshotForReview,previewSourceVersion} from './sourceVersions';

export const proposalKey = (scope, observation, change) => scope+':assurance:proposal:'+JSON.stringify([observation.source || '',observation.generation || 0,observation.baselineSha || '',observation.targetSha,change.path]);

export async function loadProposal(key) {
  const db = await openCbaIndexedDB();
  try { return await rawRecord(db,STORE,key); } finally { db.close(); }
}

export async function fileReviewStatuses(scope,observation,rows,signal) {
  const db=await openCbaIndexedDB();
  try{
    const status=new Map();
    const metadata=await rawRecord(db,STORE,scope+':metadata',{signal});
    const update=metadata?.assuranceUpdate;
    const current=await rawRecord(db,STORE,scope,{signal});
    if(update?.rowsRoot && update.rowsRoot===current?.root && update?.targetSha===observation.targetSha && update?.baselineSha===observation.baselineSha && update.reviewed){
      const visible=new Set(rows.map(row=>row.path));
      for await(const batch of iterateRecordArray(db,STORE,update.reviewed,{signal})){
        for(const path of batch)if(visible.has(path))status.set(path,'Merged');
        if(status.size===visible.size)break;
      }
    }
    await Promise.all(rows.filter(row=>!status.has(row.path)).map(async row=>{
      if(await rawRecord(db,STORE,proposalKey(scope,observation,row)+':summary',{signal}))status.set(row.path,'Awaiting review');
    }));
    return status;
  }finally{db.close();}
}

export const supportsScopedFile = path => /\.(?:mjs|cjs|js|jsx|ts|tsx|py|c|cc|cp|cpp|cxx|h|hpp|hxx|hh|ipp|inl|tpp)$/i.test(path);
const identityOf = row => row.canonicalRelationshipId || JSON.stringify([row.fromFile,row.from,row.toFile,row.to,row.action]);

// Row roots are content addressed. Cache only endpoints for this update,
// never row positions, mutable inline values or approved assessments.
async function matchingDescriptors(db,descriptors,change,signal,endpoints,batchRoots){
  const missing=descriptors.filter(item=>isChunkedRecord(item) && !endpoints?.has(item.root));
  const pairs=missing.length ? await readRecordFieldsBatch(db,STORE,missing,['fromFile','toFile'],{signal,batchRoots}) : [];
  const loaded=new Map(missing.map((item,i)=>[item.root,pairs[i]]));
  const matches=path=>path && (path===change.path || path===change.previousPath);
  const selected=descriptors.filter(item=>{
    const pair=isChunkedRecord(item) ? endpoints?.get(item.root) || loaded.get(item.root) : item;
    return matches(pair?.fromFile) || matches(pair?.toFile);
  });
  if(endpoints){
    for(const [i,item] of missing.entries()){
      if(endpoints.size>=32768)break;
      endpoints.set(item.root,pairs[i]);
    }
  }
  return selected;
}

export async function scopedProviderContext({scope,repo,change,signal,baseRows,endpoints,relationships}) {
  const db=await openCbaIndexedDB();
  const neighbors=new Set(),explicitAllocations=new Map(),ownedRows=[];
  let approvedAssessment=null;
  try {
    for await(const items of reviewDescriptors(db,STORE,baseRows,change,signal,relationships)){
      const batchRoots=new Map();
      const descriptors=await matchingDescriptors(db,items,change,signal,endpoints,batchRoots);
      if(!descriptors.length)continue;
      const batch=await readRecordFieldsBatch(db,STORE,descriptors,['fromFile','toFile','from','to','action','fromDetails','controlActionDetails','toDetails','fromArchitecture','toArchitecture','lineage'],{signal,batchRoots});
      for(const [index,row] of batch.entries()){
        if(row.lineage?.status==='historical'||isExcludedArchitectureRelationship(row))continue;
        if(row.fromFile===change.path)ownedRows.push(await hydrateRecord(db,STORE,descriptors[index],{signal}));
        if([row.fromFile,row.toFile].some(path=>path && (path===change.path || path===change.previousPath))){
          rememberExplicitAllocations(explicitAllocations,row);
          if(neighbors.size<40)neighbors.add(JSON.stringify([row.fromFile,row.from,row.action,row.toFile,row.to,row.fromDetails,row.controlActionDetails,row.toDetails]).slice(0,4000));

        }
      }

    }
    approvedAssessment=await rawRecord(db,STORE,scope+':assurance:approved-impact:'+JSON.stringify(change.previousPath || change.path));
    if(!approvedAssessment){
      const metadata=await rawRecord(db,STORE,scope+':metadata');
      if(metadata?.assuranceUpdate?.file===(change.previousPath || change.path))approvedAssessment=metadata.assuranceUpdate.impactAssessment;
    }
  } finally { db.close(); }
  const context={text:'',...repo.analysisContext,files:(repo.analysisContext?.files||[]).filter(file=>!isMarkdown(file.name))};
  const analysisContext={...context,text:[context.text,neighbors.size && 'Saved boundary relationships (verify against the pinned source):',
    ...neighbors].filter(Boolean).join('\n')};
  return {analysisContext,explicitAllocations:[...explicitAllocations],approvedAssessment,ownedRows};
}

export async function analyzeWithProvider({scope,repo,change,observation,signal,onProgress,baseRows,preparedContext,endpoints,relationships,readFile=readGitHubSnapshotFile}) {
  if(isExcludedArchitecturePath(change.path))throw Error('This file is excluded from code-based architecture.');
  const context={text:'',...repo.analysisContext,files:(repo.analysisContext?.files||[]).filter(file=>!isMarkdown(file.name))};
  const {analysisContext,explicitAllocations,approvedAssessment,ownedRows}=preparedContext || await scopedProviderContext({scope,repo,change,signal,baseRows,endpoints,relationships});
  let functionScope=null;
  const existingContextKey=await digestText(JSON.stringify({analysisContext,explicitAllocations,approvedAssessment}));
  const existingCheckpoint=await readLatestArchitectureCheckpoint(scope+':assurance:analysis:'+JSON.stringify([observation.targetSha,change.path,existingContextKey]));
  if(!existingCheckpoint && change.kind==='modified' && !change.impacted && !change.previousPath && !observation.previousTarget && /\.[cm]?[jt]sx?$/i.test(change.path)){
    onProgress?.({message:'Comparing function bodies and dependent callers…'});
    try{
      const read=ref=>readFile({owner:repo.owner,repo:repo.repo,token:repo.token || localStorage.getItem('githubToken') || '',path:change.path,ref,signal,maxBytes:4*1024*1024});
      const [before,after]=await Promise.all([read(observation.baselineSha),read(observation.targetSha)]);
      const plan=functionIncrementalPlan({path:change.path,before:before.content,after:after.content,rows:ownedRows});
      if(plan.mode==='functions')functionScope={...plan,targetDigest:await digestText(after.content)};
      onProgress?.({message:plan.reason});
    }catch(error){if(signal?.aborted || error.name==='AbortError')throw error;onProgress?.({message:'Function scope unavailable; analyzing the full file.'});}
  }
  // A different saved boundary must never reuse a publication from an older context.
  const contextKey=await digestText(JSON.stringify({analysisContext,explicitAllocations,approvedAssessment,...(functionScope?{functionScope}:{})}));
  const analysisKey=sha=>scope+':assurance:analysis:'+JSON.stringify([sha,change.path,contextKey]);
  const storageKey=analysisKey(observation.targetSha);
  const priorExtraction=observation.previousTarget && !change.impacted && supportsScopedFile(change.path) &&
    !change.previousPath && {key:analysisKey(observation.previousTarget),sha:observation.previousTarget,path:change.path};
  let assessment=null;
  if(!supportsScopedFile(change.path)){
    onProgress?.({message:'Assessing file impact before source extraction…'});
    const assessed=await assessScopedFileImpact({repo,change,observation,signal,context:analysisContext,referenced:analysisContext.text.includes('Saved boundary relationships (verify against the pinned source):'),approvedAssessment});
    assessment=assessed.evidence;
    if(assessed.decision==='no-impact'){
      const manifestKey=storageKey+':impact-assessment';
      const evidenceDb=await openCbaIndexedDB();
      try{await putRawRecord(evidenceDb,STORE,manifestKey,assessment);}finally{evidenceDb.close();}
      return {rows:[],manifestKey,assessment};
    }
  }
  const {generateFunctionalDecompositionFromGitHub}=await import('../../components/generateFunctionalDecompositionFromGitHub');
  let checkpoint=await readLatestArchitectureCheckpoint(storageKey);
  if(!checkpoint && !functionScope){
    const legacyKey=scope+':assurance:analysis:'+JSON.stringify([observation.targetSha,change.path]);
    const legacy=await readLatestArchitectureCheckpoint(legacyKey);
    // The extraction engine verifies the full input/provider fingerprint on
    // resume. Never directly reuse an unkeyed legacy finished publication.
    if(legacy && !legacy.publicationReady)checkpoint=legacy;
  }
  let result;
  try{
    result=checkpoint?.publicationReady
      ? {...await recoverArchitecturePublication(storageKey,checkpoint.key,signal,{summaryOnly:true}),rows:(await readPublishedArchitectureState(storageKey,{signal})).rows}
      : await generateFunctionalDecompositionFromGitHub(()=>{},()=>{},[change.path],{
    storageKey,priorExtraction,functionScope,analysisContext,explicitAllocations,repositoryContextCache:{scope,context},repoConfig:{...repo,branch:observation.targetSha},preselectedPaths:[change.path],signal,onProgress,resumeCheckpointKey:checkpoint?.key
  });
  }catch(cause){
    if(cause.code!=='SOURCE_ANALYSIS_INCOMPLETE')throw cause;
    throw Object.assign(new Error('Scoped analysis could not finish for '+change.path+'. Retry automatic update to resume saved progress.'),{code:cause.code,cause,checkpointKey:cause.checkpointKey});
  }
  if(result.metadata.commitSha!==(result.reusedFrom || observation.targetSha) || result.metadata.failedFileCount || result.metadata.skippedForScale || result.metadata.functionalProcessingError)
    throw Error('The scoped analysis did not finish against the target revision.');
  if(!result.rows.length && result.metadata.grounding?.rejected>0)
    throw Object.assign(new Error('Every extracted relationship was rejected by source grounding. Review the source index before retrying; the saved architecture has not been replaced.'),{code:'ARCHITECTURE_GROUNDING_REVIEW_REQUIRED',sourcePath:change.path});
  return {rows:result.rows,manifestKey:result.metadata.sourceAnalysis.manifestKey,assessment,reusedFrom:result.reusedFrom};
}

async function functionInventory(file,path) {
  const inventory=pythonRelationshipInventory(path,file.content,{includeSymbols:true});
  if(inventory.parseErrors.length)throw Error('Source contains syntax errors. No update was staged.');
  const symbols=new Map();
  for(const symbol of inventory.symbols){
    const hash=await digestText(symbol.syntax || file.content.slice(symbol.start,symbol.end));
    const hashes=symbols.get(symbol.name) || [];
    hashes.push(hash);symbols.set(symbol.name,hashes);
  }
  symbols.set('<module>', [await digestText(inventory.moduleSyntax)]);
  return {inventory,symbols};
}

export async function stageSourceChange({scope,repo,rowIndex,onIndexed,priorReview,observation,change,signal,provider=false,reviewReason,diffAssessment, semanticChanges=[], deferBaselineAdvance=false, automatic=false, onProgress,analyze=analyzeWithProvider,readFile=readGitHubSnapshotFile}) {
  if ((!isExcludedArchitecturePath(change.path) && change.kind!=='deleted' && !supportsScopedFile(change.path) && !reviewReason?.trim() && !provider) || !['modified','added','deleted','renamed'].includes(change.kind)) throw Error('Choose a supported source file.');
  if (observation.origin==='runner' || observation.coverage?.kind==='saved-fingerprints') throw Error('Verify the runner observation first.');
  const orderedReview=automatic?null:await assertManualReviewOrder(scope,repo,observation);
  await assertCommitFile(scope,repo,observation,change,orderedReview);
  const baseline = automatic && priorReview ? priorReview : await (automatic ? sourceSnapshotForReview(scope) : previewSourceVersion(scope,0));
  if (baseline.sequence !== (observation.generation || 0)) throw Error('Check for changes against the current baseline.');
  const targetSha = observation.targetSha;
  if (!/^[a-f0-9]{40}$/i.test(targetSha)) throw Error('A pinned target commit is required.');
  if(diffAssessment && (diffAssessment.evidence?.path!==change.path || diffAssessment.evidence.baselineSha!==observation.baselineSha || diffAssessment.evidence.targetSha!==targetSha))throw Error('The source diff assessment does not match these pinned revisions.');
  if(isExcludedArchitecturePath(change.path) && change.kind!=='deleted'){
    if(change.kind==='renamed' && change.previousPath && !isExcludedArchitecturePath(change.previousPath)){
      change={...change,kind:'deleted'};
    }else{
      diffAssessment={decision:'outside-scope',evidence:{method:'architecture-source-exclusion-v1',path:change.path,
        baselineSha:observation.baselineSha,targetSha,decision:'outside-scope',reason:'Development-only and generated files are outside application architecture.'}};
    }
  }
  const noImpact=['no-impact','outside-scope'].includes(diffAssessment?.decision);
  const incoming = new Map();
  let reusedFrom=null,manifestKey=null,impactAssessment=diffAssessment?.evidence || null;
  let symbolsBefore=new Map(),symbolsAfter=new Map();
  const fileAt=(ref,path)=>readFile({owner:repo.owner,repo:repo.repo,ref,path,signal,token:repo.token || localStorage.getItem('githubToken') || ''});
  if(!noImpact && !provider && change.kind!=='added' && change.kind!=='deleted' && observation.baselineSha && (change.previousPath || change.path).endsWith('.py')){
    const path=change.previousPath || change.path;
    symbolsBefore=(await functionInventory(await fileAt(observation.baselineSha,path),path)).symbols;
  }
  if (reviewReason && !isExcludedArchitecturePath(change.path) && supportsScopedFile(change.path)) throw Error('Analyze the changed source file before merging.');
  if (!noImpact && provider && change.kind!=='deleted') {
    const result=await analyze({scope,repo,change,observation,signal,onProgress,baseRows:baseline.current.rows});
    reusedFrom=result.reusedFrom || null;
    manifestKey=result.manifestKey;impactAssessment=result.assessment || impactAssessment;
    for(const row of result.rows){
      if(isExcludedArchitectureRelationship(row) || row.fromFile!==change.path || row.lineage?.status==='historical')continue;
      if(!row.from || !row.to || !row.action)throw Error('Incomplete relationship returned by analysis.');
      const key=identityOf(row);
      if(incoming.has(key))throw Error('Ambiguous relationship identity in staged analysis.');
      incoming.set(key,row);
    }
  } else if (!noImpact && change.kind !== 'deleted' && !reviewReason) {
    if(!change.path.endsWith('.py'))throw Error('Use the configured analysis provider for this file type.');
    const file=await fileAt(targetSha,change.path);
    const {inventory,symbols}=await functionInventory(file,change.path);
    symbolsAfter=symbols;
    for (const evidence of inventory.relationships) evidence.textDigest = file.textDigest;
    for (const row of completeSupportedRelationships([],inventory)) {
      if (decompositionRowsAllowed(row,{[change.path]:inventory})) incoming.set(row.canonicalRelationshipId,row);
    }
  }
  const symbolChanges={added:0,modified:0,removed:0};
  for(const [name,hashes] of symbolsAfter){
    if (name === '<module>') continue;
    if(!symbolsBefore.has(name))symbolChanges.added++;
    else if(JSON.stringify(hashes)!==JSON.stringify(symbolsBefore.get(name)))symbolChanges.modified++;
  }
  for(const name of symbolsBefore.keys())if(name !== '<module>' && !symbolsAfter.has(name))symbolChanges.removed++;
  let sourceChanged = !noImpact && (!symbolsBefore.size || JSON.stringify([...symbolsBefore]) !== JSON.stringify([...symbolsAfter]));
  const db = await openCbaIndexedDB();
  const id = crypto.randomUUID();
  const key = proposalKey(scope,observation,change);
  const pagesKey = scope+':assurance:operations:'+id+':';
  const counts = {added:0,modified:0,retired:0};
  const pageHashes=[];
  let operations = [], pages = 0, rowCount = 0, maxRef = 0, unmanaged = 0, impacted = 0;
  const impactFiles = new Set(), pendingCallers = new Set();
  const seen = new Set();
  let nodes = new Map(), endpointIdentityAliases = [];
  // Cross-file targets must reuse saved identities too. Retain only endpoints
  // needed by this proposal, rather than an index of the entire architecture.
  const neededEndpoints = new Set([...incoming.values()].flatMap(row =>
    ['from','to'].map(side => JSON.stringify([row[side+'File'],row[side]]))));
  const paths = new Set([change.path,change.previousPath].filter(Boolean));
  const functions = new Map([...incoming.values()].map(row => [row.from,row.fromDetails]));
  async function flush() {
    if (!operations.length) return;
    pageHashes.push(await digestText(JSON.stringify(operations)));
    await putRawRecord(db,STORE,pagesKey+pages++,operations);
    operations = [];
  }
  async function note(kind,row) {
    if (kind === 'impacted') impacted++; else counts[kind]++;
    operations.push({kind,from:row.from,to:row.to,fromFile:row.fromFile,toFile:row.toFile,traceId:row.traceId,
      controlActionDetails:row.controlActionDetails,hazardAnalysisEligibility:row.hazardAnalysisEligibility,safetySignificant:row.safetySignificant,evidence:row.relationshipEvidence?.lines || []});
    if (operations.length === 50) await flush();
  }
  async function* indexedFields(paths,fields){
    for await(const items of reviewDescriptors(db,STORE,baseline.current.rows,paths,signal,rowIndex?.relationships)){
      yield await readRecordFieldsBatch(db,STORE,items,fields,{signal});
    }
  }
  const next=automatic && onIndexed ? relationshipIndex() : null;
  const targets=new Set(),outstanding=new Set();
  function indexOutput(row){
    if(!next)return;
    next.add(row);
    if(!row.fromFile || isExcludedArchitecturePath(row.fromFile))return;
    if(row.lineage?.impactedAtCommit===targetSha && row.lineage?.impactAssessedAtCommit!==targetSha)outstanding.add(row.fromFile);
    if(row.fromFile===change.path && row.toFile && row.toFile!==change.path && row.lineage?.status!=='historical')targets.add(row.toFile);
  }
  async function* transform() {
    for await (const descriptors of iterateRecordDescriptorBatches(db,STORE,baseline.current.rows,{signal})) {
      const metadata=rowIndex?.readMetadata ? await rowIndex.readMetadata(db,STORE,descriptors,signal)
        : await readRecordFieldsBatch(db,STORE,descriptors,['rowRef','fromFile','toFile','lineage'],{signal});
      const batch=descriptors.slice();
      for (let i=0; i<batch.length; i++) {
        let row=metadata[i];
        const owned=paths.has(row.fromFile), referenced=paths.has(row.toFile);
        if(diffAssessment?.evidence?.method==='diagnostic-source-assessment-v1' && (owned || referenced) && row.lineage?.status!=='historical'){
          throw Error('A saved architecture relationship now references this script. Check the repository again.');
        }
        const changesHistorical=change.impacted && owned && row.lineage?.status==='historical';
        const changesActive=row.lineage?.status!=='historical' && !noImpact &&
          (owned || (referenced && (change.kind==='deleted' || sourceChanged)));
        if(changesHistorical || changesActive)row=await hydrateRecord(db,STORE,descriptors[i],{signal});
        maxRef=Math.max(maxRef, Number(row.rowRef)||0);
        const excludedCaller=isExcludedArchitecturePath(row.fromFile);
        if(excludedCaller && !owned && change.kind!=='deleted')continue;
        if(!excludedCaller && row.fromFile && row.lineage?.impactedAtCommit===targetSha && row.lineage?.impactAssessedAtCommit!==targetSha)pendingCallers.add(row.fromFile);
        if(!excludedCaller && change.kind==='deleted' && row.fromFile && !paths.has(row.fromFile) && paths.has(row.toFile))pendingCallers.add(row.fromFile);
        if(change.impacted && paths.has(row.fromFile) && row.lineage?.status==='historical')batch[i]={...row,lineage:{...row.lineage,impactAssessedAtCommit:targetSha}};
        if (row.lineage?.status==='historical' || noImpact) continue;
        const ownsFile = paths.has(row.fromFile), referencesFile = paths.has(row.toFile);
        if (!ownsFile && !referencesFile) continue;
        if (change.kind === 'deleted') {
          const retired = row.traceId ? row : ensureCodeArchitectureTraceIds([row])[0];
          batch[i] = {...retired,lineage:{...row.lineage,status:'historical',retiredAtCommit:targetSha,...(!ownsFile && !excludedCaller?{impactedAtCommit:targetSha}: {})}};
          await note('retired',retired);
          if (!excludedCaller && !ownsFile && row.fromFile) impactFiles.add(row.fromFile);
          continue;
        }
        if (!ownsFile) {
          if (!sourceChanged) continue;
          batch[i] = {...row,
            ...(change.kind === 'renamed' ? {toFile:change.path} : {}),
            ...(functions.get(row.to) ? {toDetails:functions.get(row.to)} : {}),
            lineage:{...row.lineage,impactedAtCommit:targetSha,impactAssessedAtCommit:null,impactReason:'Referenced source changed'}};
          if (row.fromFile) impactFiles.add(row.fromFile);
          await note('impacted',batch[i]);
          continue;
        }
        if(reviewReason){unmanaged++;continue;}
        const old = row.relationshipEvidence;
        const renamed = change.kind === 'renamed' && row.fromFile === change.previousPath;
        const identity = renamed && row.canonicalRelationshipId && old ?
          comparisonId({...old,fromFile:change.path,toFile:old.toFile === change.previousPath ? change.path : old.toFile}) : identityOf(row);
        if (seen.has(identity)) throw Error('Duplicate active relationship identity. Reconcile the source before merging.');
        seen.add(identity);
        const fresh = incoming.get(identity);
        const supported = old?.supported && old.version === 2 && old.fromFile === row.fromFile && row.canonicalRelationshipId && row.traceId;
        if (!supported && !provider) {incoming.delete(identity);unmanaged++;continue;}
        if (!fresh) {
          const retired = row.traceId ? row : ensureCodeArchitectureTraceIds([row])[0];
          batch[i] = {...retired,lineage:{...row.lineage,status:'historical',retiredAtCommit:targetSha,...(change.impacted?{impactAssessedAtCommit:targetSha}:{})}};
          await note('retired',retired);
          continue;
        }
        incoming.delete(identity);
        const stable = row.traceId ? row : ensureCodeArchitectureTraceIds([row])[0];
        const patch = provider ? Object.fromEntries(['from','to','action','fromDetails','toDetails','controlActionDetails',
          'architecture','fromArchitecture','toArchitecture','relationshipEvidence','sourceEvidence','canonicalRelationshipId']
          .filter(field => fresh[field] !== undefined).map(field => [field,fresh[field]])) : {relationshipEvidence:fresh.relationshipEvidence};
        if (renamed) Object.assign(patch,{fromFile:change.path,toFile:row.toFile === change.previousPath ? change.path : row.toFile,
          canonicalRelationshipId:fresh.canonicalRelationshipId});
        const symbol = old?.fromName === '<module>' ? '<module>' : old?.from || row.from;
        const changedSymbol = semanticChanges.includes(symbol) || (symbolsBefore.has(symbol) && JSON.stringify(symbolsBefore.get(symbol)) !== JSON.stringify(symbolsAfter.get(symbol)));
        const semanticFields = ['from','to','action','fromDetails','toDetails','controlActionDetails','architecture','fromArchitecture','toArchitecture'];
        const providerChanged = provider && semanticFields.some(field => patch[field] !== undefined && JSON.stringify(patch[field]) !== JSON.stringify(row[field]));
        batch[i] = {...stable,...patch,lineage:{...row.lineage,status:'current',observedAtCommit:targetSha,
          ...(renamed || changedSymbol || providerChanged ? {reviewRequiredAtCommit:targetSha} : {}),
          ...(change.impacted ? {impactAssessedAtCommit:targetSha} : {})}};
        if (renamed || changedSymbol || providerChanged) await note('modified',batch[i]);

      }
      if(next)batch.forEach((item,i)=>indexOutput(item===descriptors[i]?metadata[i]:item));
      rowCount+=batch.length;
      yield batch;
    }
    let added=[];
    for (const row of incoming.values()) {
      row.rowRef=++maxRef;
      row.lineage={version:1,scope,status:'current',observedAtCommit:targetSha};
      for (const side of ['from','to']) {
        const node=nodes.get(endpointKey(row,side));
        if(node===null)throw Object.assign(new Error(
          'Ambiguous saved endpoint. Conflicting saved node identities have no verified self-reference alias. Reconcile the endpoint identities before retrying; restoring a checkpoint containing the same conflict will not resolve it.'
        ),{code:'ARCHITECTURE_ENDPOINT_IDENTITY_CONFLICT',sourcePath:change.path});
        row[side+'NodeId']=node;
      }
      delete row.traceId; delete row.edgeId;
      const [item]=ensureCodeArchitectureTraceIds([row]);
      for (const side of ['from','to']) nodes.set(JSON.stringify([item[side+'File'],item[side]]),item[side+'NodeId']);
      await note('added',item);
      indexOutput(item);
      rowCount++; added.push(item);
      if (added.length===128) { yield added; added=[]; }
    }
    if (added.length) yield added;
    await flush();
  }
  try {
    onProgress?.({message:'Reconciling saved endpoint identities…'});
    ({nodes, aliases:endpointIdentityAliases} = await indexSavedEndpoints(
      () => indexedFields(new Set([...incoming.values()].flatMap(row=>[row.fromFile,row.toFile])),['fromFile','toFile','from','to','fromFunction','toFunction','fromNodeId','toNodeId','traceId','lineage','classificationPolicyVersion','relationshipEvidence']), neededEndpoints));
  if (!noImpact && provider && change.impacted) {
    sourceChanged = semanticChanges.length > 0;
    const remaining = new Set(incoming.keys());
    const fields = ['from','to','action','fromDetails','toDetails','controlActionDetails','architecture','fromArchitecture','toArchitecture'];
    for await (const batch of indexedFields(change,['lineage','canonicalRelationshipId','fromFile','toFile','from','to','action','fromDetails','toDetails','controlActionDetails','architecture','fromArchitecture','toArchitecture'])) {
      for (const row of batch) {
        if (row.lineage?.status === 'historical' || row.fromFile !== change.path) continue;
        const identity = identityOf(row), fresh = incoming.get(identity);
        remaining.delete(identity);
        if (!fresh || fields.some(field => fresh[field] !== undefined && JSON.stringify(fresh[field]) !== JSON.stringify(row[field]))) sourceChanged = true;
      }
    }
    if (remaining.size) sourceChanged = true;
  }
    onProgress?.({message:'Saving the reviewed architecture changes…'});
    let rows;
    // The plan covers this immutable row root only. Diagnostic scripts must
    // still recheck references, and impacted files must update lineage.
    const unchangedReview=!!(automatic && deferBaselineAdvance && baseline.current.rows?.root &&
      rowIndex?.root===baseline.current.rows.root && !change.impacted &&
      ['added','modified'].includes(change.kind) && !isExcludedArchitecturePath(change.path) &&
      diffAssessment?.evidence?.method!=='diagnostic-source-assessment-v1' &&
      (noImpact || (!provider && reviewReason && !change.referenced && !incoming.size && rowIndex.relationships && !rowIndex.relationships.positions.has(change.path))));
    if(priorReview && !unchangedReview)throw Error('Invalid unchanged review batch.');
    if(unchangedReview){
      rows=baseline.current.rows;
      rowCount=rowIndex.rowCount;
      for(const path of rowIndex.pendingCallers)pendingCallers.add(path);
    } else if(noImpact && baseline.current.rows?.root){for await(const batch of transform()) { void batch; } rows=baseline.current.rows;}
    else rows=await stageArrayBatches(db,STORE,scope,transform(),{signal,reuseDescriptors:true});
    if (signal?.aborted) throw new DOMException('Cancelled','AbortError');
    if(next && !unchangedReview && rows.root && !noImpact){
      onIndexed({relationships:next.finish(rows.root),root:rows.root,rowCount,pendingCallers:outstanding,targets});
    }
    const metadata=baseline.current.metadata || {};
    const previous=metadata.assuranceUpdate;
    const matches=!!previous?.rowsRoot && previous.rowsRoot===baseline.current.rows?.root && previous.targetSha===targetSha && previous?.baselineSha===observation.baselineSha;
    const reviewed=new Set(matches && previous.reviewed ? await hydrateRecord(db,STORE,previous.reviewed) : []);
    if(automatic)for(const path of pendingCallers)reviewed.delete(path);
    if(!unmanaged)reviewed.add(change.path);
    if(automatic)for(const path of impactFiles)if(path!==change.path)reviewed.delete(path);
    const impactTargets=new Set((matches && previous.impactTargets ? await hydrateRecord(db,STORE,previous.impactTargets) : []).filter(path=>(!automatic || !isExcludedArchitecturePath(path)) && (pendingCallers.has(path) || reviewed.has(path))));
    if(automatic)for(const path of impactFiles)if(path!==change.path)impactTargets.add(path);
    const impactTargetsRecord=await stageRecord(db,STORE,scope+':assurance:impact-targets',[...impactTargets],{signal});
    const pendingImpactCount=[...impactTargets].filter(path=>!reviewed.has(path)).length;
    const reviewedRecord=await stageRecord(db,STORE,scope+':assurance:reviewed-files',[...reviewed],{signal});
    const priorTotals = matches ? previous.automaticTotals : null;
    const automaticTotals = automatic ? {
      new:(priorTotals?.new || 0) + counts.added, modified:(priorTotals?.modified || 0) + counts.modified,
      removed:(priorTotals?.removed || 0) + counts.retired, impacted:(priorTotals?.impacted || 0) + impacted,
      unchangedFiles:(priorTotals?.unchangedFiles || 0) + (counts.added + counts.modified + counts.retired + impacted === 0 ? 1 : 0),
    } : priorTotals;
    const synchronized=!deferBaselineAdvance && !!observation.baselineSha && reviewed.size===observation.total && !unmanaged && pendingImpactCount===0;
    const result={...baseline.current,rows,metadata:{...metadata,rowCount,updatedAt:new Date().toISOString(),
      assuranceBaselineSha:synchronized?targetSha:observation.baselineSha||metadata.commitSha||'',
      assuranceUpdate:{rowsRoot:rows.root,endpointIdentityAliases,diffAssessment:diffAssessment?.evidence || null,reviewReason:reviewReason?.trim() || null,file:change.path,targetSha,baselineSha:observation.baselineSha || null,reviewed:reviewedRecord,reviewedCount:reviewed.size,impactTargets:impactTargetsRecord,impactTargetCount:impactTargets.size,pendingImpactCount,synchronized,automaticTotals,operations:pagesKey,operationPages:pages,manifestKey,reusedFrom,impactAssessment}}};
    const proposal={id,automatic,unchangedReview,reused:!!reusedFrom,repository:{owner:repo.owner,repo:repo.repo,branch:repo.branch},orderedReview,impactAssessment,sourceChanged,changedSymbols:[...symbolsBefore.keys()].filter(name => JSON.stringify(symbolsBefore.get(name)) !== JSON.stringify(symbolsAfter.get(name))),impactFiles:[...impactFiles],impact:{new:counts.added,modified:counts.modified,removed:counts.retired,impacted},symbolChanges:!provider && change.kind!=='deleted' && change.path.endsWith('.py') && (observation.baselineSha || change.kind==='added')?symbolChanges:null,reviewReason:reviewReason?.trim() || null,file:change.path,targetSha,sequence:baseline.sequence,base:baseline.current,result,counts,unmanaged,pagesKey,pages,pageHashes};
    const tx=db.transaction(STORE,'readwrite'),done=transactionDone(tx);
    tx.objectStore(STORE).put({key,value:proposal});
    tx.objectStore(STORE).put({key:key+':summary',value:{id,counts}});
    await done;
    return proposal;
  } finally {db.close();}
}
