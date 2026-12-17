import {assertHazardPromptFits,isHazardInputLimitError} from './hazardPromptPayload';
import {safeHazardObserver} from './hazardCompletionSupport';

const parse=value=>typeof value==='string'?JSON.parse(value.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')):value;
const recoverable=error=>error?.name==='TruncatedResponseError' || error instanceof SyntaxError ||
 error?.code==='HAZARD_INPUT_TOO_LARGE' || isHazardInputLimitError(error);

// Corrections are independently validated and saved before visiting another
// batch. Splitting is finite; a singleton gets one concise repair attempt.
// Storage, cancellation, credentials and programming failures never enter this
// response-repair loop. No truncated response is accepted as a complete result.
export async function adaptiveHazardCorrection({entries,makePrompt,request,validate,commit,maxTokens=24000,
 signal,checkSettings=()=>{},onProgress=()=>{},onDiagnostic=()=>{}}) {
 const progress=safeHazardObserver(onProgress),diagnostic=safeHazardObserver(onDiagnostic);
 const check=()=>{if(signal?.aborted)throw new DOMException('Hazard correction stopped.','AbortError');checkSettings();};
 const visit=async(batch,retry=0,feedback=[])=>{
  check();let values,failure;
  const prompt=makePrompt(batch)+(retry?'\nThe preceding correction could not be accepted. Return complete concise JSON for only the supplied IDs. Keep required causal links, evidence qualifications and all required fields; omit commentary and repetition. Return a JSON array even for one assessment.'+
   (feedback.length?' Fix these validation failures: '+JSON.stringify(feedback):''):'');
  try{
   assertHazardPromptFits(prompt,{stage:'Hazard consistency correction',maxTokens});
   diagnostic({stage:'consistency-correction',event:'started',rows:batch.length,maxTokens,retry,inputChars:prompt.length});
   values=parse(await request(prompt,{maxTokens,rows:batch.length,signal,beforeRequest:checkSettings,requireCompleteOutput:true,
    onResponseMetadata:metadata=>diagnostic({stage:'consistency-correction',event:'response',rows:batch.length,maxTokens,
     finishReason:metadata?.finishReason,outputTokens:metadata?.usage?.completion_tokens ?? metadata?.usage?.output_tokens}),
   }));check();
   const ids=new Set(batch.map(entry=>entry.source.id));
   if(!Array.isArray(values) || values.some(value=>!ids.has(value?.id)))throw new SyntaxError('Correction returned invalid assessment identities.');
  }catch(error){check();if(!recoverable(error))throw error;failure=error;}
  let pending=batch;
  const issues=new Map();
  if(!failure){
   const accepted=[];pending=[];
   for(const entry of batch){
    const matches=values.filter(value=>value.id===entry.source.id);
    const value=matches.length===1?validate(entry,matches[0],messages=>issues.set(entry,messages)):null;
    if(matches.length!==1)issues.set(entry,['Return exactly one record with the supplied id']);
    if(value)accepted.push({entry,value});else pending.push(entry);
   }
   if(accepted.length){check();await commit(accepted);check();diagnostic({stage:'consistency-correction',event:'saved',rows:accepted.length});}
   if(!pending.length)return;
   failure=new SyntaxError('Correction failed assessment validation.');
  }
  const reason=failure.name==='TruncatedResponseError'?'output-limit':failure.code==='HAZARD_INPUT_TOO_LARGE' || isHazardInputLimitError(failure)?'input-limit':'invalid-response';
  if(pending.length>1){
   diagnostic({stage:'consistency-correction',event:'split',rows:pending.length,reason});
   progress({message:`Retrying ${pending.length} consistency corrections in smaller batches (${reason}). Saved assessments retained.`});
   const middle=Math.ceil(pending.length/2);let unresolved;
   for(const part of [pending.slice(0,middle),pending.slice(middle)]){
    try{await visit(part);}catch(error){if(error.code!=='HAZARD_CORRECTION_INCOMPLETE')throw error;unresolved ||= error;}
   }
   if(unresolved)throw unresolved;
  }else if(!retry && reason!=='input-limit'){
   diagnostic({stage:'consistency-correction',event:'retry',rows:1,reason});
   progress({message:'Retrying one unfinished consistency correction with concise output. Saved assessments retained.'});
   await visit(pending,1,issues.get(pending[0]));
  }else{
   diagnostic({stage:'consistency-correction',event:'incomplete',rows:1,reason});
   const details=issues.get(pending[0])?.join('; ');
   const error=new Error(`One consistency correction could not finish (${reason}) after bounded recovery. ${details ? details+'. ' : ''}Saved assessments and successful corrections are retained; Continue resumes review of unfinished work.`);
   error.code='HAZARD_CORRECTION_INCOMPLETE';error.cause=failure;throw error;
  }
 };
 await visit(entries);
}
