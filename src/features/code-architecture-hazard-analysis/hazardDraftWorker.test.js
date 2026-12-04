/* global globalThis */
import {draftTransferPages,draftReceiver,DRAFT_INPUT_BYTES,DRAFT_OUTPUT_BYTES} from './hazardDraftTransfer';
import {buildCodeArchitectureHazardCsvDraft} from './codeArchitectureHazardCsv';

test('draft worker executes the real builder and returns its result',async()=>{
 const previous=globalThis.postMessage;
 globalThis.postMessage=jest.fn();
 try{
  require('./hazardDraftWorker');
  const options={cbaRows:[],method:'STPA',projectId:'worker-test',repoMeta:{}};
  const response=await prepare({options,headers:['Function','Guide Phrase']});
  expect(globalThis.postMessage.mock.calls.some(([message])=>message.type==='progress'&&message.progress===0)).toBe(true);
  expect(response.error).toBeUndefined();
  expect(response.run.generatedSheets.Summary).toEqual(buildCodeArchitectureHazardCsvDraft(options,['Function','Guide Phrase']).generatedSheets.Summary);
 }finally{globalThis.postMessage=previous;delete globalThis.onmessage;}
});

test('project Functional drafts retain abstraction and scope after structured cloning',async()=>{
 const {prepareProjectHazardSources}=require('./projectHazardScope');
 const {restoreFunctionalCsvSnapshot}=require('../code-architecture-context/functionalModel');
 const rows=restoreFunctionalCsvSnapshot([{from:'Estimate',action:'Publish estimate',to:'Plan',traceId:'trace',functionalCsvSnapshot:{version:1,kind:'interaction'}}]);
 const model=await prepareProjectHazardSources([{id:'source',label:'Source',repoMeta:{repoId:'example/source'},rows}]);
 const previous=globalThis.postMessage;globalThis.postMessage=jest.fn();
 try {
  jest.resetModules();require('./hazardDraftWorker');
  const analysisScope={version:1,mode:'entire',sources:[{id:'source'}]};
  const options=JSON.parse(JSON.stringify({cbaRows:model.rows,projectFunctionalRows:true,method:'STPA',projectId:'project',repoMeta:{repoId:'project-hazard:all',analysisScope}}));
  const response=await prepare({options,headers:[]});
  expect(response.error).toBeUndefined();expect(response.run.analysisAbstraction).toBe('functional');expect(response.run.analysisScope).toEqual(analysisScope);
 } finally {globalThis.postMessage=previous;delete globalThis.onmessage;}
});

async function prepare(input){
 await globalThis.onmessage({data:{type:'input-start'}});
 for await(const tokens of draftTransferPages(input,DRAFT_INPUT_BYTES))await globalThis.onmessage({data:{type:'input-page',tokens}});
 await globalThis.onmessage({data:{type:'input-end'}});
 const receiver=draftReceiver(DRAFT_OUTPUT_BYTES);
 while(true){
  const message=globalThis.postMessage.mock.calls.at(-1)[0];
  if(message.error)return message;
  if(message.type==='output-end')return {run:receiver.finish()};
  receiver.add(message.tokens);
  await globalThis.onmessage({data:{type:'output-ready'}});
 }
}
