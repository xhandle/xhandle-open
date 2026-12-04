import {openCbaIndexedDB, XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {iterateRecordArray, putRawRecord, rawRecord, stageArrayBatches, stageRecord, hydrateRecord,transactionDone} from '../code-architecture-storage/chunkedRecord';
import {completeSupportedRelationships, pythonRelationshipInventory} from '../code-architecture-context/codeRelationshipEvidence';
import {decompositionRowsAllowed} from '../code-architecture-context/functionalDecompositionScope';
import {digestText,readGitHubSnapshotFile} from '../code-architecture-context/codeSourceAcquisition';
import {ensureCodeArchitectureTraceIds} from '../code-architecture-hazard-analysis/codeArchitectureHazardUtils';
import {previewSourceVersion} from './sourceVersions';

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
    if(update?.targetSha===observation.targetSha && update?.baselineSha===observation.baselineSha && update.reviewed){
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

async function analyzeWithProvider({scope,repo,change,observation,signal,onProgress,baseRows}) {
  const {generateFunctionalDecompositionFromGitHub}=await import('../../components/generateFunctionalDecompositionFromGitHub');
  const storageKey=scope+':assurance:analysis:'+JSON.stringify([observation.targetSha,change.path]);
  const db=await openCbaIndexedDB();
  const neighbors=new Set();
  try {
    for await(const batch of iterateRecordArray(db,STORE,baseRows,{signal})){
      for(const row of batch){
        if(row.lineage?.status==='historical')continue;
        if([row.fromFile,row.toFile].some(path=>path && (path===change.path || path===change.previousPath))){
          neighbors.add(JSON.stringify([row.fromFile,row.from,row.action,row.toFile,row.to]).slice(0,500));
          if(neighbors.size>=40)break;
        }
      }
      if(neighbors.size>=40)break;
    }
  } finally { db.close(); }
  const context=repo.analysisContext || {text:'',files:[]};
  const analysisContext={...context,text:[context.text,neighbors.size && 'Saved boundary relationships (verify against the pinned source):',
    ...neighbors].filter(Boolean).join('\n')};
  const result=await generateFunctionalDecompositionFromGitHub(()=>{},()=>{},[change.path],{
    storageKey,analysisContext,repoConfig:{...repo,branch:observation.targetSha},preselectedPaths:[change.path],signal,onProgress
  });
  if(result.metadata.commitSha!==observation.targetSha || result.metadata.failedFileCount || result.metadata.skippedForScale || result.metadata.functionalProcessingError)
    throw Error('The scoped analysis did not finish against the target revision.');
  return {rows:result.rows,manifestKey:result.metadata.sourceAnalysis.manifestKey};
}

async function functionInventory(file,path) {
  const inventory=pythonRelationshipInventory(path,file.content,{includeSymbols:true});
  if(inventory.parseErrors.length)throw Error('Source contains syntax errors. No update was staged.');
  const symbols=new Map();
  for(const symbol of inventory.symbols){
    const hash=await digestText(file.content.slice(symbol.start,symbol.end));
    const hashes=symbols.get(symbol.name) || [];
    hashes.push(hash);symbols.set(symbol.name,hashes);
  }
  return {inventory,symbols};
}

export async function stageSourceChange({scope,repo,observation,change,signal,provider=false,reviewReason, onProgress,analyze=analyzeWithProvider,readFile=readGitHubSnapshotFile}) {
  if ((!supportsScopedFile(change.path) && !reviewReason?.trim()) || !['modified','added','deleted','renamed'].includes(change.kind)) throw Error('Choose a supported source file.');
  if (observation.origin==='runner' || observation.coverage?.kind==='saved-fingerprints') throw Error('Verify the runner observation first.');
  const baseline = await previewSourceVersion(scope,0);
  if (baseline.sequence !== (observation.generation || 0)) throw Error('Check for changes against the current baseline.');
  const targetSha = observation.targetSha;
  if (!/^[a-f0-9]{40}$/i.test(targetSha)) throw Error('A pinned target commit is required.');
  const incoming = new Map();
  let manifestKey=null;
  let symbolsBefore=new Map(),symbolsAfter=new Map();
  const fileAt=(ref,path)=>readFile({owner:repo.owner,repo:repo.repo,ref,path,signal,token:localStorage.getItem('githubToken') || ''});
  if(!provider && change.kind!=='added' && observation.baselineSha && (change.previousPath || change.path).endsWith('.py')){
    const path=change.previousPath || change.path;
    symbolsBefore=(await functionInventory(await fileAt(observation.baselineSha,path),path)).symbols;
  }
  if (reviewReason && supportsScopedFile(change.path)) throw Error('Analyze the changed source file before merging.');
  if (provider && change.kind!=='deleted') {
    const result=await analyze({scope,repo,change,observation,signal,onProgress,baseRows:baseline.current.rows});
    manifestKey=result.manifestKey;
    for(const row of result.rows){
      if(row.fromFile!==change.path || row.lineage?.status==='historical')continue;
      if(!row.from || !row.to || !row.action)throw Error('Incomplete relationship returned by analysis.');
      const key=identityOf(row);
      if(incoming.has(key))throw Error('Ambiguous relationship identity in staged analysis.');
      incoming.set(key,row);
    }
  } else if (change.kind !== 'deleted' && !reviewReason) {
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
    if(!symbolsBefore.has(name))symbolChanges.added++;
    else if(JSON.stringify(hashes)!==JSON.stringify(symbolsBefore.get(name)))symbolChanges.modified++;
  }
  for(const name of symbolsBefore.keys())if(!symbolsAfter.has(name))symbolChanges.removed++;
  const db = await openCbaIndexedDB();
  const id = crypto.randomUUID();
  const key = proposalKey(scope,observation,change);
  const pagesKey = scope+':assurance:operations:'+id+':';
  const counts = {added:0,modified:0,retired:0};
  const pageHashes=[];
  let operations = [], pages = 0, rowCount = 0, maxRef = 0, unmanaged = 0;
  const seen = new Set(), nodes = new Map();
  const paths = new Set([change.path,change.previousPath].filter(Boolean));
  async function flush() {
    if (!operations.length) return;
    pageHashes.push(await digestText(JSON.stringify(operations)));
    await putRawRecord(db,STORE,pagesKey+pages++,operations);
    operations = [];
  }
  async function note(kind,row) {
    counts[kind]++;
    operations.push({kind,from:row.from,to:row.to,traceId:row.traceId,evidence:row.relationshipEvidence?.lines || []});
    if (operations.length === 50) await flush();
  }
  async function* transform() {
    for await (const batch of iterateRecordArray(db,STORE,baseline.current.rows,{signal})) {
      for (let i=0; i<batch.length; i++) {
        const row=batch[i];
        maxRef=Math.max(maxRef, Number(row.rowRef)||0);
        if (row.lineage?.status==='historical') continue;
        for (const side of ['from','to']) {
          if (paths.has(row[side+'File']) && row[side+'NodeId']) {
            const key=JSON.stringify([row[side+'File'],row[side]]);
            const id=row[side+'NodeId'];
            nodes.set(key,nodes.has(key) && nodes.get(key)!==id ? null : id);
          }
        }
        if (!paths.has(row.fromFile)) continue;
        if(reviewReason){unmanaged++;continue;}
        const old=row.relationshipEvidence, identity=identityOf(row);
        if(!row.canonicalRelationshipId && incoming.has(identity)){
          const next=incoming.get(identity);
          incoming.delete(identity);
          if(!provider || !row.traceId){unmanaged++;continue;}
          batch[i]={...row,sourceEvidence:next.sourceEvidence || row.sourceEvidence,
            relationshipEvidence:next.relationshipEvidence || row.relationshipEvidence,
            lineage:{...row.lineage,reviewRequiredAtCommit:targetSha}};
          await note('modified',batch[i]);continue;
        }
        if (!old?.supported || old.version!==2 || old.fromFile!==row.fromFile || !row.canonicalRelationshipId || !row.traceId) { incoming.delete(identity); unmanaged++; continue; }
        if (seen.has(identity)) throw Error('Duplicate active relationship identity. Reconcile the source before merging.');
        seen.add(identity);
        const fresh=incoming.get(identity);
        if (!fresh) {
          if(provider && change.kind!=='deleted'){unmanaged++;continue;}
          batch[i]={...row,lineage:{...row.lineage,status:'historical',retiredAtCommit:targetSha}};
          await note('retired',row);
        } else {
          incoming.delete(identity);
          if (JSON.stringify(old)!==JSON.stringify(fresh.relationshipEvidence)) {
            batch[i]={...row,relationshipEvidence:fresh.relationshipEvidence,lineage:{...row.lineage,reviewRequiredAtCommit:targetSha}};
            await note('modified',batch[i]);
          }
        }
      }
      rowCount+=batch.length;
      yield batch;
    }
    let added=[];
    for (const row of incoming.values()) {
      row.rowRef=++maxRef;
      row.lineage={version:1,scope,status:'current',observedAtCommit:targetSha};
      for (const side of ['from','to']) {
        const node=nodes.get(JSON.stringify([row[side+'File'],row[side]]));
        if(node===null)throw Error('Ambiguous saved endpoint. Resolve its identity before merging.');
        row[side+'NodeId']=node;
      }
      delete row.traceId; delete row.edgeId;
      const [item]=ensureCodeArchitectureTraceIds([row]);
      for (const side of ['from','to']) nodes.set(JSON.stringify([item[side+'File'],item[side]]),item[side+'NodeId']);
      await note('added',item);
      rowCount++; added.push(item);
      if (added.length===128) { yield added; added=[]; }
    }
    if (added.length) yield added;
    await flush();
  }
  try {
    const rows=await stageArrayBatches(db,STORE,scope,transform(),{signal});
    if (signal?.aborted) throw new DOMException('Cancelled','AbortError');
    const metadata=baseline.current.metadata || {};
    const previous=metadata.assuranceUpdate;
    const matches=!!previous?.rowsRoot && previous.rowsRoot===baseline.current.rows?.root && previous.targetSha===targetSha && previous?.baselineSha===observation.baselineSha;
    const reviewed=new Set(matches && previous.reviewed ? await hydrateRecord(db,STORE,previous.reviewed) : []);
    if(!unmanaged)reviewed.add(change.path);
    const reviewedRecord=await stageRecord(db,STORE,scope+':assurance:reviewed-files',[...reviewed],{signal});
    const synchronized=!!observation.baselineSha && reviewed.size===observation.total && !unmanaged;
    const result={...baseline.current,rows,metadata:{...metadata,rowCount,updatedAt:new Date().toISOString(),
      assuranceBaselineSha:synchronized?targetSha:observation.baselineSha||metadata.commitSha||'',
      assuranceUpdate:{rowsRoot:rows.root,reviewReason:reviewReason?.trim() || null,file:change.path,targetSha,baselineSha:observation.baselineSha || null,reviewed:reviewedRecord,reviewedCount:reviewed.size,synchronized,operations:pagesKey,operationPages:pages,manifestKey}}};
    const proposal={id,symbolChanges:!provider && change.path.endsWith('.py') && (observation.baselineSha || change.kind==='added')?symbolChanges:null,reviewReason:reviewReason?.trim() || null,file:change.path,targetSha,sequence:baseline.sequence,base:baseline.current,result,counts,unmanaged,pagesKey,pages,pageHashes};
    const tx=db.transaction(STORE,'readwrite'),done=transactionDone(tx);
    tx.objectStore(STORE).put({key,value:proposal});
    tx.objectStore(STORE).put({key:key+':summary',value:{id,counts}});
    await done;
    return proposal;
  } finally {db.close();}
}
