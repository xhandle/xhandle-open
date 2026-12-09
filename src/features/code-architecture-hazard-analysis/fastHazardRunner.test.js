import {fetchLLMResponse} from '../../components/aiAnalysisSTPA';
import {runLiteAIAnalysis} from '../../components/aiAnalysisLite';
import {saveCodeArchitectureHazardRun} from './codeArchitectureHazardStore';
import {runCodeArchitectureHazardAnalysis} from './codeArchitectureHazardRunner';
import {runFastCodeArchitectureHazardAnalysis} from './fastHazardRunner';
import {normalizeCodeArchitectureHazardRun} from './codeArchitectureHazardUtils';
import {importHazardSoftwareRequirements} from '../code-architecture-assurance/artifactAI';
import {FAST_HAZARD_COLUMNS,FAST_HAZARD_VERSION} from './fastHazardSchema';
import {answer} from './fastHazardTestFixtures';
import {toCsvText,parseCsv} from '../../lib/csv';
import {planHazardAnalysisCsvImport} from '../project-hazard-analysis/hazardAnalysisCsv';
import {recordUserPreprocessing} from '../project-hazard-analysis/hazardUserPreprocessing';
import {restoreFunctionalCsvSnapshot} from '../code-architecture-context/functionalModel';
// These tests isolate detailed assessment/recovery; the real prepass is covered in fastHazardApplicability.test.js.
jest.mock('./fastHazardApplicability',()=>({screenFastApplicability:async({sources})=>new Map(sources.map(s=>[s.id,{applicable:s.reviewedApplicability || 'Yes',rationale:s.reviewedRationale || 'Meaningful action deviation.'}]))}));
jest.mock('./fastHazardSemanticReview',()=>({...jest.requireActual('./fastHazardSemanticReview'),createReviewBatchPolicy:()=>({rows:24,chars:60000,successes:0,epoch:0}),reviewFastHazards:async ({entries})=>Object.fromEntries(entries.map(({source})=>[source.id,[]]))}));
jest.mock('../../components/aiAnalysisSTPA',()=>({fetchLLMResponse:jest.fn()}));
jest.mock('./codeHazardGenerationCheckpoint',()=>({createCodeHazardCheckpoint:jest.fn()}));
jest.mock('./codeArchitectureHazardStore',()=>({saveCodeArchitectureHazardRun:jest.fn()}));
jest.mock('../../components/aiAnalysisLite',()=>({runLiteAIAnalysis:jest.fn()}));

const base={projectId:'project-A',repoMeta:{repoId:'repo-A'},cbaRows:[{from:'Planner',action:'Apply torque',to:'Actuator',traceId:'functional-1',rowRef:1,hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual'}],organizationContext:'Org requires fault injection for torque limits.',operationalContexts:[{id:'drive',scenario:'Urban driving',mode:'Automatic',conditions:'Wet road'}]};
beforeEach(()=>{jest.clearAllMocks();saveCodeArchitectureHazardRun.mockResolvedValue(undefined);});
test('publishes compact STPA responses with absent optional premise metadata through the merged sheet',async()=>{
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>{
  const row=answer('STPA',id);
  for(const key of ['executionDependency','executionEvidenceQuote','operatorDependency','operatorContextQuote','causalBasis','causalEvidence','evidenceQuote'])delete row[key];
  return row;
 })));
 const run=await runCodeArchitectureHazardAnalysis(base);
 expect(run.runState).toBe('complete');
 expect(run.generatedSheets.Summary).toHaveLength(8);
 const sheet=run.generatedSheets.Summary;
 expect(sheet[1][sheet[0].indexOf('Execution Dependency')]).toBe('');
 expect(sheet[1][sheet[0].indexOf('Operator Dependency')]).toBe('');
 expect(importHazardSoftwareRequirements({hazardAnalysis:run}).length).toBeGreaterThan(0);
});
test.each([
 ['provider','xhandle.aiProvider.active','anthropic'],
 ['model','xhandle.aiProviderModel.openai','gpt-4.1'],
 ['effort','xhandle.aiProviderEffort.openai','low'],
])('changing %s cannot accept responses or publish under the original checkpoint settings',async(_kind,key,value)=>{
 const before=localStorage.getItem(key);
 try{
  fetchLLMResponse.mockImplementation(async prompt=>{
   localStorage.setItem(key,value);
   return JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id)));
  });
  const failure=await runCodeArchitectureHazardAnalysis(base).catch(error=>error);
  expect(failure).toMatchObject({code:'HAZARD_SETTINGS_CHANGED',recoveryRun:{runState:'incomplete',validatedAssessments:0}});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(saveCodeArchitectureHazardRun.mock.calls.every(([run])=>run.runState==='incomplete')).toBe(true);
 }finally{if(before===null)localStorage.removeItem(key);else localStorage.setItem(key,before);}
});
test.each(['STPA-Textbook','HARA'])('%s rejects an unavailable context before saving or calling the provider',async method=>{
 const previous={id:'previous',projectId:base.projectId,repoId:base.repoMeta.repoId,hazardMethod:method,runState:'complete'};
 const snapshot=JSON.stringify(previous);
 await expect(runCodeArchitectureHazardAnalysis({...base,method,previousRun:previous,selectedOperationalContextId:'deleted-context'})).rejects.toThrow('selected operational context is no longer available');
 expect(fetchLLMResponse).not.toHaveBeenCalled();expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
 expect(JSON.stringify(previous)).toBe(snapshot);
});
test.each(['STPA-Textbook','HARA'])('%s preserves edits in other contexts through a scoped run and reload',async method=>{
 const storage=jest.requireActual('./codeArchitectureHazardStore');
 saveCodeArchitectureHazardRun.mockImplementation(storage.saveCodeArchitectureHazardRun);
 const short=method==='HARA'?'HARA':'STPA';
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer(short,id))));
 const operationalContexts=[...base.operationalContexts,{id:'park',scenario:'Parked',mode:'Standby'}];
 const first=await runCodeArchitectureHazardAnalysis({...base,method,operationalContexts});
 const [headers,...rows]=first.generatedSheets.Summary;
 const row=rows.find(row=>row[headers.indexOf('Operational Context ID')]==='park'),prior=[...row];
 const id=row[headers.indexOf('Raw Analysis Row ID')];
 row[headers.indexOf('Guide Phrase Applicable')]='No';
 row[headers.indexOf('Guide Phrase Applicability Rationale')]='Accepted parked-context exclusion.';
 first.userPreprocessing={[id]:recordUserPreprocessing(null,headers,row,['Guide Phrase Applicable','Guide Phrase Applicability Rationale'],prior)};
 const selected=await runCodeArchitectureHazardAnalysis({...base,method,operationalContexts,selectedOperationalContextId:'drive',previousRun:first});
 expect(selected.generatedSheets.Summary.slice(1).every(row=>row[headers.indexOf('Operational Context ID')]==='drive')).toBe(true);
 expect(selected.generatedSheets.Summary.slice(1).some(row=>row[headers.indexOf('Raw Analysis Row ID')]===id)).toBe(false);
 expect(new Set(selected.generatedSheets.Summary.slice(1).map(row=>row[headers.indexOf('Raw Analysis Row ID')])).size).toBe(7);
 expect(selected.userPreprocessing[id]).toEqual(first.userPreprocessing[id]);
 const reloaded=normalizeCodeArchitectureHazardRun(await storage.getCodeArchitectureHazardRunById(selected.id));
 const all=await runCodeArchitectureHazardAnalysis({...base,method,operationalContexts,previousRun:reloaded});
 const retained=all.generatedSheets.Summary.slice(1).find(row=>row[headers.indexOf('Raw Analysis Row ID')]===id);
 expect(retained[headers.indexOf('Guide Phrase Applicable')]).toBe('No');
 expect(retained[headers.indexOf('Guide Phrase Applicability Rationale')]).toBe('Accepted parked-context exclusion.');
});
test('HARA retains new fields and assigns the highest safety-goal ASIL across result batches and storage reload',async()=>{
 const actual=jest.requireActual('./codeArchitectureHazardStore');
 saveCodeArchitectureHazardRun.mockImplementation(actual.saveCodeArchitectureHazardRun);
 fetchLLMResponse.mockImplementation(async prompt=>{
  return JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>({...answer('HARA',id),
   severity:id==='HA-112'?'S3':'S1',safeState:'Controlled standstill',ftti:'100 ms',
   fttiRationale:'Supplied hazard timing analysis establishes 100 ms to prevent crossing entry.',
   itemDefinition:'Automated braking controller and actuator; no driver.',gaps:''})));
 });
 const cbaRows=Array.from({length:16},(_,index)=>({...base.cbaRows[0],from:`Planner ${index+1}`,traceId:`functional-${index+1}`,rowRef:index+1}));
 const run=await runCodeArchitectureHazardAnalysis({...base,cbaRows,method:'HARA'});
 for(const [prompt] of fetchLLMResponse.mock.calls){
  expect(prompt).toContain('fttiRationale');
  expect(prompt).toContain('Never multiply it by malfunction');
 }
 const stored=await actual.getCodeArchitectureHazardRunById(run.id);
 const [headers,...rows]=stored.generatedSheets.Summary;
 expect(rows).toHaveLength(112);
 expect(rows.every(row=>row[headers.indexOf('Safe State')]==='Controlled standstill')).toBe(true);
 expect(rows.some(row=>/Assumption-based bounding/.test(row[headers.indexOf('Assessment Basis')]))).toBe(false);
 expect(rows.at(-1)[headers.indexOf('ASIL')]).toBe('ASIL D');
 expect(rows[0][headers.indexOf('ASIL')]).toBe('ASIL B');
 expect(rows.every(row=>row[headers.indexOf('Safety Goal ASIL')]==='ASIL D')).toBe(true);
 expect(stored.generatedSheets['Safety Goals']).toHaveLength(2);
 expect(stored.generatedSheets['Safety Goals'][1][3].split('; ')).toHaveLength(112);
 for(const header of ['Exposure Rationale','Controllability Rationale','Safe State','Fault Tolerant Time Interval','FTTI Rationale','Assessment Status']) {
  expect(rows.every(row=>row[headers.indexOf(header)])).toBe(true);
 }
 expect(parseCsv(toCsvText(stored.generatedSheets.Summary))).toEqual(stored.generatedSheets.Summary.map(row=>row.map(String)));
 expect(stored.summaryRows).toHaveLength(112);
 localStorage.removeItem('xhandle:code-architecture-hazard-analysis:v1');
});
test.each(['STPA-Textbook','HARA','FHA'])('%s default dispatch uses new pipeline and supplies traceable software requirements',async method=>{
 const short=method==='STPA-Textbook'?'STPA':method;
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer(short,id))));
 const progress=jest.fn();const run=await runCodeArchitectureHazardAnalysis({...base,method,setProgress:progress});
 expect(runLiteAIAnalysis).not.toHaveBeenCalled();expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
 expect(run.pipelineVersion).toBe(FAST_HAZARD_VERSION);expect(run.runState).toBe('complete');
 expect(run.generatedSheets.Summary).toHaveLength(8);
 expect(run.generatedSheets.Summary[0].slice(0,FAST_HAZARD_COLUMNS[short].length)).toEqual(FAST_HAZARD_COLUMNS[short]);
 const reloaded=normalizeCodeArchitectureHazardRun(JSON.parse(JSON.stringify(run)));
 expect(reloaded.pipelineVersion).toBe(FAST_HAZARD_VERSION);
 expect(importHazardSoftwareRequirements({hazardAnalysis:reloaded})).toEqual(expect.arrayContaining([expect.objectContaining({source:'hazard-derived',sourceTraceId:'functional-1',hazardAnalysisRunId:run.id})]));
 if(short==='STPA')expect(importHazardSoftwareRequirements({hazardAnalysis:reloaded})[0].mitigationStrategy).toBe(answer('STPA','HA-1').safetyConstraint);
 expect(saveCodeArchitectureHazardRun).toHaveBeenCalledWith(run,expect.objectContaining({onSaveState:expect.any(Function)}));
 expect(progress.mock.calls.at(-1)[0]).toMatchObject({step:100,total:100});
 expect(run.organizationProfileProvenance.effectiveEnabled).toBe(true);
 expect(parseCsv(toCsvText(run.generatedSheets.Summary))).toEqual(run.generatedSheets.Summary.map(row=>row.map(String)));
 expect(planHazardAnalysisCsvImport(run.generatedSheets.Summary,toCsvText(run.generatedSheets.Summary)).changedRowCount).toBe(0);
});

test('Functional input, imported No and accepted rationale survive regeneration and actual storage reload',async()=>{
 const actual=jest.requireActual('./codeArchitectureHazardStore');
 saveCodeArchitectureHazardRun.mockImplementation(actual.saveCodeArchitectureHazardRun);
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
 const cbaRows=restoreFunctionalCsvSnapshot([{...base.cbaRows[0],functionalCsvSnapshot:{version:1,kind:'control',sourceTraceIds:['raw-1']}}]);
 const first=await runCodeArchitectureHazardAnalysis({...base,cbaRows});
 expect(first.analysisAbstraction).toBe('functional');
 const headers=first.generatedSheets.Summary[0],row=first.generatedSheets.Summary[1],prior=[...row];
 row[headers.indexOf('Guide Phrase Applicable')]='No';
 row[headers.indexOf('Guide Phrase Applicability Rationale')]='Accepted human exclusion.';
 const id=row[headers.indexOf('Raw Analysis Row ID')];
 first.userPreprocessing={[id]:recordUserPreprocessing(null,headers,row,['Guide Phrase Applicable','Guide Phrase Applicability Rationale'],prior)};
 fetchLLMResponse.mockClear();
 const next=await runCodeArchitectureHazardAnalysis({...base,cbaRows,previousRun:first,regenerate:true});
 expect(fetchLLMResponse.mock.calls.flatMap(([p])=>JSON.parse(p.split('\nRows: ')[1]))).toHaveLength(6);
 const stored=await actual.getCodeArchitectureHazardRunById(next.id);
 expect(stored.pipelineVersion).toBe(FAST_HAZARD_VERSION);
 expect(stored.generatedSheets.Summary[1][headers.indexOf('Guide Phrase Applicable')]).toBe('No');
 expect(stored.generatedSheets.Summary[1][headers.indexOf('Guide Phrase Applicability Rationale')]).toBe('Accepted human exclusion.');
 expect(stored.userPreprocessing[id]).toBeDefined();
 localStorage.removeItem('xhandle:code-architecture-hazard-analysis:v1');
});
test('save failure publishes complete unsaved results with truthful completion',async()=>{
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
 saveCodeArchitectureHazardRun.mockRejectedValue(new Error('Storage failed'));
 const progress=jest.fn();
 await expect(runCodeArchitectureHazardAnalysis({...base,setProgress:progress})).resolves.toMatchObject({runState:'complete',finalSavePending:true});
 expect(progress.mock.calls.at(-1)[0]).toMatchObject({step:100,message:expect.stringContaining('save pending')});
});

test.each(['HARA','FHA'])('%s assumption-based completion survives storage, CSV and requirements derivation',async method=>{
 const actual=jest.requireActual('./codeArchitectureHazardStore');
 saveCodeArchitectureHazardRun.mockImplementation(actual.saveCodeArchitectureHazardRun);
 const short=method==='STPA-Textbook'?'STPA':method;
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>id==='HA-1'?{id}:answer(short,id))));
 const run=await runCodeArchitectureHazardAnalysis({...base,method});
 expect(run.runState).toBe('complete');
 const reloaded=normalizeCodeArchitectureHazardRun(await actual.getCodeArchitectureHazardRunById(run.id));
 const sheet=reloaded.generatedSheets.Summary;
 expect(sheet).toHaveLength(8);
 expect(sheet[1][sheet[0].indexOf('Assessment Basis')]).toContain('Assumption-based');
 expect(sheet[1][sheet[0].indexOf('Assumptions')]).toContain('premises');
 expect(parseCsv(toCsvText(sheet))).toEqual(sheet.map(row=>row.map(String)));
 expect(planHazardAnalysisCsvImport(sheet,toCsvText(sheet)).changedRowCount).toBe(0);
 expect(importHazardSoftwareRequirements({hazardAnalysis:reloaded})).toEqual(expect.arrayContaining([expect.objectContaining({source:'hazard-derived',sourceTraceId:'functional-1'})]));
 localStorage.removeItem('xhandle:code-architecture-hazard-analysis:v1');
});

test('an STPA replacement completes every row without mutating the prior completed run',async()=>{
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
 const previous=await runCodeArchitectureHazardAnalysis(base),snapshot=JSON.stringify(previous.generatedSheets);
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>id==='HA-1'?{id}:answer('STPA',id))));
 const completed=await runCodeArchitectureHazardAnalysis({...base,previousRun:previous,regenerate:true});
 expect(completed.runState).toBe('complete');expect(completed.pendingAttempt).toBeUndefined();
 expect(JSON.stringify(previous.generatedSheets)).toBe(snapshot);
 expect(completed.generatedSheets.Summary).toHaveLength(8);
 const [headers,first]=completed.generatedSheets.Summary;
 expect(first[headers.indexOf('Unsafe Control Action')]).toContain('Apply torque');
 expect(first[headers.indexOf('Software Safety Requirement')]).toContain('shall');
 expect(parseCsv(toCsvText(completed.generatedSheets.Summary))).toEqual(completed.generatedSheets.Summary.map(row=>row.map(String)));
});

test('completed STPA drafts checkpoint every row and continuation does not regenerate accepted work',async()=>{
 const {createCodeHazardCheckpoint}=jest.requireMock('./codeHazardGenerationCheckpoint');
 const cached=new Map();
 createCodeHazardCheckpoint.mockResolvedValue({read:async key=>cached.get(JSON.stringify(key)),write:async(key,value)=>cached.set(JSON.stringify(key),value)});
 try {
  fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>id==='HA-1'?{id}:answer('STPA',id))));
  const completed=await runCodeArchitectureHazardAnalysis(base);
  expect(completed).toMatchObject({runState:'complete'});
  fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
  fetchLLMResponse.mockClear();
  const next=await runCodeArchitectureHazardAnalysis({...base,previousRun:normalizeCodeArchitectureHazardRun(JSON.parse(JSON.stringify(completed)))});
  expect(next.runState).toBe('complete');
  expect(fetchLLMResponse).not.toHaveBeenCalled();
 } finally {createCodeHazardCheckpoint.mockReset();}
});

test('read-only native final-save error retains the complete in-memory result for recovery',async()=>{
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
 const native=Object.freeze(new DOMException('Native save failure','TransactionInactiveError'));
 saveCodeArchitectureHazardRun.mockRejectedValue(native);
 const onPartialRunUpdate=jest.fn();
 await expect(runCodeArchitectureHazardAnalysis({...base,onPartialRunUpdate})).resolves.toMatchObject({runState:'complete',finalSavePending:true,saveFailureMessage:'Native save failure'});
 expect(onPartialRunUpdate.mock.calls.at(-1)[0].generatedSheets.Summary).toHaveLength(8);
});

test('completion audit: invalid imported requirement is retained and does not block publication',async()=>{
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
 const previous=await runCodeArchitectureHazardAnalysis(base);
 const sheet=previous.generatedSheets.Summary,headers=sheet[0],row=sheet[1],prior=[...row];
 row[headers.indexOf('Software Safety Requirement')]='The software shall enforce the limit; needs review of the threshold.';
 const id=row[headers.indexOf('Raw Analysis Row ID')];
 previous.userPreprocessing={[id]:recordUserPreprocessing(null,headers,row,['Software Safety Requirement'],prior)};
 saveCodeArchitectureHazardRun.mockClear();
 const publish=jest.fn();
 const run=await runCodeArchitectureHazardAnalysis({...base,previousRun:previous,regenerate:true,onPartialRunUpdate:publish});
 expect(run.runState).toBe('complete');
 expect(run.retainedUserInputs[id]['Software Safety Requirement']).toContain('needs review');
 expect(run.generatedSheets.Summary[1][headers.indexOf('Software Safety Requirement')]).not.toContain('needs review');
 expect(publish).toHaveBeenCalled();
 expect(saveCodeArchitectureHazardRun).toHaveBeenCalled();
});

test('final reconciliation recovers one invalid imported row without dropping independent results',async()=>{
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
 const previous=await runCodeArchitectureHazardAnalysis(base);
 const sheet=previous.generatedSheets.Summary,headers=sheet[0],row=sheet[1],prior=[...row];
 row[headers.indexOf('Assessed Control Action')]='A different action';
 const id=row[headers.indexOf('Raw Analysis Row ID')];
 previous.userPreprocessing={[id]:recordUserPreprocessing(null,headers,row,['Assessed Control Action'],prior)};
 const run=await runCodeArchitectureHazardAnalysis({...base,previousRun:previous,regenerate:true});
 expect(run.runState).toBe('complete');
 expect(run.generatedSheets.Summary).toHaveLength(8);
 expect(run.generatedSheets.Summary[1][headers.indexOf('Assessed Control Action')]).toBe('Apply torque');
 expect(run.retainedUserInputs[id]['Assessed Control Action']).toBe('A different action');
 for(const header of ['Unsafe Control Action','Loss','Hazard','Safety Classification','Software Safety Requirement'])expect(run.generatedSheets.Summary[2][headers.indexOf(header)]).toEqual(sheet[2][headers.indexOf(header)]);
 expect(normalizeCodeArchitectureHazardRun(run).retainedUserInputs).toEqual(run.retainedUserInputs);
});
test('throwing UI observers cannot prevent final save and completion',async()=>{
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
 const fail=()=>{throw new Error('UI observer failed');};
 const run=await runCodeArchitectureHazardAnalysis({...base,setProgress:fail,onActivityUpdate:fail,onPartialRunUpdate:fail});
 expect(run.runState).toBe('complete');expect(saveCodeArchitectureHazardRun).toHaveBeenCalledWith(run,expect.objectContaining({onSaveState:expect.any(Function)}));
});

test.each(['HARA','FHA'])('%s normalizes saved ratings through fallback, final publication, reload and CSV',async method=>{
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer(method,id))));
 const previous=await runCodeArchitectureHazardAnalysis({...base,method});
 const [headers,row]=previous.generatedSheets.Summary;
 const originals=method==='HARA'?{Severity:' S1 ',Exposure:' E2 ',Controllability:' C1 '}:{'Severity Category':' III ','Software Control Category':3};
 const id=row[headers.indexOf('Raw Analysis Row ID')];
 const owned=recordUserPreprocessing(null,headers,row,Object.keys(originals),row);
 previous.userPreprocessing={[id]:{...owned,values:{...owned.values,...originals}}};
 fetchLLMResponse.mockRejectedValue(new Error('Provider unavailable'));
 const run=await runCodeArchitectureHazardAnalysis({...base,method,previousRun:previous,regenerate:true});
 expect(run.runState).toBe('complete');expect(run.generatedSheets.Summary).toHaveLength(8);
 const [columns,...rows]=run.generatedSheets.Summary;
 const result=rows.find(value=>value[columns.indexOf('Raw Analysis Row ID')]===id);
 for(const [header,value] of Object.entries(originals)){
  expect(result[columns.indexOf(header)]).toBe(String(value).trim());
  expect(run.retainedUserInputs[id][header]).toBe(value);
  expect(run.userPreprocessing[id].values[header]).toBe(String(value).trim());
 }
 expect(result[columns.indexOf(method==='HARA'?'ASIL':'Software Criticality Index')]).toBe(method==='HARA'?'QM':'SwCI 4');
 expect(saveCodeArchitectureHazardRun).toHaveBeenLastCalledWith(run,expect.objectContaining({onSaveState:expect.any(Function)}));
 const reloaded=normalizeCodeArchitectureHazardRun(JSON.parse(JSON.stringify(run)));
 expect(reloaded.retainedUserInputs).toEqual(run.retainedUserInputs);
 expect(parseCsv(toCsvText(reloaded.generatedSheets.Summary))).toEqual(run.generatedSheets.Summary.map(row=>row.map(String)));
 expect(importHazardSoftwareRequirements({hazardAnalysis:reloaded}).length).toBeGreaterThan(0);
});

test('checkpoint recovery clears the displayed warning immediately but cannot mask final-save failure',async()=>{
 const pipeline=require('./resultsFirstHazardPipeline');
 const progress=jest.fn();let storageObserver;
 const generate=jest.spyOn(pipeline,'generateFastHazards').mockImplementationOnce(async options=>{
  storageObserver=options.onStorageState;
  options.onProgress({step:40,message:'Assessing rows'});
  options.onStorageState({unsaved:true,status:'failed',message:'Transient abort'});
  expect(progress.mock.calls.at(-1)[0].message).toContain('Progress could not be saved');
  options.onStorageState({unsaved:false,status:'saved'});
  expect(progress.mock.calls.at(-1)[0].message).toBe('Assessing rows');
  return options.sources.map(({id})=>answer('STPA',id));
 });
 saveCodeArchitectureHazardRun.mockResolvedValueOnce(undefined).mockRejectedValue(new Error('Final save failed'));
 try{
  const run=await runCodeArchitectureHazardAnalysis({...base,setProgress:progress});
  expect(run.finalSavePending).toBe(true);
  const last=progress.mock.calls.at(-1)[0];expect(last.message).toContain('save pending');
  storageObserver({unsaved:false,status:'saved'});
  expect(progress.mock.calls.at(-1)[0]).toBe(last);
 }finally{generate.mockRestore();}
});
test.each([false,true])('standalone runner retires checkpoint work on completion (final save fails: %s)',async fails=>{
 const pipeline=require('./resultsFirstHazardPipeline');let checkpointSignal;
 const generate=jest.spyOn(pipeline,'generateFastHazards').mockImplementationOnce(async options=>{
  checkpointSignal=options.checkpointSignal;
  expect(checkpointSignal.aborted).toBe(false);
  return options.sources.map(({id})=>answer('STPA',id));
 });
 if(fails)saveCodeArchitectureHazardRun.mockRejectedValue(new Error('Final save failed'));
 try{
  const run=await runCodeArchitectureHazardAnalysis(base);
  expect(checkpointSignal.aborted).toBe(true);expect(run.runState).toBe('complete');
  expect(Boolean(run.finalSavePending)).toBe(fails);
 }finally{generate.mockRestore();}
});

test('durable recovery checkpoint exists before provider work without claiming a failure',async()=>{
 let manifest;
 fetchLLMResponse.mockImplementation(async prompt=>{
   manifest=saveCodeArchitectureHazardRun.mock.calls[0][0];
   expect(manifest).toMatchObject({projectId:'project-A',repoId:'repo-A',runState:'incomplete',totalAssessments:7});
   expect(manifest.generatedSheets).toEqual({});
   expect(manifest.architectureRowsSnapshot).toEqual([]);
   expect(manifest.failureMessage).toBe('');
   expect(manifest.failedAssessments).toEqual([]);
   const reloaded=normalizeCodeArchitectureHazardRun(JSON.parse(JSON.stringify(manifest)));
   expect(reloaded.runState).toBe('incomplete');
   return JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id)));
 });
 const run=await runCodeArchitectureHazardAnalysis(base);
 expect(run.id).toBe(manifest.id);
 expect(run.runState).toBe('complete');
});

test('startup lookup discovers an unfinished attempt before any assessment is returned',async()=>{
 const store=jest.requireActual('./codeArchitectureHazardStore');
 saveCodeArchitectureHazardRun.mockImplementation(store.saveCodeArchitectureHazardRun);
 const projectId='reload-manifest-test';
 fetchLLMResponse.mockImplementation(async prompt=>{
   const recovered=await store.getLatestCodeArchitectureHazardRun({projectId,repoId:'repo-A'});
   expect(recovered).toMatchObject({runState:'incomplete',totalAssessments:7});
   expect(recovered.failureMessage).toBe('');
   return JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id)));
 });
 const run=await runCodeArchitectureHazardAnalysis({...base,projectId});
 expect((await store.getLatestCodeArchitectureHazardRun({projectId,repoId:'repo-A'})).id).toBe(run.id);
 expect((await store.getLatestCodeArchitectureHazardRun({projectId,repoId:'repo-A'})).runState).toBe('complete');
});

test('hung recovery and final storage cannot prevent generated results returning',async()=>{
 saveCodeArchitectureHazardRun.mockImplementation(()=>new Promise(()=>{}));
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
 const run=await runCodeArchitectureHazardAnalysis(base);
 expect(fetchLLMResponse).toHaveBeenCalled();
 expect(run).toMatchObject({runState:'complete',finalSavePending:true});
 expect(run.generatedSheets.Summary).toHaveLength(8);
});

test('cancelling during the initial save settles without waiting for storage',async()=>{
 saveCodeArchitectureHazardRun.mockImplementation(()=>new Promise(()=>{}));
 const controller=new AbortController();
 const task=runCodeArchitectureHazardAnalysis({...base,signal:controller.signal});
 const assertion=expect(task).rejects.toMatchObject({name:'AbortError'});
 await Promise.resolve();controller.abort();await assertion;
 expect(fetchLLMResponse).not.toHaveBeenCalled();
});

test('manifest-only reload preserves an imported exclusion from an incomplete run',async()=>{
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
 const previous=await runCodeArchitectureHazardAnalysis(base);previous.runState='incomplete';
 const headers=previous.generatedSheets.Summary[0],row=previous.generatedSheets.Summary[1],prior=[...row];
 row[headers.indexOf('Guide Phrase Applicable')]='No';
 row[headers.indexOf('Guide Phrase Applicability Rationale')]='Accepted human exclusion.';
 const id=row[headers.indexOf('Raw Analysis Row ID')];
 previous.userPreprocessing={[id]:recordUserPreprocessing(null,headers,row,['Guide Phrase Applicable','Guide Phrase Applicability Rationale'],prior)};
 saveCodeArchitectureHazardRun.mockClear();
 await runCodeArchitectureHazardAnalysis({...base,previousRun:previous});
 const manifest=normalizeCodeArchitectureHazardRun(JSON.parse(JSON.stringify(saveCodeArchitectureHazardRun.mock.calls[0][0])));
 expect(manifest.generatedSheets).toEqual({});expect(manifest.preprocessingIdentitySheet).toHaveLength(2);
 fetchLLMResponse.mockClear();
 const resumed=await runCodeArchitectureHazardAnalysis({...base,previousRun:manifest});
 expect(fetchLLMResponse.mock.calls.flatMap(([p])=>JSON.parse(p.split('\nRows: ')[1]))).toHaveLength(6);
 expect(resumed.generatedSheets.Summary[1][headers.indexOf('Guide Phrase Applicable')]).toBe('No');
 expect(resumed.userPreprocessing[id]).toBeDefined();
});

test.each([[],['HA-1'],['HA-2']].map(completed=>[completed]))('eager partial recovery preserves identities with completed rows %j',async completed=>{
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
 const previous=await runCodeArchitectureHazardAnalysis(base);previous.runState='incomplete';
 const headers=previous.generatedSheets.Summary[0],row=previous.generatedSheets.Summary[1],prior=[...row];
 row[headers.indexOf('Guide Phrase Applicable')]='No';
 const id=row[headers.indexOf('Raw Analysis Row ID')];
 previous.userPreprocessing={[id]:recordUserPreprocessing(null,headers,row,['Guide Phrase Applicable'],prior)};
 const generate=jest.spyOn(require('./resultsFirstHazardPipeline'),'generateFastHazards').mockRejectedValueOnce(Object.assign(new Error('Interrupted'),{partialResults:completed.map(id=>({...answer('STPA',id),...(id==='HA-1'?{applicable:'No',classification:'Not applicable'}:{})}))}));
 let recovery;
 try{await runCodeArchitectureHazardAnalysis({...base,previousRun:previous});}catch(error){if(!error.recoveryRun)throw error;recovery=error.recoveryRun;}finally{generate.mockRestore();}
 expect(recovery.preprocessingIdentitySheet).toHaveLength(2);
 fetchLLMResponse.mockClear();
 // This unit fixture mocks persistence. Production dispatch and durable partial
 // recovery are covered with real IndexedDB in legacyPartialHazardRecovery.test.js.
 const resumed=await runFastCodeArchitectureHazardAnalysis({...base,previousRun:normalizeCodeArchitectureHazardRun(JSON.parse(JSON.stringify(recovery)))});
 expect(fetchLLMResponse.mock.calls.flatMap(([p])=>JSON.parse(p.split('\nRows: ')[1]))).toHaveLength(6);
 expect(resumed.generatedSheets.Summary[1][headers.indexOf('Guide Phrase Applicable')]).toBe('No');
});

test('healthy row checkpoints cannot hide a failed manifest save',async()=>{
 saveCodeArchitectureHazardRun.mockRejectedValueOnce(new Error('Manifest write failed'));
 const progress=jest.fn();
 const generate=jest.spyOn(require('./resultsFirstHazardPipeline'),'generateFastHazards').mockImplementationOnce(async options=>{
  options.onProgress({step:40,message:'Assessing rows'});
  options.onStorageState({unsaved:true,status:'failed'});
  expect(progress.mock.calls.at(-1)[0].message).toContain('Progress could not be saved');
  options.onStorageState({unsaved:false,status:'saved'});
  expect(progress.mock.calls.at(-1)[0].message).toContain('Recovery information could not be saved');
  expect(progress.mock.calls.at(-1)[0].message).not.toContain('Progress could not be saved');
  return options.sources.map(({id})=>answer('STPA',id));
 });
 try{await runCodeArchitectureHazardAnalysis({...base,setProgress:progress});}finally{generate.mockRestore();}
});

test('late manifest success clears only its own warning during generation',async()=>{
 let resolve;saveCodeArchitectureHazardRun.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
 const progress=jest.fn();
 const generate=jest.spyOn(require('./resultsFirstHazardPipeline'),'generateFastHazards').mockImplementationOnce(async options=>{
  options.onProgress({step:40,message:'Assessing rows'});
  options.onStorageState({unsaved:true,status:'failed'});
  expect(progress.mock.calls.at(-1)[0].message).toContain('Recovery information could not be saved');
  resolve();await Promise.resolve();await Promise.resolve();
  expect(progress.mock.calls.at(-1)[0].message).not.toContain('Recovery information could not be saved');
  expect(progress.mock.calls.at(-1)[0].message).toContain('Progress could not be saved');
  return options.sources.map(({id})=>answer('STPA',id));
 });
 try{await runCodeArchitectureHazardAnalysis({...base,setProgress:progress});}finally{generate.mockRestore();}
});

test('late manifest settlement cannot change progress after the attempt finishes',async()=>{
 let resolve;saveCodeArchitectureHazardRun.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
 fetchLLMResponse.mockImplementation(async prompt=>JSON.stringify(JSON.parse(prompt.split('\nRows: ')[1]).map(({id})=>answer('STPA',id))));
 const progress=jest.fn();
 await runCodeArchitectureHazardAnalysis({...base,setProgress:progress});
 const calls=progress.mock.calls.length;
 resolve();await Promise.resolve();await Promise.resolve();
 expect(progress).toHaveBeenCalledTimes(calls);
 expect(progress.mock.calls.at(-1)[0].step).toBe(100);
});
