import {streamValue,createValueAssembler} from '../code-architecture-transfer/archiveValueStream';
import {getCodeArchitectureHazardGuidePhrases} from './codeArchitectureHazardUtils';
export const DRAFT_MESSAGE_BYTES=128*1024;
export const DRAFT_INPUT_BYTES=8*1024*1024;
export const DRAFT_OUTPUT_BYTES=24*1024*1024;
export const DRAFT_MAX_ASSESSMENTS=5000;
export const DRAFT_SCOPE_MESSAGE='This blank CSV template exceeds the preparation limit. Select a smaller CSCI scope or fewer project scenarios. Existing analysis results can still be exported without preparing a blank template.';
export function draftInputBudget(input){
 const options=input?.options||{};
 const multiplier=Math.max(1,options.operationalContexts?.length||0)*getCodeArchitectureHazardGuidePhrases(options.method).length;
 return Math.min(DRAFT_INPUT_BYTES,Math.floor(DRAFT_OUTPUT_BYTES/(16*Math.max(1,multiplier))));
}
export function assertDraftScope(input){
 const options=input?.options||{};
 const count=(options.cbaRows?.length||0)*Math.max(1,options.operationalContexts?.length||0)*getCodeArchitectureHazardGuidePhrases(options.method).length;
 const contextCharacters=(options.operationalContexts||[]).reduce((sum,context)=>sum+['scenario','mode','conditions','assumptions'].reduce((n,key)=>n+String(context[key]||'').length,0),0);
 if(count>DRAFT_MAX_ASSESSMENTS || contextCharacters*2*Math.max(1,options.cbaRows?.length||0)*getCodeArchitectureHazardGuidePhrases(options.method).length*16>DRAFT_OUTPUT_BYTES)throw Error(DRAFT_SCOPE_MESSAGE);
}
// Acknowledgement-driven transport: only one bounded message is in flight.
// Tokenization also splits large strings; row-count batching alone cannot do so.
export async function* draftTransferPages(value,limit){
 let page=[],bytes=0,total=0;
 for await(const token of streamValue(value)){
  const size=JSON.stringify(token).length*2+2;
  total+=size;
  if(total>limit)throw Error(DRAFT_SCOPE_MESSAGE);
  if(bytes+size>DRAFT_MESSAGE_BYTES&&page.length){yield page;page=[];bytes=0;}
  page.push(token);bytes+=size;
 }
 if(page.length)yield page;
}
export function draftReceiver(limit){
 const assembler=createValueAssembler();let bytes=0;
 return {add(tokens){for(const token of tokens){bytes+=JSON.stringify(token).length*2+2;if(bytes>limit)throw Error(DRAFT_SCOPE_MESSAGE);assembler.add(token);}},finish:()=>assembler.finish()};
}
