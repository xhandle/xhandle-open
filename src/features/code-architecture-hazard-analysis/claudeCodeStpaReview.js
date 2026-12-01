import {VERSION,STPA_REVIEW_QUALITY_VERSION,EDITABLE,DEFINITIONS,assertPackage,validateWholeReview} from '../../lib/claudeCodeStpaReviewContract.mjs';
import {sha256} from 'hash.js';
import {backendURL} from '../../lib/api/backendConfig';
import {isClaudeCodeEnabled} from '../../lib/claudeCodeConnection';
import {resolveCodeArchitectureHazardRun,saveCodeArchitectureHazardRun,HAZARD_EDIT_REVISION,getCodeArchitectureHazardRunById,getLatestCodeArchitectureHazardRun} from './codeArchitectureHazardStore';
import {summarySheetToHazardSummaryRows} from './codeArchitectureHazardUtils';
import {stpaReviewProgress} from './stpaReviewProgress';
import {safeHazardObserver} from './hazardCompletionSupport';
const check=signal=>{if(signal?.aborted)throw new DOMException('STPA review stopped.','AbortError');};
export function prepareStpaCliReview(run){
 return {...run,runState:'reviewing',postProcessingReview:{version:VERSION,phase:'review',remaining:null,dirty:false},reviewMessage:'STPA generated. Starting automatic Claude Code review.',reviewRetryAt:0};
}
export function buildStpaReviewPackage(run,{organizationContext=''}={}){
 const summary=run.generatedSheets?.Summary;
 if(!Array.isArray(summary)||summary.length<2)throw Error('The complete STPA dataset is unavailable for review.');
 const headers=[...summary[0]];if(!headers.includes('Raw Analysis Row ID'))headers.push('Raw Analysis Row ID');
 const rows=summary.slice(1).map((row,index)=>{
  const cells=Object.fromEntries(headers.map((header,column)=>[header,String(row[column] ?? '')]));
  const id=cells['Raw Analysis Row ID']||`${run.id}:assessment:${index+1}`;cells['Raw Analysis Row ID']=id;return {id,cells};
 });
 return assertPackage({version:VERSION,scope:{runId:run.id,projectId:run.projectId,repoId:run.repoId,architectureSnapshotHash:run.architectureSnapshotHash,functionalModelSnapshotHash:run.functionalModelSnapshotHash},
  columns:headers.map(name=>({name,editable:EDITABLE.has(name),definition:DEFINITIONS[name] || (EDITABLE.has(name)?'STPA assessment field.':'Immutable modeled input, operating context or source trace.')})),
  context:{organizationContext,operationalContext:run.operationalContext,operationalContexts:run.analysisOperationalContexts||run.operationalContexts,
   functionalArchitecture:run.generatedSheets['Functional Decomposition']||[],sourceEvidence:run.architectureRowsSnapshot||[],contextSources:run.contextSources,
   limitations:'The supplied architecture/source is evidence of modeled software behavior, not proof of vehicle control authority or verified safety.'},rows});
}
const STRATEGY='whole-dataset-v1';
const endpoint='/api/claude-code/stpa-review/job';
async function jobRequest(suffix,{body,signal,method=body?'POST':'GET'}={}){
 const response=await fetch(`${String(backendURL).replace(/\/$/,'')}${endpoint}${suffix}`,{method,headers:body?{'Content-Type':'application/json'}:undefined,credentials:'same-origin',signal,...(body?{body:JSON.stringify(body)}:{})});
 const value=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(new Error(value.error||'Whole-dataset review will retry automatically.'),{code:value.code||'CLI_UNAVAILABLE'});return value;
}
const delay=signal=>new Promise((resolve,reject)=>{const stop=()=>{clearTimeout(timer);reject(new DOMException('STPA review stopped.','AbortError'));};const timer=setTimeout(()=>{signal?.removeEventListener('abort',stop);resolve();},1500);signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();});
async function jobControl(id,action){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);try{return await jobRequest(`/${encodeURIComponent(id)}/${action}`,{body:{},signal:controller.signal});}finally{clearTimeout(timer);}}
export async function requestStpaCliReview(pkg,{signal,jobId,onJobStarted=async()=>{},onStatus=()=>{}}={}){
 let id,registered=false;
 try{
  const started=await jobRequest('',{body:{package:pkg,jobId},signal});id=started.jobId;await onJobStarted(id);registered=true;
  while(true){check(signal);const value=await jobRequest('/'+encodeURIComponent(id),{signal});onStatus(value);
   if(value.status==='complete')return value;
   if(value.status==='pending')throw Object.assign(new Error(value.error?.message||'The whole-dataset review will continue from saved corrections.'),{code:value.error?.code||'CLI_REVIEW_RETRY',jobId:id});
   await delay(signal);
  }
 }finally{if(id&&(signal?.aborted||!registered))await jobControl(id,'stop').catch(()=>{});}
}
const locks=new Set();
export async function reviewCompletedStpaRun(initial,{signal,setProgress=()=>{},onActivityUpdate=()=>{},onPartialRunUpdate=()=>{},organizationContext='',request=requestStpaCliReview,save=saveCodeArchitectureHazardRun,read=getCodeArchitectureHazardRunById,latest=getLatestCodeArchitectureHazardRun,resolve=resolveCodeArchitectureHazardRun,closeJob=id=>jobControl(id,'close')}={}){
 const scope=JSON.stringify([initial.projectId,initial.repoId]);
 if(locks.has(scope))throw Object.assign(new Error('This STPA review is already running.'),{code:'CLI_BUSY'});
 const execute=async()=>{
  locks.add(scope);let run;
  try{
   run=await resolve(initial,{signal});const pkg=buildStpaReviewPackage(run,{organizationContext}),inputDigest=sha256().update(JSON.stringify(pkg.rows)).digest('hex');
   const prior=run.postProcessingReview;let state=prior?.strategy===STRATEGY&&prior.datasetDigest===inputDigest?{...prior}:{version:VERSION,strategy:STRATEGY,jobId:null,datasetDigest:inputDigest};
   const report=safeHazardObserver(setProgress),activity=safeHazardObserver(onActivityUpdate),publish=safeHazardObserver(onPartialRunUpdate);
   const update=(message,detail={})=>{const patch={...stpaReviewProgress({},pkg.rows.length),...detail,message};report(patch);activity(patch);};
   const persist=async next=>{
    const latestRun=typeof latest==='function'?await latest({projectId:run.projectId,repoId:run.repoId},{metadataOnly:true,signal}):null;
    if(latestRun&&latestRun.id!==run.id)throw Object.assign(new Error('A newer STPA replaced this review.'),{code:'REVIEW_SUPERSEDED'});
    const saved=latestRun?.id===run.id?latestRun:await read(run.id,{signal});if(saved&&saved.updatedAt!==run.updatedAt)throw Object.assign(new Error('The STPA changed during review.'),{code:'REVIEW_STALE'});
    const revision=saved?.[HAZARD_EDIT_REVISION]||saved?.storageRevision;if(revision)next[HAZARD_EDIT_REVISION]=revision;next.updatedAt=new Date().toISOString();await save(next);run={...next,finalSavePending:false,finalSaveStatus:'saved',saveFailureMessage:''};publish(run);
   };
   try{
    check(signal);if(!isClaudeCodeEnabled())throw Object.assign(new Error('Claude Code review is pending until its CLI connection is enabled.'),{code:'CLI_DISABLED'});
    update(`Claude Code is reviewing the complete STPA dataset (${pkg.rows.length} assessments).`);
    const onJobStarted=async id=>{state={...state,jobId:id};await persist({...run,runState:'reviewing',postProcessingReview:state,reviewRetryAt:0,reviewMessage:`Claude Code whole-dataset review: ${pkg.rows.length} assessments.`});};
    const onStatus=value=>{const patch=stpaReviewProgress(value,pkg.rows.length);report(patch);activity(patch);};
    let result;
    for(let attempt=0;attempt<2;attempt++){
     try{result=await request(pkg,{signal,jobId:state.jobId,onJobStarted,onStatus});break;
     }catch(error){if(!['CLI_JOB_EXPIRED','CLI_JOB_STALE'].includes(error.code)||attempt)throw error;state={...state,jobId:null};}
    }
    check(signal);const corrected=validateWholeReview(pkg,result.rows);const headers=pkg.columns.map(c=>c.name),summary=[headers,...corrected.rows.map(row=>headers.map(name=>row.cells[name]))];
    const final={...run,runState:'complete',generatedSheets:{...run.generatedSheets,Summary:summary},summaryRows:summarySheetToHazardSummaryRows(summary),narrativeReview:null,narrativeReviewInput:null,reviewMessage:'STPA whole-dataset review complete. Final results saved.',reviewRetryAt:0,postProcessingReview:{version:VERSION,strategy:STRATEGY,qualityPolicy:STPA_REVIEW_QUALITY_VERSION,status:'complete',reviewedAssessments:corrected.rows.length,metrics:result.metrics,completedAt:new Date().toISOString()}};
    update('Saving reviewed STPA results.',{statusLabel:'Saving',progressLabel:''});
    await persist(final);if(result.jobId||state.jobId)await closeJob(result.jobId||state.jobId).catch(()=>{});const done={phase:'claude-code-review',step:100,total:100,indeterminate:false,statusLabel:'Complete',progressLabel:'',message:final.reviewMessage};report(done);activity(done);return run;
   }catch(error){
    if(error.code==='REVIEW_SUPERSEDED'){const fresh=await latest({projectId:run.projectId,repoId:run.repoId});if(fresh){publish(fresh);return fresh;}throw error;}
    if(error.code==='HAZARD_REVISION_CONFLICT'||error.code==='REVIEW_STALE'){const fresh=await read(run.id);if(fresh){publish(fresh);return fresh;}throw error;}
    if(signal?.aborted)throw Object.assign(error,{recoveryRun:run});
    const pending={...run,runState:'reviewing',postProcessingReview:state,reviewRetryAt:Date.now()+30000,reviewMessage:/^CLI_/.test(error.code||'')?error.message:'STPA review is pending. Saved work will retry automatically.'};
    try{await persist(pending);}catch(saveError){pending.finalSavePending=true;pending.saveFailureMessage=saveError.message;publish(pending);}
    update(pending.reviewMessage,{statusLabel:'Waiting',progressLabel:'Saved review work will retry automatically.'});return pending.finalSavePending?pending:run;
   }
  }finally{locks.delete(scope);}
 };
 if(typeof navigator!=='undefined'&&navigator.locks?.request)return navigator.locks.request('xhandle-stpa-review:'+scope,{signal},execute);
 return execute();
}
