import {reviewBoundedHazardsWithCli} from './boundedHazardCliReview';
import 'fake-indexeddb/auto';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {fetchLLMResponse} from '../../components/aiAnalysisSTPA';
import {runFastCodeArchitectureHazardAnalysis,fastHazardSheets} from './fastHazardRunner';
import {buildCodeArchitectureHazardInput} from './codeArchitectureHazardUtils';
import {compactHazardSources,generateFastHazards,sharedHazardCodeEvidence} from './fastHazardPipeline';
import {openBoundedHazardStore} from './boundedHazardStore';
import {restoreFunctionalCsvSnapshot} from '../code-architecture-context/functionalModel';
import {answer} from './fastHazardTestFixtures';
jest.mock('./boundedHazardCliReview',()=>({reviewBoundedHazardsWithCli:jest.fn()}));
jest.mock('../../components/aiAnalysisSTPA',()=>({fetchLLMResponse:jest.fn()}));
const evidence={files:[{filePath:'synthetic.js',content:'function brake(torque) { return torque; }\n'.repeat(200)}]};
const source=i=>({traceId:`synthetic-trace-${i}`,edgeId:`synthetic-edge-${i}`,fromNodeId:`synthetic-from-${i}`,toNodeId:`synthetic-to-${i}`,from:'Controller',action:'Apply torque',to:'Brake',rowRef:i+1,hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual',codeEvidence:evidence});
const contexts=[{id:'urban',scenario:'Urban braking',mode:'Driving',conditions:'Wet road',assumptions:'Synthetic context'},{id:'rural',scenario:'Rural braking',mode:'Driving',conditions:'Dry road',assumptions:'Synthetic context'}];
let sequence=0;
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
beforeEach(()=>{
 localStorage.clear();fetchLLMResponse.mockReset();reviewBoundedHazardsWithCli.mockReset();reviewBoundedHazardsWithCli.mockImplementation(async({store,id})=>{const run=await store.manifest(id);return store.updateMetadata(id,{cliReview:{status:'complete'}},{expectedRevision:run.revision||0});});
 fetchLLMResponse.mockImplementation(async(prompt,_a,_b,_c,options)=>{
  if(options.workflow==='hazard-semantic-review')return JSON.parse(prompt.split('\nAssessments: ')[1]).map(entry=>({id:entry.source.id,issues:[]}));
  const rows=JSON.parse(prompt.split('\nRows: ')[1]);
  if(options.workflow==='hazard-applicability-screen')return rows.map(({id})=>({id,applicable:Number(id.slice(3))%3?'Yes':'No',rationale:'Synthetic action applicability decision.'}));
  return rows.map(({id})=>answer('STPA',id));
 });
});
test('forced production batching generates, validates, commits, reloads and exports exact legacy cells',async()=>{
 const options={projectId:`synthetic-batch-${++sequence}`,cbaRows:restoreFunctionalCsvSnapshot([source(0),source(1)].map(row=>({...row,functionalCsvSnapshot:{version:1,kind:'interaction',sourceTraceIds:[row.traceId]}}))),operationalContexts:contexts};
 const input=buildCodeArchitectureHazardInput(options),samples=[];
 const result=await runFastCodeArchitectureHazardAnalysis({...options,boundedPipeline:{rawManifest:true,batchSize:5,onResidentState:value=>samples.push(value)}});
 expect(result.metadata.analysisAbstraction).toBe('functional');expect(result.state).toBe('complete');expect(result.total).toBe(28);
 const store=await openBoundedHazardStore();
 try{
  const saved=await store.readPage(result.id);
  expect(saved.map(row=>row.id)).toEqual(Array.from({length:28},(_,i)=>`HA-${i+1}`));
  expect(new Set(saved.map(row=>row.assessment.applicable))).toEqual(new Set(['Yes','No']));
  expect(await store.source(result.id,0)).toEqual(input.sourceTableRows[0]);
  const context={repository:input.repoId,organizationProfile:'No organization profile enabled.',operationalContext:input.operationalContext,analysisContext:input.analysisContext,contextSources:input.contextSources,sharedSourceCorpus:sharedHazardCodeEvidence(input.tableRows)};
  const expected=fastHazardSheets('STPA',input,await generateFastHazards({method:'STPA',completionPolicy:'practical',sources:compactHazardSources(input.tableRows),context})).Summary;
  expect(saved.map(row=>expected[0].map(header=>row.cells[header]))).toEqual(expected.slice(1));
  let exported=0;await store.exportNDJSON(result.id,async text=>{exported+=text.trim().split('\n').length;});expect(exported).toBe(28);
  fetchLLMResponse.mockClear();expect((await runFastCodeArchitectureHazardAnalysis({...options,boundedPipeline:{rawManifest:true,batchSize:5}})).id).toBe(result.id);expect(fetchLLMResponse).not.toHaveBeenCalled();
  expect(Math.max(...samples.map(s=>s.retainedAssessments||0))).toBeLessThanOrEqual(5);
 }finally{store.close();}
},30000);
test('cancellation resumes from committed ordinals without regenerating saved assessments',async()=>{
 const options={projectId:`synthetic-batch-${++sequence}`,cbaRows:[source(0),source(1)],operationalContexts:contexts};
 const controller=new AbortController();let interrupted;
 try{await runFastCodeArchitectureHazardAnalysis({...options,signal:controller.signal,boundedPipeline:{rawManifest:true,batchSize:7},setProgress:patch=>{if(patch.message?.startsWith('Saved '))controller.abort();}});}catch(error){interrupted=error;}
 expect(interrupted.name).toBe('AbortError');
 const store=await openBoundedHazardStore();
 try{expect((await store.manifest(interrupted.boundedRecovery.id)).committed).toBe(7);}finally{store.close();}
 fetchLLMResponse.mockClear();
 const resumed=await runFastCodeArchitectureHazardAnalysis({...options,boundedPipeline:{rawManifest:true,batchSize:7}});
 expect(resumed.id).toBe(interrupted.boundedRecovery.id);expect(resumed.committed).toBe(28);
 for(const [prompt] of fetchLLMResponse.mock.calls.filter(call=>call[4]?.workflow!=='hazard-semantic-review'))for(const row of JSON.parse(prompt.split('\nRows: ')[1]))expect(Number(row.id.slice(3))).toBeGreaterThan(7);
},30000);


test('enabling CLI review reuses completed assessments through cancellation and resume',async()=>{
 const options={projectId:`synthetic-batch-${++sequence}`,cbaRows:[source(0),source(1)],operationalContexts:contexts};
 const previous=await runFastCodeArchitectureHazardAnalysis({...options,boundedPipeline:{rawManifest:true,batchSize:7}});
 const controller=new AbortController();let interrupted;fetchLLMResponse.mockClear();
 try{await runFastCodeArchitectureHazardAnalysis({...options,signal:controller.signal,boundedPipeline:{rawManifest:true,batchSize:7,cliReview:true},setProgress:patch=>{if(patch.message?.startsWith('Reusing '))controller.abort();}});}catch(error){interrupted=error;}
 expect(interrupted.name).toBe('AbortError');
 const store=await openBoundedHazardStore();
 try{
  expect((await store.authoritative(previous.scope)).id).toBe(previous.id);
  expect((await store.manifest(interrupted.boundedRecovery.id)).committed).toBe(7);
  const result=await runFastCodeArchitectureHazardAnalysis({...options,boundedPipeline:{rawManifest:true,batchSize:7,cliReview:true}});
  expect(result.id).toBe(interrupted.boundedRecovery.id);expect(result.metadata.reviewSourceRunId).toBe(previous.id);expect(result.metadata.cliReview.status).toBe('complete');expect(result.committed).toBe(28);
  expect(reviewBoundedHazardsWithCli).toHaveBeenCalledTimes(1);
  expect(fetchLLMResponse.mock.calls.filter(call=>call[4]?.workflow!=='hazard-semantic-review')).toHaveLength(0);
  expect((await store.authoritative(previous.scope)).id).toBe(result.id);
 }finally{store.close();}
},30000);
