import {architectureRowScopes} from '../../components/architectureSceneScope';
import {functionalModelIsReady,functionalInputKeyAsync,functionalCatalogKeysReady,functionalCatalogKey,functionalCatalogTraceId,buildCatalogFunctionalRows} from '../code-architecture-context/functionalModel';
import {readRecord,writeRecord,stageRecord,hydrateRecord,hydrateRecordSelection,isChunkedRecord,iterateRecordArrayDescriptors,readRecordFields} from '../code-architecture-storage/chunkedRecord';

const FIELDS=['from','to','fromFunction','toFunction','architecture','fromArchitecture','toArchitecture','functionalAbstraction','lineage','hazardAnalysisEligibility','hazardAnalysisEligibilitySource','lifecyclePhase'];
const check=signal=>{if(signal?.aborted)throw new DOMException('Loading architecture cancelled.','AbortError');};
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
const catalogKey=(scope,record)=>`${scope}:hazard-catalog:v3:${record.root.split(':$part:').pop()}`;

// Immutable catalogs are addressed by the row revision, so publication, restore,
// edits and imports cannot accidentally reuse a previous revision's membership.
export async function ensureArchitectureHazardCatalog(db,store,scope,record,{signal,rows,allowedScopes=[scope],onProgress=()=>{}}={}) {
  check(signal);
  const key=catalogKey(scope,record),saved=await readRecord(db,store,key,{signal});
  if(saved?.version===3 && saved.root===record.root)return saved;
  const descriptors=[],metadata=[];
  let index=0;
  for await(const descriptor of iterateRecordArrayDescriptors(db,store,record,{signal})){
    const row=rows?Object.fromEntries(FIELDS.filter(field=>rows[index][field]!==undefined).map(field=>[field,rows[index][field]]))
      :await readRecordFields(db,store,descriptor,FIELDS,{signal});
    if(row.lineage?.scope && !allowedScopes.includes(row.lineage.scope))throw new Error('Saved architecture contains rows owned by another project or repository.');
    // Inline rows may contain evidence. Retain only a storage reference while
    // scanning a cold Functional cohort, never all decoded inline row bodies.
    descriptors.push(isChunkedRecord(descriptor)?descriptor:await stageRecord(db,store,scope,descriptor,{signal}));
    metadata.push(row);index++;
    if(index%128===0){onProgress(index);await pause();}
  }
  let functional=rows?functionalModelIsReady(rows):functionalCatalogKeysReady(metadata);
  if(functional && !rows){
    // One-time compatibility validation is bounded to one source row. Never
    // trust a persisted abstraction after its implementation has been edited.
    for(let i=0;i<metadata.length;i++){
      if(metadata[i].lineage?.status==='historical')continue;
      const row=await hydrateRecord(db,store,descriptors[i],{signal});
      if(await functionalInputKeyAsync(row,{signal})!==metadata[i].functionalAbstraction.inputKey){functional=false;break;}
      if(i%32===0){onProgress(i);await pause();}
    }
  }
  const groups=new Map(),members=new Map(),internals=new Map();
  const add=(scope,entry)=>{if(!groups.has(scope.key))groups.set(scope.key,{...scope,entries:[]});groups.get(scope.key).entries.push(entry);};
  if(functional){
    for(let i=0;i<metadata.length;i++){
      const row=metadata[i];if(row.lineage?.status==='historical')continue;
      const model=row.functionalAbstraction,key=functionalCatalogKey(row);
      if(!members.has(key))members.set(key,[]);members.get(key).push(i);
      if(model.disposition==='internal'){if(!internals.has(model.source.id))internals.set(model.source.id,[]);internals.get(model.source.id).push(i);}
    }
    let ordinal=0;
    for(const [key,direct] of [...members].sort(([a],[b])=>a.localeCompare(b))){
      check(signal);ordinal++;
      const first=metadata[direct[0]],model=first.functionalAbstraction;
      const supporting=model.disposition==='internal'||model.importedSnapshot?[]:[model.source.id,model.target?.id].flatMap(id=>internals.get(id)||[]);
      const indices=[...new Set([...direct,...supporting])].sort((a,b)=>a-b);
      const input=rows?indices.map(index=>rows[index]):await hydrateRecordSelection(db,store,indices.map(index=>descriptors[index]),{signal,immutableEvidence:true});
      const traceId=functionalCatalogTraceId(first,key);
      const projected=buildCatalogFunctionalRows(input,indices,new Map([[traceId,ordinal]])).find(row=>row.traceId===traceId);
      if(!projected)throw new Error('Functional catalog projection is incomplete.');
      const descriptor=await stageRecord(db,store,scope,projected,{signal});
      for(const allocation of architectureRowScopes(projected))add(allocation,{ordinal,descriptor});
      await pause();
    }
  }else{
    for(let index=0;index<metadata.length;index++)for(const allocation of architectureRowScopes(metadata[index]))add(allocation,{index,descriptor:descriptors[index]});
  }
  const catalog={version:3,root:record.root,functional,sourceRows:metadata.length,
    error:!functional && metadata.some(row=>row.functionalAbstraction)?'Complete Functional processing for this source before hazard analysis.':'',groups:[]};
  for(const group of groups.values()){
    const entriesRecord=await stageRecord(db,store,`${scope}:hazard-membership:v1`,group.entries,{signal});
    catalog.groups.push({key:group.key,label:group.label,count:group.entries.length,entriesRecord});
  }
  check(signal);await writeRecord(db,store,key,catalog,{signal});return catalog;
}

export async function readArchitectureHazardSelection(db,store,record,catalog,selectedKeys,{signal,onMetrics}={}) {
  if(catalog.root!==record.root)throw new Error('Architecture catalog does not match the selected source revision.');
  const selected=selectedKeys===undefined?catalog.groups:catalog.groups.filter(group=>selectedKeys.has(group.key));
  const entries=[];for(const group of selected)for(const entry of await hydrateRecord(db,store,group.entriesRecord,{signal}))entries.push(entry);
  let rows=[];const sourceIndices=[];
  if(catalog.functional){
    const unique=new Map(entries.map(entry=>[entry.descriptor.root,entry]));
    rows=await hydrateRecordSelection(db,store,[...unique.values()].sort((a,b)=>a.ordinal-b.ordinal).map(entry=>entry.descriptor),{signal,immutableEvidence:true,onMetrics});
  }else{
    const unique=new Map(entries.map(entry=>[entry.index,entry]));
    const ordered=[...unique.values()].sort((a,b)=>a.index-b.index);
    rows=await hydrateRecordSelection(db,store,ordered.map(entry=>entry.descriptor),{signal,immutableEvidence:true,onMetrics});
    for(const entry of ordered)sourceIndices.push(entry.index);
  }
  return {rows,sourceIndices,preparedFunctional:catalog.functional};
}
