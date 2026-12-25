import {createHazardTaskYield} from './hazardTaskYield';
import {hazardCheckpoint} from './hazardDiscoveryDiagnostics';
import {withHazardDiagnostic} from './hazardDiscoveryDiagnostics';
import {architectureRowScopes} from '../../components/architectureSceneScope';
import {isExcludedArchitectureRelationship} from '../code-architecture-context/architectureSourceScope';
import {buildFunctionalModelRowsAsync,functionalInputKeyAsync,functionalCatalogKeysReady,functionalCatalogKey,functionalCatalogTraceId,buildCatalogFunctionalRows} from '../code-architecture-context/functionalModel';
import {readRecord,writeRecord,stageRecord,hydrateRecordRows,hydrateRecord,hydrateRecordSelection,isChunkedRecord,iterateRecordArrayDescriptors,readRecordFieldsBatch} from '../code-architecture-storage/chunkedRecord';

const FIELDS=['from','to','fromFunction','toFunction','architecture','fromArchitecture','toArchitecture','functionalAbstraction','lineage','hazardAnalysisEligibility','hazardAnalysisEligibilitySource','lifecyclePhase'];
const check=signal=>{if(signal?.aborted)throw new DOMException('Loading architecture cancelled.','AbortError');};
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
const revision=record=>record.root.split(':$part:').pop();
const catalogKey=(scope,record)=>`${scope}:hazard-catalog:v4:${revision(record)}`;
const summaryKey=(scope,record)=>`${scope}:hazard-summary:v1:${revision(record)}`;
export async function readArchitectureHazardSummary(db,store,scope,record,options) {
  const summary=await readRecord(db,store,summaryKey(scope,record),options);
  return summary?.version===1 && summary.root===record.root && Array.isArray(summary.groups) ? summary : null;
}
const invalidFunctional='Complete Functional processing for this source before hazard analysis.';
const artifactGroupsMatch=(row,scope)=>!row.functionalAbstraction && row.lineage?.status!=='historical' &&
  (!row.lineage?.scope || row.lineage.scope===scope) && !isExcludedArchitectureRelationship(row) &&
  (!(row.from || row.fromFunction) || row.fromArchitecture) && (!(row.to || row.toFunction) || row.toArchitecture);
const functionalScopes=row=>{
  const {source,target}=row.functionalAbstraction;
  return architectureRowScopes({from:source.label,to:target?.label || source.label,
    fromArchitecture:source.architecture,toArchitecture:target?.architecture || source.architecture});
};

// This revision-addressed index contains storage references and projection
// recipes, never hydrated source evidence or precomputed Functional bodies.
export async function ensureArchitectureHazardCatalog(db,store,scope,record,{signal,rows,allowedScopes=[scope],onProgress=()=>{},catalogOnly=false}={}) {
  check(signal);
  const outlineKey=summaryKey(scope,record);
  if(catalogOnly){
    const summary=await withHazardDiagnostic('hazard.catalog.read-summary-cache',()=>readArchitectureHazardSummary(db,store,scope,record,{signal}));
    if(summary){hazardCheckpoint('hazard.catalog.summary-cache-hit','complete',{sourceRows:summary.sourceRows,nodes:summary.groups.length});return summary;}
    hazardCheckpoint('hazard.catalog.summary-cache-miss','complete');
  }
  const key=catalogKey(scope,record),saved=await withHazardDiagnostic('hazard.catalog.read-v4-cache',()=>readRecord(db,store,key,{signal}));
  if(saved?.version===4 && saved.root===record.root){hazardCheckpoint('hazard.catalog.v4-cache-hit','complete',{sourceRows:saved.sourceRows,nodes:saved.groups.length});return saved;}
  hazardCheckpoint(saved?'hazard.catalog.v4-cache-rejected':'hazard.catalog.v4-cache-miss','complete');
  if(catalogOnly){
    // Older releases already saved a category outline against this immutable
    // revision. Reuse only its labels/counts; selected rows still use v4 validation.
    const legacy=await withHazardDiagnostic('hazard.catalog.read-v3-cache',()=>readRecord(db,store,`${scope}:hazard-catalog:v3:${revision(record)}`,{signal}));
    if(legacy?.version===3 && legacy.root===record.root && Array.isArray(legacy.groups)){
      const summary={version:1,root:record.root,scope,functional:legacy.functional,sourceRows:legacy.sourceRows,error:legacy.error || '',
        groups:legacy.groups.map(({key,label,count})=>({key,label,count}))};
      hazardCheckpoint('hazard.catalog.v3-outline-reused','complete',{sourceRows:summary.sourceRows,nodes:summary.groups.length});
      check(signal);await withHazardDiagnostic('hazard.catalog.save-summary',()=>writeRecord(db,store,outlineKey,summary,{signal}));
      return summary;
    }

  }
  const cooperate=createHazardTaskYield(signal);
  const descriptors=[],metadata=[];
  // Bound concurrent metadata reads. Serial row-by-row IndexedDB round trips
  // dominate cold discovery; evidence fields are never requested here.
  let batch=[],index=0,metadataProgress=()=>{};
  const consume=async(inMemoryRows)=>{
    const values=inMemoryRows || await readRecordFieldsBatch(db,store,batch,FIELDS,{signal});
    check(signal);
    for(let i=0;i<values.length;i++){
      const row=values[i],descriptor=batch[i];
      if(row.lineage?.scope && !allowedScopes.includes(row.lineage.scope))throw new Error('Saved architecture contains rows owned by another project or repository.');
      if(!catalogOnly)descriptors.push(isChunkedRecord(descriptor)?descriptor:await stageRecord(db,store,scope,descriptor,{signal}));
      metadata.push(row);
    }
    index+=values.length;batch=[];onProgress(index);metadataProgress({sourceRows:index});
    // IndexedDB already returned control to the event loop during the read.
    if(inMemoryRows)await cooperate();
  };
  await withHazardDiagnostic('hazard.catalog.scan-metadata',async progress=>{
    metadataProgress=progress;
    // A save already owns the rows. Avoid walking the stored tree again.
    if(rows && catalogOnly){
      for(let i=0;i<rows.length;i+=128){
        await consume(rows.slice(i,i+128));
      }
      return;
    }
    for await(const descriptor of iterateRecordArrayDescriptors(db,store,record,{signal})){
      batch.push(descriptor);if(batch.length===128)await consume();
    }
    if(batch.length)await consume();
  });
  const functional=functionalCatalogKeysReady(metadata);
  if(!functional && metadata.some(row=>row.functionalAbstraction))hazardCheckpoint('hazard.catalog.functional-incomplete','complete',{sourceRows:metadata.length});
  if(catalogOnly)return withHazardDiagnostic('hazard.catalog.build-summary',async progress=>{
    const groups=new Map(),seen=new Set();
    // Only a save holding the original rows can certify equivalence here.
    let artifactCompatible=!!rows && !functional;
    for(let i=0;i<metadata.length;i++){
      const row=metadata[i];
      if(artifactCompatible)artifactCompatible=!!artifactGroupsMatch(row,scope);
      if(functional){
        if(row.lineage?.status==='historical')continue;
        const key=functionalCatalogKey(row);
        if(seen.has(key))continue;
        seen.add(key);
      }
      for(const allocation of functional?functionalScopes(row):architectureRowScopes(row)){
        if(!groups.has(allocation.key))groups.set(allocation.key,{...allocation,count:0});
        groups.get(allocation.key).count++;
      }
      if(i%1024===0)await cooperate();
    }
    const summary={version:1,root:record.root,scope,functional,sourceRows:metadata.length,
      ...(artifactCompatible ? {artifactScopeVersion:1} : {}),
      error:!functional && metadata.some(row=>row.functionalAbstraction)?invalidFunctional:'',groups:[...groups.values()]};
    progress({sourceRows:metadata.length,nodes:summary.groups.length});
    check(signal);await withHazardDiagnostic('hazard.catalog.save-summary',()=>writeRecord(db,store,outlineKey,summary,{signal}));return summary;
  });
  const groups=new Map(),members=new Map(),internals=new Map();
  const add=(allocation,entry)=>{
    if(!groups.has(allocation.key))groups.set(allocation.key,{...allocation,entries:[]});
    groups.get(allocation.key).entries.push(entry);
  };
  if(functional){
    for(let i=0;i<metadata.length;i++){
      const row=metadata[i];if(row.lineage?.status==='historical')continue;
      const model=row.functionalAbstraction,key=functionalCatalogKey(row);
      if(!members.has(key))members.set(key,[]);members.get(key).push(i);
      if(model.disposition==='internal'){
        if(!internals.has(model.source.id))internals.set(model.source.id,[]);
        internals.get(model.source.id).push(i);
      }
      if(i%1024===0){check(signal);await pause();}
    }
    let ordinal=0;
    for(const [key,direct] of [...members].sort(([a],[b])=>a.localeCompare(b))){
      check(signal);ordinal++;
      const first=metadata[direct[0]],model=first.functionalAbstraction;
      const supporting=model.disposition==='internal'||model.importedSnapshot?[]:[model.source.id,model.target?.id].flatMap(id=>internals.get(id)||[]);
      const indices=[...new Set([...direct,...supporting])].sort((a,b)=>a-b);
      const entry={ordinal,traceId:functionalCatalogTraceId(first,key),indices,
        descriptors:indices.map(index=>descriptors[index]),inputKeys:indices.map(index=>metadata[index].functionalAbstraction.inputKey)};
      for(const allocation of functionalScopes(first))add(allocation,entry);
      if(ordinal%128===0){onProgress(ordinal);await pause();}
    }
  }else{
    for(let index=0;index<metadata.length;index++){
      for(const allocation of architectureRowScopes(metadata[index]))add(allocation,{index,descriptor:descriptors[index]});
      if(index%1024===0){check(signal);await pause();}
    }
  }
  const catalog={version:4,root:record.root,scope,functional,sourceRows:metadata.length,
    error:!functional && metadata.some(row=>row.functionalAbstraction)?invalidFunctional:'',groups:[]};
  for(const group of groups.values()){
    check(signal);
    const entriesRecord=await stageRecord(db,store,`${scope}:hazard-membership:v4`,group.entries,{signal});
    catalog.groups.push({key:group.key,label:group.label,count:group.entries.length,entriesRecord});
  }
  check(signal);await writeRecord(db,store,key,catalog,{signal});return catalog;
}

// Entire projects need every relationship. Project the saved source once instead
// of building CSCI memberships and persisting a separate cache entry per link.
export async function readEntireArchitectureHazardSource(db,store,record,allowedScopes,{signal,onMetrics,onRows}={}) {
  const rows=await hydrateRecordRows(db,store,record,{signal,onMetrics,onRows,immutableEvidence:true});
  check(signal);
  for(const row of rows){
    if(row.lineage?.scope && !allowedScopes.includes(row.lineage.scope))throw new Error('Saved architecture contains rows owned by another project or repository.');
  }
  if(!rows.some(row=>row.functionalAbstraction)){
    return {rows,sourceIndices:rows.map((_,index)=>index),preparedFunctional:false};
  }
  const projected=await buildFunctionalModelRowsAsync(rows,{signal});
  if(!projected.length)return {rows:[],sourceIndices:[],preparedFunctional:false,error:invalidFunctional};
  return {rows:projected,sourceIndices:[],preparedFunctional:true};
}

export async function readArchitectureHazardSelection(db,store,record,catalog,selectedKeys,{signal,onMetrics,onRows}={}) {
  if(catalog.root!==record.root)throw new Error('Architecture catalog does not match the selected source revision.');
  const selected=selectedKeys===undefined?catalog.groups:catalog.groups.filter(group=>selectedKeys.has(group.key));
  const entries=[];
  for(const group of selected)for(const entry of await hydrateRecord(db,store,group.entriesRecord,{signal}))entries.push(entry);
  let rows=[];const sourceIndices=[];
  if(catalog.functional){
    const unique=new Map(entries.map(entry=>[entry.ordinal,entry]));
    const projected=[];
    for(const entry of [...unique.values()].sort((a,b)=>a.ordinal-b.ordinal)){
      check(signal);
      const key=`${catalog.scope}:hazard-projection:v5:${revision(record)}:${entry.ordinal}`;
      let prepared=await readRecord(db,store,key,{signal});
      if(prepared?.root!==record.root || prepared?.ordinal!==entry.ordinal || !isChunkedRecord(prepared?.descriptor)){
        // Validate only the selected group and its complete supporting closure.
        // An invalid group never returns partial or unvalidated analysis rows.
        const input=await hydrateRecordSelection(db,store,entry.descriptors,{signal,immutableEvidence:true,onMetrics});
        for(let i=0;i<input.length;i++){
          if(await functionalInputKeyAsync(input[i],{signal})!==entry.inputKeys[i])return {rows:[],sourceIndices:[],preparedFunctional:false,error:invalidFunctional};
        }
        const row=buildCatalogFunctionalRows(input,entry.indices,new Map([[entry.traceId,entry.ordinal]])).find(row=>row.traceId===entry.traceId);
        if(!row)throw new Error('Functional catalog projection is incomplete.');
        const descriptor=await stageRecord(db,store,catalog.scope,row,{signal});
        prepared={root:record.root,ordinal:entry.ordinal,descriptor};
        check(signal);await writeRecord(db,store,key,prepared,{signal});
      }
      projected.push(prepared.descriptor);
    }
    rows=await hydrateRecordSelection(db,store,projected,{signal,immutableEvidence:true,onMetrics,onRows});
  }else{
    const unique=new Map(entries.map(entry=>[entry.index,entry]));
    const ordered=[...unique.values()].sort((a,b)=>a.index-b.index);
    rows=await hydrateRecordSelection(db,store,ordered.map(entry=>entry.descriptor),{signal,immutableEvidence:true,onMetrics,onRows});
    for(const entry of ordered)sourceIndices.push(entry.index);
  }
  return {rows,sourceIndices,preparedFunctional:catalog.functional};
}
