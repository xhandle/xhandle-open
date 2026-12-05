import {hazardValueBytes} from './hazardMemory';
import {reviewFastHazards} from './fastHazardSemanticReview';
import {resultsFirstPrompt} from './resultsFirstHazardPipeline';
import {fetchLLMResponse} from '../../components/aiAnalysisSTPA';
import {stpaMinimumAssessmentIssues,prepareStpaDraft} from './stpaCompletionPolicy';
const parse=value=>typeof value==='string'?JSON.parse(value.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')):value;
const peer=({source,assessment})=>({id:source.id,phrase:source.phrase,applicable:assessment.applicable,uca:assessment.uca,causalScenario:assessment.causalScenario});
// Every family is compared across durable page boundaries. Large families use
// pairwise windows: all peers are visited, while at most fourteen cases reside
// in a review request. Corrections restart the pass, including earlier siblings.
export async function reconcileBoundedHazards({store,id,context,sourceAt,makeRow,signal,checkSettings=()=>{},onProgress=()=>{},onResidentState=()=>{},review=reviewFastHazards,
 request=(prompt,options)=>fetchLLMResponse(prompt,{},[],'',{codeArchitectureWorkflow:true,workflow:'hazard-row-generation',signal,...options})}){
 const check=()=>{if(signal?.aborted)throw new DOMException('Hazard review stopped.','AbortError');checkSettings();};
 if(await store.familyMemberCount(id)!==(await store.manifest(id)).committed)throw Error('Cross-batch relationship index is incomplete.');
 let run=await store.manifest(id);if(run.semanticReview?.status==='complete')return run;
 // A hash-ordered cursor cannot be interpreted as an ordinal-ordered prefix.
 // Recheck that unfinished pass after migration; generated rows stay durable.
 if(run.semanticReview && run.semanticReview.order!=='first-ordinal-v1')run=await store.reviewProgress(id,{...run.semanticReview,order:'first-ordinal-v1',after:undefined},{expectedRevision:run.revision||0});
 const decoded=new Map();let decodedBytes=0;
 const entries=async ordinals=>{const values=[];for(const ordinal of ordinals){check();const start=Math.floor(ordinal/256)*256;let page=decoded.get(start);
  if(!page){const rows=await store.readPage(id,start,256,{signal}),bytes=hazardValueBytes(rows);page={rows,bytes};while(decoded.size>=2 || decoded.size && decodedBytes+bytes>16*1024*1024){const first=decoded.keys().next().value;decodedBytes-=decoded.get(first).bytes;decoded.delete(first);}if(bytes<=16*1024*1024){decoded.set(start,page);decodedBytes+=bytes;}}
  const row=page.rows[ordinal-start];values.push({ordinal,source:await sourceAt(ordinal,row),assessment:row.assessment,row});}return values;};
 for(let pass=run.semanticReview?.pass || 0;pass<4;pass++){
  // Preserve the existing small-run shared contract ledger rule. Once it does
  // not fit, retain none; never pass a truncated ledger as complete context.
  let contracts=[],contractBytes=2;
  for await(const page of store.pages(id,{signal})){for(const row of page.rows){if(row.assessment?.applicable!=='Yes'||!row.assessment.softwareRequirement)continue;const item={id:row.id,softwareRequirement:row.assessment.softwareRequirement};contractBytes+=JSON.stringify(item).length+1;if(contractBytes>24000){contracts=null;break;}contracts.push(item);}if(!contracts)break;}
  const base={...context,sourceConformanceOnly:true,...(contracts?.length?{generatedRequirementContracts:contracts}:{})};
  let changed=Boolean(run.semanticReview?.pass===pass && run.semanticReview?.changed),after=run.semanticReview?.pass===pass?run.semanticReview?.after:undefined;
  for await(const family of store.families(id,{after,signal})){
   check();
   for await(const ordinals of store.familyOrdinals(id,family,{signal})){
    let targets=await entries(ordinals);const applicable=targets.filter(entry=>entry.assessment?.applicable==='Yes');if(!applicable.length)continue;
    for await(const peerOrdinals of store.familyOrdinals(id,family,{signal})){
     check();const peers=await entries(peerOrdinals),related=new Map([...targets,...peers].map(entry=>[entry.source.id,peer(entry)]));
     const reviewContext={...base,relatedGuidePhraseCases:[...related.values()],relatedCaseFieldCoverage:['id','phrase','applicable','uca','causalScenario']};
     onResidentState({reviewEntries:targets.length,reviewPeers:peers.length,contractBytes:contracts?contractBytes:0,reviewCachePages:decoded.size,reviewCacheBytes:decodedBytes});
     const findings=await review({method:'STPA',entries:targets.filter(entry=>entry.assessment?.applicable==='Yes'),context:reviewContext,signal,onProgress:message=>onProgress({message})});
     const failed=targets.filter(entry=>entry.assessment?.applicable==='Yes' && findings[entry.source.id]?.length);
     for(const entry of targets.filter(entry=>entry.assessment?.applicable==='Yes'))if(!Array.isArray(findings[entry.source.id]))throw Error('Cross-batch review returned incomplete findings.');
     if(!failed.length)continue;
     if(pass===3)throw Error('Cross-batch source consistency remains unresolved. Committed work is retained; previous completed results remain authoritative.');
     const locked=failed.map(entry=>({...entry.source,screenedApplicability:entry.assessment.applicable,screenedRationale:entry.assessment.applicabilityRationale}));
     const feedback=Object.fromEntries(failed.map(entry=>[entry.source.id,{sourceConsistencyIssues:findings[entry.source.id],previousAssessment:entry.assessment,allowAutomaticRationaleCorrection:!entry.source.reviewedApplicability}]));
     const corrected=parse(await request(resultsFirstPrompt('STPA',locked,reviewContext,feedback),{maxTokens:24000,beforeRequest:checkSettings}));check();
     const changes=[];
     for(let i=0;i<failed.length;i++){
      const entry=failed[i],matches=Array.isArray(corrected)?corrected.filter(row=>row.id===entry.source.id):[];
      const assessment=prepareStpaDraft(matches[0],locked[i],reviewContext);
      if(matches.length!==1 || assessment?.applicable!==entry.assessment.applicable || stpaMinimumAssessmentIssues(assessment,locked[i]).length)throw Error('Cross-batch correction failed validation. Committed work retained.');
      if(entry.source.reviewedApplicability)assessment.applicabilityRationale=entry.assessment.applicabilityRationale;
      changes.push({ordinal:entry.ordinal,row:await makeRow(entry.ordinal,assessment,entry.row)});
     }
     run=await store.replaceGeneratedRows(id,changes,{expectedRevision:run.revision||0,signal});changed=true;decoded.clear();decodedBytes=0;targets=await entries(ordinals);
    }
   }
   run=await store.reviewProgress(id,{order:'first-ordinal-v1',status:'running',pass,after:family,changed},{expectedRevision:run.revision||0});
   onProgress({message:`Checking cross-batch STPA consistency (pass ${pass+1})…`});
  }
  if(!changed)return store.reviewProgress(id,{order:'first-ordinal-v1',status:'complete',pass,completedAt:new Date().toISOString()},{expectedRevision:run.revision||0});
  run=await store.reviewProgress(id,{order:'first-ordinal-v1',status:'running',pass:pass+1,changed:false},{expectedRevision:run.revision||0});
 }
 throw Error('Cross-batch STPA review did not complete.');
}
