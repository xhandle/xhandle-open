import {openBoundedHazardStore} from '../code-architecture-hazard-analysis/boundedHazardStore';
import {streamHazardSummary} from '../code-architecture-hazard-analysis/streamHazardSummary';
import {hazardJsonDigest} from '../code-architecture-hazard-analysis/hazardJson';
import {BOUNDED_ARTIFACT_DB,notifyBoundedArtifact} from '../code-architecture-assurance/boundedSoftwareRequirements';
import {storageKeyFor} from '../code-architecture-assurance/artifactUtils';
import {settingsFromAuth} from '../code-architecture-context/codeAnalysisRun';
import {buildAIAuthOpts} from '../../components/backendConfig';
import {generateSafetyFindingsFromArchitectureElement,coverageFindingForHazardRow,hazardFocusScorer} from './safetyRemediationAi';
export const FINDING_KIND='safety-findings';
export const findingEditableFields=['title','description','hazard','causalFactor','proposedMitigation','owner','reviewStatus','implementationStatus','verificationStatus'];
export const openBoundedFindingStore=()=>openBoundedHazardStore({name:BOUNDED_ARTIFACT_DB,ordinalPrefix:'AR-',editableFields:findingEditableFields});
export const findingScope=(projectId,repoId,element)=>storageKeyFor(FINDING_KIND,projectId,JSON.stringify([repoId,element?.id || element?.rowRef]));
const check=signal=>{if(signal?.aborted)throw new DOMException('Finding generation stopped.','AbortError');};
async function* hazardPages(run,signal){
 for await(const page of streamHazardSummary(run,{signal}))yield {offset:page.offset,rows:page.rows.map((cells,index)=>({id:`hazard-row-${page.offset+index+1}`,...Object.fromEntries(page.headers.map((header,column)=>[header,cells[column]]))}))};
}
// Select the same global top thirty rows as the ordinary remediation path.
// Ties retain source ordinal order; no batch becomes an independent scope.
export async function focusedSavedHazards(run,element,{signal,onProgress=()=>{}}={}){
 const score=hazardFocusScorer(element),selected=[];
 for await(const page of hazardPages(run,signal)){
  for(let index=0;index<page.rows.length;index++){
   const row=page.rows[index],entry={row,index:page.offset+index,score:score(row)};
   selected.push(entry);selected.sort((a,b)=>b.score-a.score || a.index-b.index);if(selected.length>30)selected.pop();
  }
  onProgress({message:`Selecting remediation context from ${page.offset+page.rows.length} saved assessments…`});
 }
 const matched=selected.filter(entry=>entry.score>0);
 return (matched.length?matched:selected).map(entry=>entry.row);
}
export async function deriveBoundedSafetyFindings({hazardAnalysis,element,project,repoMeta={},riskRegister=[],signal,onProgress=()=>{},regenerate=false}){
 if(hazardAnalysis?.runState!=='complete' || hazardAnalysis?.__xhandlePagedHazard?.kind!=='ordinal')throw Error('Complete the saved STPA run before deriving remediation findings.');
 const projectId=project.id,repoId=repoMeta.repoId || repoMeta.repoName || hazardAnalysis.repoId,scope=findingScope(projectId,repoId,element);
 const settings=settingsFromAuth(buildAIAuthOpts());
 const identity=await hazardJsonDigest(['bounded-remediation-v1',hazardAnalysis.id,hazardAnalysis.__xhandlePagedHazard.revision,element,settings],{signal});
 const store=await openBoundedFindingStore();let run;
 try{
  for await(const attempt of store.attempts(scope))if(!regenerate && attempt.identity===identity && !attempt.clearedSnapshot && (!run || attempt.createdAt>run.createdAt))run=attempt;
  if(run?.state==='complete')return run;
  let base,focused;
  if(!run || !run.committed){
   focused=await focusedSavedHazards(hazardAnalysis,element,{signal,onProgress});check(signal);
   base=await generateSafetyFindingsFromArchitectureElement({element,hazardSummaryRows:focused,riskRegister,project,repoMeta,hazardAnalysis});check(signal);
   if(base.length>256)throw Error('The remediation provider exceeded the bounded finding batch. Existing findings remain saved.');
   if(!run)run=await store.begin({id:'finding-ordinal-'+crypto.randomUUID(),identity,scope,total:base.length+hazardAnalysis.__xhandlePagedHazard.total-focused.length,sourceCount:1,regenerate,metadata:{kind:FINDING_KIND,projectId,repoId,hazardRunId:hazardAnalysis.id,hazardRevision:hazardAnalysis.__xhandlePagedHazard.revision,elementId:element.id,baseCount:base.length,focusedRefs:focused.map(row=>row.id),coverageCursor:0,headers:[...new Set(base.flatMap(row=>Object.keys(row)))]}});
   if(base.length!==run.metadata.baseCount)throw Error('The resumed remediation response changed cardinality before its first commit. Start a new finding attempt.');
  }
  if(!run.sourcesCommitted)await store.commitSources(run.id,0,[{element,hazardRunId:hazardAnalysis.id,hazardRevision:hazardAnalysis.__xhandlePagedHazard.revision}]);
  const commit=async(findings,metadataPatch)=>{
   check(signal);if(JSON.stringify(settingsFromAuth(buildAIAuthOpts()))!==JSON.stringify(settings))throw Error('AI settings changed. Saved findings remain resumable.');
   if(findings.length){const offset=run.committed;run=await store.commitPage(run.id,offset,findings.map((finding,index)=>({id:`AR-${offset+index+1}`,cells:{...finding,id:`FND-${offset+index+1}`,'Trace ID':JSON.stringify([element.id,finding.coveredHazardRowRefs || finding.hazardRowRef,finding.title])}})),{signal,metadataPatch});}
   else run=await store.updateMetadata(run.id,metadataPatch,{expectedRevision:run.revision||0});
   onProgress({message:`Saved ${run.committed} of ${run.total} remediation findings…`,completed:run.committed,total:run.total});
  };
  if(!run.committed)await commit(base,{coverageCursor:0});
  base=null;focused=null;
  const covered=new Set(run.metadata.focusedRefs);
  for await(const page of hazardPages(hazardAnalysis,signal)){
   if(page.offset+page.rows.length<=run.metadata.coverageCursor)continue;
   if(page.offset!==run.metadata.coverageCursor)throw Error('Saved remediation coverage has a gap.');
   const findings=[];
   for(let i=0;i<page.rows.length;i++)if(!covered.has(page.rows[i].id))findings.push(coverageFindingForHazardRow({hazardRow:page.rows[i],index:page.offset+i,element,projectId,repoMeta,hazardAnalysis}));
   await commit(findings,{coverageCursor:page.offset+page.rows.length});
  }
  run=await store.publish(run.id,{signal,onProgress});notifyBoundedArtifact(run);return run;
 }finally{store.close();}
}
