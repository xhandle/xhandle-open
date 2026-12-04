/* global globalThis */
import {adoptProjectFunctionalRows} from '../code-architecture-context/functionalModel';
import {buildCodeArchitectureHazardCsvDraft} from './codeArchitectureHazardCsv';
import {assertDraftScope,draftTransferPages,draftReceiver,DRAFT_INPUT_BYTES,DRAFT_OUTPUT_BYTES} from './hazardDraftTransfer';
// Local preparation only. No provider calls and no saved-analysis writes.
let receiver,output;
async function sendNext(){const page=await output.next();globalThis.postMessage(page.done?{type:'output-end'}:{type:'output-page',tokens:page.value});}
globalThis.onmessage=async({data})=>{
 try{
  if(data.type==='input-start'){receiver=draftReceiver(DRAFT_INPUT_BYTES);globalThis.postMessage({type:'input-ready'});return;}
  if(data.type==='input-page'){receiver.add(data.tokens);globalThis.postMessage({type:'input-ready'});return;}
  if(data.type==='output-ready'){await sendNext();return;}
  if(data.type!=='input-end')throw Error('Invalid draft preparation message.');
  const input=receiver.finish();receiver=null;assertDraftScope(input);
  if(input.options?.projectFunctionalRows)adoptProjectFunctionalRows(input.options.cbaRows);
  let last=-1;
  const run=buildCodeArchitectureHazardCsvDraft(input.options,input.headers,progress=>{if(progress!==last){last=progress;globalThis.postMessage({type:'progress',progress});}});
  output=draftTransferPages(run,DRAFT_OUTPUT_BYTES);await sendNext();
 }catch(error){receiver=null;output=null;globalThis.postMessage({error:error.message||String(error)});}
};
