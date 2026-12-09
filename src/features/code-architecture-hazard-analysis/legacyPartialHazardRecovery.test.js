import 'fake-indexeddb/auto';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openDB} from 'idb';
import {legacyPartialRecoveryReference,prepareLegacyPartialRecovery} from './legacyPartialHazardRecovery';
import {saveCodeArchitectureHazardRun,getCodeArchitectureHazardRunById,getLatestCodeArchitectureHazardRun} from './codeArchitectureHazardStore';
import {buildCodeArchitectureHazardInput,prepareCompactCodeArchitectureHazardInput} from './codeArchitectureHazardUtils';
import {compactHazardSources,sharedHazardCodeEvidence} from './fastHazardPipeline';
import {fastHazardSheets} from './fastHazardRunner';
import {compactReviewEntries} from './fastHazardSemanticReview';
import {FAST_HAZARD_VERSION} from './fastHazardSchema';
import {runCodeArchitectureHazardAnalysis} from './codeArchitectureHazardRunner';
import {openBoundedHazardStore} from './boundedHazardStore';
import {fetchLLMResponse} from '../../components/aiAnalysisSTPA';
import {answer} from './fastHazardTestFixtures';
import {recordUserPreprocessing} from '../project-hazard-analysis/hazardUserPreprocessing';
import {openHazardSchema,HAZARD_CHUNKS} from './hazardSchema';
import {hazardChunkKey} from './hazardRunChunks';
jest.mock('../../components/aiAnalysisSTPA',()=>({fetchLLMResponse:jest.fn()}));
let sequence=0;
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
beforeEach(()=>{
 localStorage.clear();fetchLLMResponse.mockReset();
 fetchLLMResponse.mockImplementation(async(prompt,_a,_b,_c,options)=>{
  if(options.workflow==='hazard-semantic-review')return JSON.parse(prompt.split('\nAssessments: ')[1]).map(entry=>({id:entry.source.id,issues:[]}));
  const rows=JSON.parse(prompt.split('\nRows: ')[1]);
  if(options.workflow==='hazard-applicability-screen')return rows.map(({id})=>({id,applicable:'Yes',rationale:'Synthetic applicability.'}));
  return rows.map(({id})=>answer('STPA',id));
 });
});
const contextFor=input=>({repository:input.repoId,organizationProfile:'No organization profile enabled.',operationalContext:input.operationalContext,analysisContext:input.analysisContext,contextSources:input.contextSources,sharedSourceCorpus:sharedHazardCodeEvidence(input.sourceTableRows)});
async function fixture({pending=false,owned=false,excluded=false,mutate=()=>{}}={}){
 const projectId=`synthetic-partial-${++sequence}`;
 const options={projectId,repoMeta:{repoId:'synthetic-repository'},cbaRows:[{from:'Controller',action:'Apply torque',to:'Actuator',traceId:'synthetic-trace',fromNodeId:'synthetic-controller',toNodeId:'synthetic-actuator',rowRef:1,hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual'}],operationalContexts:[{id:'synthetic-a',scenario:'Synthetic braking',mode:'Automatic',conditions:'Wet road'},{id:'synthetic-b',scenario:'Synthetic braking',mode:'Automatic',conditions:'Dry road'}]};
 const input=buildCodeArchitectureHazardInput(options),context=contextFor(input),ordinals=[0,4,12],ownership={};
 const rows=ordinals.map(ordinal=>input.tableRows[ordinal]);
 if(owned){rows[0].userPreprocessing={values:{'Software Safety Requirement':'The software shall preserve the synthetic analyst limit.'}};rows[0].userPreprocessingId='HA-1';}
 const sources=rows.map((row,index)=>compactHazardSources([row],ordinals[index])[0]);
 const assessments=sources.map(source=>({...answer('STPA',source.id),applicabilityRationale:'Synthetic applicability.',...(source.reviewedValues?{softwareRequirement:source.reviewedValues['Software Safety Requirement']}:{}) ,...(excluded && source.id==='HA-1'?{applicable:'No',classification:'Not applicable'}:{})}));
 const sheet=fastHazardSheets('STPA',{...input,tableRows:rows},assessments);
 if(owned)ownership['HA-1']=recordUserPreprocessing(null,sheet.Summary[0],sheet.Summary[1],['Software Safety Requirement']);
 const partial={id:`${projectId}-partial`,projectId,repoId:input.repoId,hazardMethod:'STPA-Textbook',pipelineVersion:FAST_HAZARD_VERSION,runState:'incomplete',totalAssessments:input.tableRows.length,validatedAssessments:ordinals.length,architectureSnapshotHash:input.architectureSnapshotHash,functionalModelSnapshotHash:input.functionalModelSnapshotHash,operationalContexts:input.configuredOperationalContexts,selectedOperationalContextId:'all',generatedSheets:sheet,narrativeReviewContext:context,narrativeReviewInput:compactReviewEntries(sources.map((source,index)=>({source,assessment:assessments[index]}))),userPreprocessing:ownership};
 mutate(partial);
 const original=pending?{...partial,id:`${projectId}-published`,runState:'complete',pendingAttempt:partial}:partial;
 await saveCodeArchitectureHazardRun(original);
 const saved=await getCodeArchitectureHazardRunById(original.id),compact=await prepareCompactCodeArchitectureHazardInput(options);
 return {options,original:saved,partial,ordinals,input:compact,context,sourceAt:async ordinal=>{const row=compact.assessmentPlan.read(ordinal,1)[0];return {row,source:compactHazardSources([row],ordinal)[0]};}};
}
const generatedIds=()=>fetchLLMResponse.mock.calls.filter(call=>call[4]?.workflow==='hazard-row-generation').flatMap(([prompt])=>JSON.parse(prompt.split('\nRows: ')[1]).map(row=>row.id));

test('sparse saved assessments are recovered from paged pending artifacts without changing the published source',async()=>{
 const f=await fixture({pending:true}),before=JSON.stringify(f.original);
 const paged=await getCodeArchitectureHazardRunById(f.original.id,{paged:true});
 const reference=await legacyPartialRecoveryReference(paged);
 expect(reference.partial).toBe(true);
 const recovery=await prepareLegacyPartialRecovery({...f,reference});
 try {expect([...(await recovery.readBatch(0,14)).keys()]).toEqual(['HA-1','HA-5','HA-13']);}finally{await recovery.close();}
 expect(JSON.stringify(await getCodeArchitectureHazardRunById(f.original.id))).toBe(before);
 const scratch=await openDB('xhandle-hazard-legacy-recovery-v1');try{expect(await scratch.count('entries')).toBe(0);}finally{scratch.close();}
});

test.each(['validation','page'])('automatic continuation survives %s interruption and does not regenerate sparse saved rows',async stage=>{
 const f=await fixture({pending:true}),before=JSON.stringify(f.original),controller=new AbortController();
 let failure;
 try{await runCodeArchitectureHazardAnalysis({...f.options,previousRun:await getCodeArchitectureHazardRunById(f.original.id,{paged:true}),boundedPipeline:{batchSize:3},signal:controller.signal,setProgress:patch=>{if(patch.message?.startsWith(stage==='validation'?'Verified ':'Saved '))controller.abort();}});}catch(error){failure=error;}
 expect(failure.name).toBe('AbortError');
 const latest=await getLatestCodeArchitectureHazardRun({projectId:f.options.projectId});
 const resumed=await runCodeArchitectureHazardAnalysis({...f.options,previousRun:latest,boundedPipeline:{batchSize:3}});
 expect(resumed.runState).toBe('complete');
 for(const ordinal of f.ordinals)expect(generatedIds()).not.toContain(`HA-${ordinal+1}`);
 expect(JSON.stringify(await getCodeArchitectureHazardRunById(f.original.id))).toBe(before);
});

test('analyst-owned values survive partial-result recovery',async()=>{
 const f=await fixture({owned:true});
 const result=await runCodeArchitectureHazardAnalysis({...f.options,previousRun:f.original});
 const store=await openBoundedHazardStore();
 try{expect((await store.readPage(result.id,0,1))[0].cells['Software Safety Requirement']).toBe('The software shall preserve the synthetic analyst limit.');}finally{store.close();}
 expect(generatedIds()).not.toContain('HA-1');
});

test.each(['source','context','identity','duplicate','missing','invalid','revision'])('rejects %s mismatches before provider requests and leaves original rows saved',async kind=>{
 const f=await fixture({mutate:partial=>{
  if(kind==='identity')partial.generatedSheets.Summary[1][partial.generatedSheets.Summary[0].indexOf('Control Action')]='Different action';
  if(kind==='duplicate'){partial.narrativeReviewInput.assessments[1]=partial.narrativeReviewInput.assessments[0];partial.generatedSheets.Summary[2]=partial.generatedSheets.Summary[1];}
  if(kind==='missing')delete partial.narrativeReviewInput;
  if(kind==='invalid')partial.generatedSheets.Summary[1][partial.generatedSheets.Summary[0].indexOf('Software Safety Requirement')]='';
 }});
 const before=JSON.stringify(f.original),reference=await legacyPartialRecoveryReference(f.original);
 if(kind==='source')f.input.architectureSnapshotHash='different';
 if(kind==='context')f.context={...f.context,organizationProfile:'Different context'};
 if(kind==='revision')await saveCodeArchitectureHazardRun({...f.original,failureMessage:'Synthetic concurrent save'});
 await expect(prepareLegacyPartialRecovery({...f,reference})).rejects.toHaveProperty('code','HAZARD_PARTIAL_RECOVERY_REQUIRED');
 expect(fetchLLMResponse).not.toHaveBeenCalled();
 if(kind!=='revision')expect(JSON.stringify(await getCodeArchitectureHazardRunById(f.original.id))).toBe(before);
});

test('corrupt storage pages stop recovery without deleting the source',async()=>{
 const f=await fixture(),reference=await legacyPartialRecoveryReference(f.original),db=await openHazardSchema();
 try{const root=await db.get('hazardAnalysisRuns',f.original.id);expect(root.payload).toBeTruthy();const key=hazardChunkKey(root.payload.generation,0),page=await db.get(HAZARD_CHUNKS,key);await db.put(HAZARD_CHUNKS,{...page,digest:'damaged'});
 await expect(prepareLegacyPartialRecovery({...f,reference})).rejects.toThrow(/integrity/);
 expect(await db.get('hazardAnalysisRuns',f.original.id)).toEqual(root);
 }finally{db.close();}
});

test('cancellation during validation leaves recovery restartable and clears transient staging',async()=>{
 const f=await fixture(),reference=await legacyPartialRecoveryReference(f.original),controller=new AbortController();
 await expect(prepareLegacyPartialRecovery({...f,reference,signal:controller.signal,onProgress:()=>controller.abort()})).rejects.toHaveProperty('name','AbortError');
 const recovery=await prepareLegacyPartialRecovery({...f,reference});try{expect(recovery.count).toBe(3);}finally{await recovery.close();}
});

test('explicit regeneration ignores partial artifact recovery across an interrupted continuation',async()=>{
 const f=await fixture(),controller=new AbortController();
 await expect(runCodeArchitectureHazardAnalysis({...f.options,previousRun:f.original,regenerate:true,boundedPipeline:{batchSize:3},signal:controller.signal,setProgress:patch=>{if(patch.message?.startsWith('Saved '))controller.abort();}})).rejects.toHaveProperty('name','AbortError');
 const latest=await getLatestCodeArchitectureHazardRun({projectId:f.options.projectId});
 await runCodeArchitectureHazardAnalysis({...f.options,previousRun:latest});
 expect(generatedIds()).toEqual(expect.arrayContaining(['HA-1','HA-5','HA-13']));
});


test('Continue rejects an incompatible saved artifact before making provider requests',async()=>{
 const f=await fixture({mutate:partial=>{delete partial.narrativeReviewInput;}});
 await expect(runCodeArchitectureHazardAnalysis({...f.options,previousRun:await getCodeArchitectureHazardRunById(f.original.id,{paged:true})})).rejects.toHaveProperty('code','HAZARD_PARTIAL_RECOVERY_REQUIRED');
 expect(fetchLLMResponse).not.toHaveBeenCalled();
 expect((await getCodeArchitectureHazardRunById(f.original.id)).validatedAssessments).toBe(3);
});

test('a pre-migration ordinal attempt rediscovers the original legacy artifact',async()=>{
 const f=await fixture(),controller=new AbortController();let failure;
 try{await runCodeArchitectureHazardAnalysis({...f.options,previousRun:f.original,boundedPipeline:{batchSize:3},signal:controller.signal,setProgress:patch=>{if(patch.message?.startsWith('Saved '))controller.abort();}});}catch(error){failure=error;}
 expect(failure.name).toBe('AbortError');
 const db=await openDB('xhandle-hazard-ordinal-results');
 try{const run=await db.get('runs',failure.boundedRecovery.id);delete run.metadata.legacyPartialRecovery;await db.put('runs',run);}finally{db.close();}
 fetchLLMResponse.mockClear();
 const previousRun=await getLatestCodeArchitectureHazardRun({projectId:f.options.projectId});
 const result=await runCodeArchitectureHazardAnalysis({...f.options,previousRun});
 expect(result.runState).toBe('complete');expect(generatedIds()).not.toContain('HA-5');expect(generatedIds()).not.toContain('HA-13');
});


test('saved guide-phrase exclusions remain excluded and are not generated again',async()=>{
 const f=await fixture({excluded:true});
 const result=await runCodeArchitectureHazardAnalysis({...f.options,previousRun:f.original});
 const store=await openBoundedHazardStore();
 try{expect((await store.readPage(result.id,0,1))[0].assessment.applicable).toBe('No');}finally{store.close();}
 expect(generatedIds()).not.toContain('HA-1');
});

test('legacy unchunked records use the same verified recovery path',async()=>{
 const f=await fixture(),db=await openHazardSchema();
 try{await db.put('hazardAnalysisRuns',f.original);}finally{db.close();}
 const reference=await legacyPartialRecoveryReference(f.original),recovery=await prepareLegacyPartialRecovery({...f,reference});
 try{expect(recovery.count).toBe(3);}finally{await recovery.close();}
});

test('oversized recovery entries stop at the byte limit before generation',async()=>{
 const f=await fixture({mutate:partial=>{partial.narrativeReviewInput.evidence[0]={synthetic:'x'.repeat(4300000)};}});
 const reference=await legacyPartialRecoveryReference(f.original);
 await expect(prepareLegacyPartialRecovery({...f,reference})).rejects.toThrow(/bounded recovery limit/);
 expect(fetchLLMResponse).not.toHaveBeenCalled();
},30000);
