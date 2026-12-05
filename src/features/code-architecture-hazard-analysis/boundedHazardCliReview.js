import {backendURL} from '../../lib/api/backendConfig';
import {isClaudeCodeEnabled} from '../../lib/claudeCodeConnection';
import {VERSION,EDITABLE,DEFINITIONS} from '../../lib/claudeCodeStpaReviewContract.mjs';
const fields={applicable:'Guide Phrase Applicable',applicabilityRationale:'Guide Phrase Applicability Rationale',uca:'Unsafe Control Action',loss:'Loss',hazard:'Hazard',causalScenario:'Causal Scenario',causalFactor:'Causal Factor',safetyConstraint:'Safety Constraint',softwareRequirement:'Software Safety Requirement',verification:'Verification',classification:'Safety Classification',classificationRationale:'Safety Significance Rationale',assumptions:'Assumptions',causalBasis:'Causal Assessment Basis',causalEvidence:'Causal Evidence / Assumption',evidenceQuote:'Causal Evidence Quote',executionDependency:'Execution Dependency',executionEvidenceQuote:'Execution Evidence Quote',operatorDependency:'Operator Dependency',operatorContextQuote:'Operator Context Quote',assessedAction:'Assessed Control Action'};
export async function reviewBoundedHazardsWithCli({store,id,signal,onProgress=()=>{},checkSettings=()=>{},organizationContext='',request}){
 const check=()=>{if(signal?.aborted)throw new DOMException('STPA review stopped.','AbortError');checkSettings();};
 const send=request || (async(path,{method='GET',body}={})=>{check();const response=await fetch(String(backendURL).replace(/\/$/,'')+'/api/claude-code/stpa-review'+path,{method,signal,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:undefined,...(body?{body:JSON.stringify(body)}:{})});const value=await response.json();if(!response.ok)throw Object.assign(Error(value.error||'Automatic review is pending.'),{code:value.code||'CLI_REVIEW_RETRY'});return value;});
 let run=await store.manifest(id);if(run.metadata.cliReview?.status==='complete')return run;
 if(!request && !isClaudeCodeEnabled())throw Object.assign(Error('Automatic STPA review is pending until the CLI connection is enabled.'),{code:'CLI_DISABLED'});
 if(run.metadata.cliReview && run.metadata.cliReview.basisRevision!==(run.revision||0))run=await store.updateMetadata(id,{cliReview:null},{expectedRevision:run.revision||0});
 const inputRevision=run.metadata.cliReview?.inputRevision??(run.revision||0);
 const first=(await store.readPage(id,0,1,{signal}))[0],headers=Object.keys(first.cells);
 const header={version:VERSION,total:run.total,sourceCount:run.sourceCount,scope:{reviewInputRevision:inputRevision,runId:id,projectId:run.metadata.projectId,repoId:run.metadata.repoId,architectureSnapshotHash:run.metadata.architectureSnapshotHash,functionalModelSnapshotHash:run.metadata.functionalModelSnapshotHash},columns:headers.map(name=>({name,editable:EDITABLE.has(name),definition:DEFINITIONS[name]||'Saved STPA assessment or immutable source field.'})),context:{organizationContext,operationalContext:run.metadata.operationalContext,operationalContexts:run.metadata.analysisOperationalContexts,organizationProfileProvenance:run.metadata.organizationProfileProvenance}};
 let started;
 try{started=await send('/ordinal',{method:'POST',body:{header,jobId:run.metadata.cliReview?.jobId}});}
 catch(error){
  if(error.code!=='CLI_JOB_EXPIRED')throw error;
  // Uploaded review copies are disposable; committed assessments and edits are
  // authoritative. Re-upload them without regenerating any assessment.
  run=await store.updateMetadata(id,{cliReview:null},{expectedRevision:run.revision||0});
  started=await send('/ordinal',{method:'POST',body:{header}});
 }
 const jobId=started.jobId;
 const save=async patch=>{check();run=await store.updateMetadata(id,{cliReview:{...run.metadata.cliReview,jobId,inputRevision,basisRevision:run.revision||0,...patch}},{expectedRevision:run.revision||0});};
 await save({status:'uploading'});
 try{
  for(let offset=started.progress.sources;offset<run.sourceCount;){
   const available=await store.readSources(id,offset,64,{signal}),rows=[];let bytes=0;for(const source of available){const size=new TextEncoder().encode(JSON.stringify(source)).length;if(rows.length && bytes+size>7*1024*1024)break;rows.push(source);bytes+=size;}
   await send(`/ordinal/${jobId}/sources/${offset}`,{method:'PUT',body:{rows}});offset+=rows.length;onProgress({message:`Preparing whole-dataset review source ${offset} of ${run.sourceCount}…`});
  }
  for(let offset=started.progress.rows;offset<run.total;){
   const page=await store.readPage(id,offset,Math.min(64,run.total-offset),{signal});const rows=page.map(row=>({id:row.id,cells:Object.fromEntries(headers.map(name=>[name,String(row.cells[name]??'')])),analystValues:row.analystValues}));
   await send(`/ordinal/${jobId}/rows/${offset}`,{method:'PUT',body:{rows}});offset+=rows.length;onProgress({message:`Preparing whole-dataset review ${offset} of ${run.total} assessments…`});
  }
  await send(`/ordinal/${jobId}/start`,{method:'POST',body:{}});await save({status:'reviewing'});
  let result;
  for(;;){check();result=await send('/job/'+jobId);if(result.status==='complete')break;if(result.status==='pending')throw Object.assign(Error(result.error?.message||'Automatic review is pending; saved corrections will resume.'),{code:result.error?.code||'CLI_REVIEW_RETRY'});onProgress({message:'Automatic CLI review is inspecting the complete durable STPA dataset…'});await new Promise((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(new DOMException('Review stopped.','AbortError'));};const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},1500);signal?.addEventListener('abort',abort,{once:true});});}
  if(result.totalOrdinals!==run.total)throw Error('The whole-dataset review changed required assessment identities.');
  for(let offset=run.metadata.cliReview.applied || 0;offset<run.total;){
   check();const page=await send(`/ordinal/${jobId}/rows?offset=${offset}&limit=64`),original=await store.readPage(id,offset,Math.min(64,run.total-offset),{signal}),changes=[];
   if(!page.rows.length || page.rows.length>original.length)throw Error('Incomplete reviewed result page.');
   for(let i=0;i<page.rows.length;i++){
    const reviewed=page.rows[i],prior=original[i];if(reviewed.ordinal!==offset+i || reviewed.id!==prior.id || Object.keys(reviewed.cells).length!==headers.length)throw Error('Reviewed assessment identity changed.');
    for(const name of headers){if(typeof reviewed.cells[name]!=='string' || (!EDITABLE.has(name) && reviewed.cells[name]!==String(prior.cells[name]??'')) || (Object.hasOwn(prior.analystValues||{},name)&&reviewed.cells[name]!==prior.analystValues[name]))throw Error('Automatic review changed protected source or analyst values.');}
    const assessment={...prior.assessment};for(const [key,column] of Object.entries(fields))if(Object.hasOwn(reviewed.cells,column))assessment[key]=reviewed.cells[column];changes.push({ordinal:offset+i,row:{...prior,assessment,cells:reviewed.cells}});
   }
   offset+=changes.length;run=await store.replaceGeneratedRows(id,changes,{expectedRevision:run.revision||0,signal,semanticDirty:false,cliProgress:{jobId,inputRevision,status:'saving',applied:offset}});onProgress({message:`Saving reviewed STPA assessments ${offset} of ${run.total}…`});
  }
  await save({status:'complete',applied:run.total,completedAt:new Date().toISOString(),metrics:result.metrics});return run;
 }catch(error){
  if(signal?.aborted){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);try{if(request)await request('/job/'+jobId+'/stop',{method:'POST',body:{}});else await fetch(String(backendURL).replace(/\/$/,'')+'/api/claude-code/stpa-review/job/'+jobId+'/stop',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:controller.signal});}catch{}finally{clearTimeout(timer);}}
  error.cliReviewJobId=jobId;throw error;
 }
}
