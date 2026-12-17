import 'fake-indexeddb/auto';
import {serialize,deserialize} from 'v8';
import {TextDecoder,TextEncoder} from 'util';
import {webcrypto} from 'crypto';
import {fetchLLMResponse} from '../../components/aiAnalysisSTPA';
import {runCodeArchitectureHazardAnalysis as run} from './codeArchitectureHazardRunner';
import {getLatestCodeArchitectureHazardRun,resolveCodeArchitectureHazardRun} from './codeArchitectureHazardStore';
import {checkpointKey,readCheckpoint} from './scenarioStpaCheckpoint';
import {getCodeArchitectureHazardGuidePhrases} from './codeArchitectureHazardUtils';
import {scenarioReport} from './scenarioStpaCsv';
import {parseCsv,toCsvText} from '../../lib/csv';

jest.mock('../../components/aiAnalysisSTPA',()=>({fetchLLMResponse:jest.fn()}));
jest.mock('../../components/aiAnalysisLite',()=>({runLiteAIAnalysis:jest.fn()}));

beforeAll(()=>{
  global.TextEncoder=TextEncoder;
  global.TextDecoder=TextDecoder;
  global.structuredClone=value=>deserialize(serialize(value));
  Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});
});

test('a tab copy survives incomplete analysis and stale inputs, then clears only after successful publication',async()=>{
  const filters={projectId:'synthetic-display',repoId:'inventory'};
  const key=checkpointKey(filters.projectId,filters.repoId,'all');
  const finding={context:'Demo',unsafeAction:'Display blank',hazardIds:['H-01'],causalScenario:'Timeout',
    derivedConstraint:'Show status',verification:'Check display',sourceRowIds:[2],allocation:'Display'};
  const assessed = unsafeAction => ({applicable:true,rationale:unsafeAction,findings:[{...finding,unsafeAction}]});
  const discrete = {applicable:false,rationale:'Single update with no sustained state',findings:[]};
  const draft={scenario:{title:'Read',context:'Demo',boundary:'Display'},
    losses:[{id:'L-01',description:'Missing report'}],
    hazards:[{id:'H-01',description:'No reading',lossIds:['L-01'],systemConstraint:'Report status'}],
    controlActions:[{controller:'Writer',controlledProcess:'Display',action:'Publish',analysisLevel:'Software interface refinement',
      evidenceStatus:'Test fixture',anchorRowIds:[2],allowAnchorFallback:false,
      noEvidenceStatus:'',boundaryReviewNote:false,NP:assessed('Absent'),P:assessed('Wrong value'),
      EARLY:assessed('Premature'),LATE:{...assessed('Late reading'),findings:[]},ORDER:assessed('Out of sequence'),
      SHORT:discrete,LONG:discrete}]};
  const original=JSON.stringify(draft);
  const options={method:'STPA-Scenario',projectId:filters.projectId,repoMeta:{repoId:filters.repoId},
    cbaRows:[{from:'Writer',action:'Publish',to:'Display',traceId:'sample',fromFile:'example.js',
      hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual'}],
    onScenarioRecovery:r=>sessionStorage.setItem(key,JSON.stringify({...r,key}))};
  fetchLLMResponse.mockResolvedValueOnce(original);
  await expect(run(options)).rejects.toThrow('Missing 1 of 5');
  expect(await getLatestCodeArchitectureHazardRun(filters)).toBeFalsy();
  const pending=readCheckpoint(key);
  expect(pending.coverage.missing[0].path).toBe('controlActions[0].LATE.findings');
  expect(pending.originals).toEqual([original]);
  await expect(run({...options,scenarioRecovery:pending,organizationContext:'Changed'})).rejects.toThrow('changed');
  expect(readCheckpoint(key)).toEqual(pending);
  draft.controlActions[0].LATE=assessed('Late reading');
  const saved=await run({...options,scenarioRecovery:{...pending,responses:[JSON.stringify(draft)]}});
  expect(readCheckpoint(key)).toBeNull();
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  const restored=await resolveCodeArchitectureHazardRun(await getLatestCodeArchitectureHazardRun(filters));
  expect(restored.id).toBe(saved.id);
  expect(restored.runState).toBe('complete');
  const sheets=restored.generatedSheets;
  expect(JSON.parse(sheets['Scenario Audit'][1][1]).originalResponse).toBe(original);
  const grid=parseCsv(toCsvText(scenarioReport(sheets.Summary)));
  const phrases=getCodeArchitectureHazardGuidePhrases('STPA-Textbook');
  expect(phrases).toHaveLength(7);
  expect(saved.pipelineVersion).toBe('scenario-stpa-v6');
  expect(getCodeArchitectureHazardGuidePhrases('STPA-Scenario')).toEqual(phrases);
  expect(sheets['Guide Phrase Decisions'].slice(1).map(row=>row[4])).toEqual(phrases);
  expect(sheets['Guide Phrase Decisions'].slice(1).map(row=>row[5])).toEqual(['Yes','Yes','Yes','Yes','Yes','No','No']);
  expect(grid.slice(1).map(row=>row[10])).toEqual(phrases.slice(0,5));
  expect(grid).toHaveLength(6);
  expect(grid.every(row=>row.length===35)).toBe(true);
});

const keys=['NP','P','EARLY','LATE','ORDER','SHORT','LONG'];
const labels=[
  'Not providing the control action causes a hazard',
  'Providing the control action causes a hazard',
  'The control action is provided too early',
  'The control action is provided too late',
  'The control action is provided in the wrong order',
  'The control action is stopped too soon',
  'The control action is applied too long',
];
function fullDraft(){
  const decisions=Object.fromEntries(keys.map(key=>[key,{applicable:true,rationale:'Check '+key,findings:[
    {context:'Reading',unsafeAction:'Display '+key,hazardIds:['H-01'],causalScenario:'Update conflict',
      derivedConstraint:'Show status',verification:'Check display',sourceRowIds:[2],allocation:'Display'}]}]));
  return {scenario:{title:'Read',context:'Demo',boundary:'Display'},
    losses:[{id:'L-01',description:'Missing report'}],
    hazards:[{id:'H-01',description:'No reading',lossIds:['L-01'],systemConstraint:'Report status'}],
    controlActions:[{controller:'Writer',controlledProcess:'Display',action:'Maintain status',analysisLevel:'Software interface refinement',
      evidenceStatus:'Test fixture',anchorRowIds:[2],allowAnchorFallback:false,noEvidenceStatus:'',boundaryReviewNote:false,...decisions}]};
}

test('maps explicit loss codes in catalog order without inferring any hazard links',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const draft=fullDraft();
  draft.losses=[{code:'NO_UPDATE',description:'Missing report'},{code:'BAD_VALUE',description:'Wrong value'}];
  const {lossIds,...hazard}=draft.hazards[0];
  draft.hazards=[{...hazard,lossCodes:['BAD_VALUE','NO_UPDATE']}];
  const parse=()=>parseScenarioRecords(JSON.stringify(draft),new Set([2]),6);
  expect(parse().plan.contract.hazards[0].lossIds).toEqual(['L-02','L-01']);
  draft.hazards[0].lossCodes=['UNKNOWN'];
  expect(parse).toThrow('undeclared loss code');
  draft.hazards[0].lossCodes=['BAD_VALUE'];
  draft.controlActions[0].NP.findings[0].hazardIds=['BAD_VALUE'];
  expect(parse).toThrow('undeclared H ID');
  draft.losses[0].code='BAD_VALUE';
  expect(parse).toThrow('duplicate loss code');
});

function numberedDraft(){
  const draft=fullDraft();
  draft.losses=[{code:'NO_READING',description:'Missing report'}];
  draft.hazards=[{number:17,description:'No reading',lossCodes:['NO_READING'],systemConstraint:'Report status'}];
  for(const key of keys){
    const f=draft.controlActions[0][key].findings[0];
    delete f.hazardIds;
    f.hazardNumbers=[17];
  }
  return draft;
}
test('numeric hazard links resolve by declaration, never by position or source row',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const draft=numberedDraft();
  const finding=draft.controlActions[0].LATE.findings[0];
  const parse=()=>parseScenarioRecords(JSON.stringify(draft),new Set([2]),6);
  expect(parse().plan.contract.records[3].hazardIds).toEqual(['H-17']);
  for(const invalid of [[1],[2],[],[17,'NO_READING'],['17'],[0],[-1],[1.5]]){
    finding.hazardNumbers=invalid;
    expect(parse).toThrow();
  }
  finding.hazardNumbers=[17];
  draft.hazards.push({...draft.hazards[0]});
  expect(parse).toThrow('duplicates');
});

test('only a fully untraced boundary may rely on its explicit no-evidence statement',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const draft=numberedDraft();
  const action=draft.controlActions[0];
  Object.assign(action,{analysisLevel:'Boundary control action',anchorRowIds:[],
    evidenceStatus:'',noEvidenceStatus:'Hypothetical display outside the supplied software.',boundaryReviewNote:true});
  for(const key of keys) action[key].findings[0].sourceRowIds=[];
  const parse=()=>parseScenarioRecords(JSON.stringify(draft),new Set([2]),6);
  expect(parse).toThrow('Only assumed findings returned');
  draft.controlActions.push({...numberedDraft().controlActions[0],action:'Publish the source reading'});
  expect(parse().plan.groups[0].basis).toBe(action.noEvidenceStatus);
  for (const patch of [{noEvidenceStatus:''},{boundaryReviewNote:false},{allowAnchorFallback:true},
    {anchorRowIds:[2]},{analysisLevel:'Software interface refinement'}]){
    draft.controlActions[0]={...action,...patch};
    expect(parse).toThrow('evidenceStatus');
  }
  draft.controlActions[0]=action;
  action.LONG.findings[0].sourceRowIds=[2];
  expect(parse).toThrow('evidenceStatus');
});

test('one generation per scenario saves and exports the seven textbook checks in order',async()=>{
  const filters={projectId:'synthetic-status',repoId:'example'};
  fetchLLMResponse.mockClear().mockResolvedValue(JSON.stringify(numberedDraft()));
  await run({method:'STPA-Scenario',projectId:filters.projectId,repoMeta:{repoId:filters.repoId},
    operationalContexts:[{id:'a',scenario:'Read',mode:'Auto'},{id:'b',scenario:'Refresh',mode:'Manual'}],
    cbaRows:[{from:'Writer',action:'Maintain status',to:'Display',traceId:'sample',fromFile:'example.js',
      hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual'}]});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  const [prompt,,,,request]=fetchLLMResponse.mock.calls[0];
  expect(request.workflow).toBe('hazard-scenario-stpa-v6');
  const schema=JSON.parse(prompt.split('\n').find(line=>line.startsWith('{"type":"object"')));
  expect(schema.properties.losses.items.required).toEqual(['code','description']);
  expect(schema.properties.hazards.items.required).toContain('lossCodes');
  expect(prompt).not.toContain('L-01');
  expect(schema.properties.controlActions.items.required.slice(-7)).toEqual(keys);
  keys.forEach((key,i)=>expect(prompt).toContain(key+' = '+labels[i]));
  const {generatedSheets:sheets}=await resolveCodeArchitectureHazardRun(await getLatestCodeArchitectureHazardRun(filters));
  const grid=parseCsv(toCsvText(scenarioReport(sheets.Summary)));
  expect(grid.slice(1).map(row=>row[10])).toEqual([...labels,...labels]);
  expect(grid.slice(1).map(row=>row[11])).toEqual([...keys,...keys].map(key=>'Check '+key));
  expect(sheets['Guide Phrase Decisions'].slice(1).map(row=>[row[0],row[4]])).toEqual(
    ['a','b'].flatMap(context=>labels.map(label=>[context,label])));
  for(const [,text] of sheets['Scenario Audit'].slice(1)) {
    const audit=JSON.parse(text);
    expect(audit.analysis.records.map(item=>item.guide)).toEqual(keys);
    expect(Object.keys(audit.analysis.controlActions[0].decisions)).toEqual(keys);
  }
});

test('missing, contradictory and grouped decisions cannot count as seven checks',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const draft=fullDraft();
  const action=draft.controlActions[0];
  const parse=()=>parseScenarioRecords(JSON.stringify(draft),new Set([2]),6);
  action.LONG.applicable=false;
  expect(parse).toThrow(/LONG.*inapplicable/);
  action.LONG.findings=[];
  expect(parse().findings.map(row=>row.key)).toEqual(keys.slice(0,-1));
  action.LONG.rationale=' ';
  expect(parse).toThrow('LONG.rationale');
  action.LONG.rationale='Discrete';
  action.ORDER.findings=[];
  action.LATE.findings=[];
  expect(parse).toThrow(/Missing 2 of 6.*LATE.*ORDER/);
  action.T=action.EARLY;
  delete action.LATE;
  delete action.ORDER;
  expect(parse).toThrow(/missing guide decisions.*LATE.*ORDER/);
});

test('local citation repair targets only the selected guide, in catalog order',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const {prepareCitationEdits}=require('./scenarioStpaCitations');
  const draft=fullDraft();
  draft.controlActions[0].SHORT.findings[0].sourceRowIds=[2,999];
  const visible=new Set([2]);
  let issues;
  try {parseScenarioRecords(JSON.stringify(draft),visible,6);} catch(error) {issues=error.citationIssues;}
  expect(issues[0].message).toContain('SHORT');
  const corrected=prepareCitationEdits(draft,issues,6);
  expect(JSON.parse(corrected)).toEqual(fullDraft());
  expect(parseScenarioRecords(corrected,visible,6).findings).toHaveLength(7);
});

function largeInventory(count,projectId){
  return {method:'STPA-Scenario',projectId,repoMeta:{repoId:'reports'},
    operationalContexts:['Morning','Midday','Evening','Overnight'].map((scenario,i)=>({id:'c'+i,scenario,mode:'Auto'})),
    cbaRows:Array.from({length:count},(_,i)=>({
      from:'Publisher '+(i%8),action:'Publish the current indicator and refresh the trend data for this reporting period '+i+' 測定',
      to:'Display '+i,traceId:'row-'+i,fromFile:'ui/widgets/publisher.js',toFile:'ui/widgets/display.js',
      hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual',
    }))};
}

function respondToPart(prompt){
  const data=JSON.parse(prompt.split('\n').at(-1));
  const id=data.evidence[0][3][0][0];
  const draft=fullDraft();
  const action=draft.controlActions[0];
  action.anchorRowIds=[id];
  for (const key of keys) action[key].findings[0].sourceRowIds=[id];
  return JSON.stringify(draft);
}

test('loss IDs cannot replace hazards and explicit regeneration reuses only the valid prefix',async()=>{
  const input=largeInventory(8,'synthetic-retry');
  const bad=fullDraft();
  bad.controlActions[0].LONG.findings[0].hazardIds=['L-01'];
  let checkpoint;
  fetchLLMResponse.mockReset().mockImplementationOnce(respondToPart).mockResolvedValueOnce(JSON.stringify(bad));
  await expect(run({...input,onScenarioRecovery:r=>{checkpoint=r;}})).rejects.toThrow('undeclared H ID');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  expect(checkpoint.index).toBe(1);
  const retry={...input,scenarioRecovery:{...checkpoint,regenerateLast:true}};
  const restore=jest.fn();
  await expect(run({...retry,onScenarioRecovery:restore,confirmScenarioRequests:()=>false})).rejects.toThrow('before sending');
  expect(restore).toHaveBeenCalledWith(checkpoint);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  fetchLLMResponse.mockClear().mockImplementation(respondToPart);
  const saved=await run({...retry,confirmScenarioRequests:({remaining})=>remaining===3});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(3);
  expect(fetchLLMResponse.mock.calls[0][0]).toContain('Regenerate from evidence.');
  expect(fetchLLMResponse.mock.calls[1][0]).not.toContain('Regenerate from evidence.');
  expect(fetchLLMResponse.mock.calls[0][0]).toContain('The operating scenario is context only.');
  const schema=JSON.parse(fetchLLMResponse.mock.calls[0][0].split('\n').at(-2));
  expect(schema.$defs.finding.properties.hazardNumbers.items).toEqual({type:'integer',minimum:1});
  expect(schema.$defs.finding.properties.hazardIds).toBeUndefined();
  const audit=saved.generatedSheets['Scenario Audit'].slice(1).map(([,text])=>JSON.parse(text));
  expect(audit.map(record=>record.local)).toEqual([true,false,false,false]);
  expect(audit.every(({selection:s})=>Date.parse(s.finishedAt)>=Date.parse(s.startedAt))).toBe(true);
});

test('an older interrupted run keeps its evidence plan and uses spare space for longer responses',async()=>{
  const input=largeInventory(12,'synthetic-output');
  const {hazardRequestInputBudget,hazardPromptBytes}=require('./fastHazardBudgets');
  const providerKey='xhandle.aiProvider.active', modelKey='xhandle.aiProviderModel.anthropic';
  localStorage.setItem(providerKey,'anthropic');
  localStorage.setItem(modelKey,'claude-haiku-4-5-20251001');
  try {
    let checkpoint;
    fetchLLMResponse.mockReset().mockImplementationOnce(respondToPart).mockRejectedValueOnce(new Error('length'));
    await expect(run({...input,onScenarioRecovery:r=>{checkpoint=r;}})).rejects.toThrow('length');
    expect(checkpoint.planningTokens).toBe(30000);
    delete checkpoint.planningTokens;
    delete checkpoint.planWithGrounding;
    delete checkpoint.namedLosses;
    delete checkpoint.numberedHazards;
    fetchLLMResponse.mockClear().mockImplementation(respondToPart);
    const saved=await run({...input,scenarioRecovery:checkpoint});
    expect(saved.generatedSheets['Scenario Audit']).toHaveLength(5);
    expect(fetchLLMResponse).toHaveBeenCalledTimes(3);
    for(const [prompt,,,,options] of fetchLLMResponse.mock.calls){
      expect(options.maxTokens).toBe(30000);
      expect(prompt).toContain('The operating scenario is context only.');
      expect(hazardPromptBytes(prompt)).toBeLessThanOrEqual(hazardRequestInputBudget(options.maxTokens));
    }
  } finally {
    localStorage.removeItem(providerKey);
    localStorage.removeItem(modelKey);
  }
});

test('large multi-context scope is partitioned without omissions, saved and exported with distinct identities',async()=>{
  const {hazardRequestInputBudget}=require('./fastHazardBudgets');
  const input=largeInventory(2000,'synthetic-scale');
  const confirmScenarioRequests=jest.fn(()=>true);
  fetchLLMResponse.mockReset().mockImplementation(respondToPart);
  const progress=[];
  const result=await run({...input,confirmScenarioRequests,setProgress:p=>progress.push(p)});
  const calls=fetchLLMResponse.mock.calls;
  expect(calls.length).toBeGreaterThan(4);
  expect(confirmScenarioRequests).toHaveBeenCalledWith({scenarios:4,relationships:2000,remaining:calls.length,total:calls.length});
  expect(progress.some(p=>p.progressLabel?.includes('Part 2 of'))).toBe(true);
  const allIds=Array.from({length:2000},(_,i)=>i+2);
  const seen=new Map(input.operationalContexts.map(c=>[c.id,[]]));
  calls.forEach(([prompt,,,,options])=>{
    expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(hazardRequestInputBudget(options.maxTokens));
    const data=JSON.parse(prompt.split('\n').at(-1));
    const ids=data.evidence.flatMap(group=>group[3].map(entry=>entry[0]));
    seen.get(data.context.id).push(...ids);
    const schema=JSON.parse(prompt.split('\n').at(-2));
    expect(schema.$defs.finding.properties.sourceRowIds.items.enum).toEqual([...ids].sort((a,b)=>a-b));
  });
  for (const ids of seen.values()) expect(ids.sort((a,b)=>a-b)).toEqual(allIds);
  const filters={projectId:input.projectId,repoId:'reports'};
  const restored=await resolveCodeArchitectureHazardRun(await getLatestCodeArchitectureHazardRun(filters));
  expect(restored.id).toEqual(result.id);
  const sheets=restored.generatedSheets;
  expect(sheets['Functional Decomposition']).toHaveLength(2001);
  expect(sheets['Scenario Audit']).toHaveLength(1+calls.length);
  const report=parseCsv(toCsvText(scenarioReport(sheets.Summary))).slice(1);
  expect(report).toHaveLength(7*calls.length);
  expect(new Set(report.map(row=>row[0])).size).toBe(4);
  for(const column of [4,15,17]) expect(new Set(report.map(row=>row[column])).size).toBe(calls.length);
  expect(new Set(report.map(row=>row[13])).size).toBe(report.length);
  expect(report.every(row=>row.length===35 && row[34].includes(calls.length+' requests across '))).toBe(true);
},60000);

test('declining a split sends nothing and a transport interruption resumes from the unfinished request',async()=>{
  const input={...largeInventory(1600,'synthetic-resume'),operationalContexts:[]};
  const filters={projectId:input.projectId,repoId:'reports'};
  fetchLLMResponse.mockReset();
  await expect(run({...input,confirmScenarioRequests:()=>false})).rejects.toThrow('before sending');
  expect(fetchLLMResponse).not.toHaveBeenCalled();
  let recovery;
  fetchLLMResponse.mockImplementationOnce(respondToPart).mockRejectedValueOnce(new Error('Offline'));
  await expect(run({...input,onScenarioRecovery:value=>{recovery=value;}})).rejects.toThrow('Offline');
  expect(recovery.retry).toBe(true);
  expect(recovery.responses).toHaveLength(1);
  expect(await getLatestCodeArchitectureHazardRun(filters)).toBeFalsy();
  const changed=JSON.parse(JSON.stringify(recovery));
  changed.selections[0].ids.push(99999);
  await expect(run({...input,scenarioRecovery:changed})).rejects.toThrow('changed');
  fetchLLMResponse.mockClear().mockImplementation(respondToPart);
  const saved=await run({...input,scenarioRecovery:recovery});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(recovery.total-1);
  expect(JSON.parse(fetchLLMResponse.mock.calls[0][0].split('\n').at(-1)).sharedScenario).toBe('Read');
  expect(saved.generatedSheets['Scenario Audit'].slice(1).map(([,text])=>JSON.parse(text).local))
    .toEqual([true,...Array(recovery.total-1).fill(false)]);
},60000);

function governedDraft(){
  const draft=numberedDraft();
  const action=draft.controlActions[0];
  for(const key of keys) Object.assign(action[key].findings[0],{
    significance:'Mission/Reliability',significanceBasis:'Invalid offline report',
    verificationType:'Characterization',derivedConstraint:'Display shall render valid updates.',
  });
  action.NP.findings[0].significance='Direct';
  action.P.findings[0].derivedConstraint='Display shall update within 50 ms and shall log errors.';
  action.SHORT={applicable:false,rationale:'Single event with no sustained output',findings:[]};
  action.LONG={applicable:false,rationale:'No persistent output',findings:[]};
  return draft;
}

test('governed analysis sends overrides, shares definitions and saves complete decisions without routing findings',async()=>{
  const {buildEffectiveOrganizationProfileContext}=require('../organization-profile/organizationProfile');
  const profile={enabled:true,markdown:'---\norganization: Example\nprofile_version: 1.3\nstatus: approved\n---\n# Engineering Rules\nSeparate obligations.'};
  const organizationContext=buildEffectiveOrganizationProfileContext({profile,projectProfile:{overrideMarkdown:'Use report accuracy.'}});
  const input=largeInventory(3,'synthetic-calibration');
  input.operationalContexts=input.operationalContexts.slice(0,2).map(c=>({...c,mode:'Offline replay'}));
  const first=governedDraft(), second=governedDraft();
  second.hazards[0].number=4;
  second.controlActions[0].EARLY.findings[0].verificationType='Fault injection';
  for(const key of keys) for(const f of second.controlActions[0][key].findings) f.hazardNumbers=[4];
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(first)).mockResolvedValueOnce(JSON.stringify(second));
  await run({...input,organizationContext});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  for(const [prompt] of fetchLLMResponse.mock.calls) {
    const payload=JSON.parse(prompt.split('\n').at(-1));
    expect(payload.organizationContext).toBe(organizationContext);
    expect(payload.checklist.requiredDecisionKeysForEveryAction).toEqual(keys);
    expect(prompt.lastIndexOf('requiredDecisionKeysForEveryAction')).toBeGreaterThan(prompt.lastIndexOf('"evidence":'));
    expect(prompt).toContain('Apply organizationContext');
    expect(prompt).toContain('Use report accuracy.');
    expect(prompt).toContain('verificationType');
  }
  expect(fetchLLMResponse.mock.calls[1][0]).toContain('priorCatalog=');
  const saved=await resolveCodeArchitectureHazardRun(await getLatestCodeArchitectureHazardRun({projectId:input.projectId,repoId:'reports'}));
  const sheets=saved.generatedSheets;
  const info=saved.organizationProfileProvenance;
  expect(info).toMatchObject({effectiveEnabled:true,profileIdentity:'Example v1.3 (approved)',profileChecksEnabled:true});
  const audit=sheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]));
  expect(audit[0].selection.organizationContextHash).toBe(info.contextHash);
  expect(JSON.stringify(audit)).not.toContain('Use report accuracy.');
  expect(audit[0].canonicalIds['H-17']).toEqual(audit[1].canonicalIds['H-04']);
  expect(info).not.toHaveProperty('flaggedFindings');
  expect(info).not.toHaveProperty('unresolvedDecisions');
  expect(audit[0].review).not.toHaveProperty('profileChecks');
  expect(JSON.stringify(sheets)).not.toMatch(/Needs Review|Review Status|Profile Review|findings flagged|Engineering review pending|"flags"/i);
  expect(sheets['Guide Phrase Decisions'][6][6]).toBe('Single event with no sustained output');
  expect(sheets['Guide Phrase Decisions'].slice(1,8).map(row=>row[5])).toEqual(['Yes','Yes','Yes','Yes','Yes','No','No']);
  const report=scenarioReport(sheets.Summary);
  expect(report.every(row=>row.length===35)).toBe(true);
  expect(report[1][8]).toContain('Safety — Direct');
  expect(report[2][8]).toContain('Mission/Reliability');
  expect(report[2][26]).toContain('Characterization');
  expect(report[0][34]).toBe('Source Coverage');
  expect(report[2][23]).toContain('50 ms');
  expect(report[1][15]).toEqual(report[6][15]);
  expect(report[8][26]).toContain('Fault injection');
  expect(report[8][26]).toContain('Not executed');
});

test('unresolved decisions cannot carry findings and missing classifications cannot be silently accepted',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const draft=governedDraft();
  const action=draft.controlActions[0];
  const parse=()=>parseScenarioRecords(JSON.stringify(draft),new Set([2]),6,true);
  action.SHORT.applicable=null;
  expect(parse).toThrow('SHORT.applicable');
  action.SHORT.applicable=false;
  action.P.applicable=null;
  expect(parse).toThrow('P.applicable');
  action.P.applicable=true;
  action.P.findings[0].significance='Needs Review';
  expect(parse).toThrow('significance');
  action.P.findings[0].significance='Related';
  action.P.findings[0].verificationType='Needs Review';
  expect(parse).toThrow('verificationType');
  action.P.findings[0].verificationType='Passed';
  expect(parse).toThrow('verificationType');
  action.P.findings[0].verificationType='Conformance';
  delete action.P.findings[0].significance;
  expect(parse).toThrow('significance');
});

test('only an explicit unsupported boundary can be separated from traced software claims',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const draft=governedDraft();
  const assumption=governedDraft().controlActions[0];
  draft.controlActions.push(assumption);
  Object.assign(assumption,{anchorRowIds:[],boundaryReviewNote:true,noEvidenceStatus:'External service not evidenced in supplied sources.'});
  for(const key of keys) for(const f of assumption[key].findings) f.sourceRowIds=[];
  const parse=()=>parseScenarioRecords(JSON.stringify(draft),new Set([2]),6,true);
  const parsed=parse();
  expect(parsed.plan.contract.controlActions[1]).toMatchObject({originalAnalysisLevel:'Software interface refinement',analysisLevel:'Boundary control action'});
  expect(parsed.findings.slice(5).every(row=>!row.finding.refs.length)).toBe(true);
  for(const patch of [{boundaryReviewNote:false},{noEvidenceStatus:'N/A'},{anchorRowIds:[2]},{allowAnchorFallback:true}]) {
    draft.controlActions[1]={...assumption,...patch};
    expect(parse).toThrow(/needs software evidence|invalid/);
  }
  draft.controlActions[1]=assumption;
  assumption.P.findings[0].sourceRowIds=[2];
  expect(parse).toThrow('needs software evidence');
});

test('separates explicitly inferred, wholly untraced proposals without hiding invalid or partial references',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const draft=governedDraft();
  const inferred=governedDraft().controlActions[0];
  draft.controlActions.push(inferred);
  Object.assign(inferred,{anchorRowIds:[],allowAnchorFallback:true,evidenceStatus:'Inferred from constraint, no direct evidence.',
    noEvidenceStatus:'No explicit check is supplied. Need implementation trace.'});
  for(const key of keys) for(const f of inferred[key].findings) f.sourceRowIds=[];
  const parse=()=>parseScenarioRecords(JSON.stringify(draft),new Set([2]),6,true);
  const result=parse();
  expect(result.findings).toHaveLength(5);
  expect(result.plan.contract.unverifiedProposals).toHaveLength(5);
  expect(result.groups.get('CA-02').decisions.NP.applicable).toBe(false);
  expect(result.groups.get('CA-02').decisions.NP.rationale).toContain('Outside the analyzed implementation');
  inferred.P.findings[0].sourceRowIds=[999];
  expect(parse).toThrow('outside selected evidence');
  inferred.P.findings[0].sourceRowIds=[2];
  expect(parse).toThrow('needs software evidence');
  inferred.P.findings[0].sourceRowIds=[];
  inferred.P.findings[0].hazardNumbers=[999];
  expect(parse).toThrow('undeclared H ID');
});

test('the profile cannot excuse an omitted order assessment on a later action',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const draft=governedDraft();
  draft.controlActions.push(governedDraft().controlActions[0]);
  delete draft.controlActions[1].ORDER;
  expect(()=>parseScenarioRecords(JSON.stringify(draft),new Set([2]),6,true)).toThrow('controlActions[1].ORDER');
});

test('only closing delimiters can be normalized and every mismatch is auditable',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const draft=governedDraft();
  draft.scenario.boundary='Quoted "]}[" and escaped \\ sample.';
  const source=JSON.stringify(draft);
  const broken=source.replace(/"findings":\[\]\}/g,'"findings":[]]');
  const parse=text=>parseScenarioRecords(text,new Set([2]),6,true);
  const result=parse(broken);
  expect(result.plan.contract).toEqual(parse(source).plan.contract);
  expect(result.plan.delimiterCorrections).toEqual([...broken.matchAll(/"findings":\[\]\]/g)]
    .map(match=>({offset:match.index+match[0].length-1,from:']',to:'}'})));
  expect(result.plan.delimiterCorrections).toHaveLength(2);
  for(const invalid of [broken.slice(0,-1),broken+'}',broken.replace(',"','"'),broken+'{}']) {
    expect(()=>parse(invalid)).toThrow('malformed JSON');
  }
  expect(()=>parse(broken.replace('"applicable":true','"applicable":null'))).toThrow('applicable');
});

test('Opus reserves reasoning space, keeps the full profile and records the actual response length',async()=>{
  const input=largeInventory(3,'synthetic-compact');
  input.operationalContexts=input.operationalContexts.slice(0,1);
  const options={...input,organizationContext:'Profile: Example\nPreserve the display guard.'};
  const settings={'xhandle.aiProvider.active':'anthropic','xhandle.aiProviderModel.anthropic':'claude-opus-5-5','xhandle.aiProviderEffort.anthropic':'high'};
  const previous=Object.keys(settings).map(k=>[k,localStorage.getItem(k)]);
  for(const [k,v] of Object.entries(settings)) localStorage.setItem(k,v);
  try {
    const draft=governedDraft();
    draft.controlActions[0].NP.findings[0].derivedConstraint='Display shall publish regardless of guard state.';
    const raw=JSON.stringify(draft);
    fetchLLMResponse.mockReset().mockResolvedValueOnce(raw);
    const saved=await run(options);
    const [prompt,,,,request]=fetchLLMResponse.mock.calls[0];
    expect(request.maxTokens).toBe(48000);
    expect(request.timeoutMs).toBe(590000);
    const payload=JSON.parse(prompt.split('\n').at(-1));
    expect(payload.organizationContext).toBe(options.organizationContext);
    expect(payload.checklist.profileCheck).toContain('One shall');
    expect(payload.checklist.responseStyle).toContain('soft target');
    const record=JSON.parse(saved.generatedSheets['Scenario Audit'][1][1]);
    expect(record.selection).toMatchObject({requestedEffort:'high',responseCharacters:raw.length,ids:[2,3,4]});
    expect(record.review.mapping.every(entry=>!Object.hasOwn(entry,'flags'))).toBe(true);
    expect(prompt).not.toMatch(/Needs Review|applicable:null/i);
    expect(record.analysis.records[0].derivedConstraint).toContain('regardless of guard state');
    fetchLLMResponse.mockReset().mockImplementationOnce(async (a,b,c,d,opts)=>opts.onResponseMetadata({finishReason:'length'}));
    await expect(run(options)).rejects.toThrow('48000 token output limit');
    expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  } finally {
    for(const [k,v] of previous) if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v);
  }
});

test.each(keys)('requires a concrete %s decision and basis even on the last action',guide=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const draft=governedDraft();
  const last=governedDraft().controlActions[0];
  draft.controlActions.push(last);
  const decision=last[guide];
  const parse=()=>parseScenarioRecords(JSON.stringify(draft),new Set([2]),6,true);
  delete last[guide];
  expect(parse).toThrow('controlActions[1].'+guide);
  for(const applicable of [null,undefined,'Needs Review','true']) {
    last[guide]={...decision,applicable};
    expect(parse).toThrow('controlActions[1].'+guide+'.applicable');
  }
  last[guide]={...decision,rationale:'TBD'};
  expect(parse).toThrow('controlActions[1].'+guide+'.rationale');
});

test('a missing decision blocks publication without a second generation or guessed result',async()=>{
  const input=largeInventory(3,'synthetic-decision');
  input.operationalContexts=input.operationalContexts.slice(0,1);
  const response=governedDraft();
  delete response.controlActions[0].LONG;
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(response));
  const capture=jest.fn();
  await expect(run({...input,organizationContext:'Example profile',onScenarioRecovery:capture})).rejects.toThrow('controlActions[0].LONG');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(capture.mock.calls[0][0].responses[0]).toBe(JSON.stringify(response));
  expect(await getLatestCodeArchitectureHazardRun({projectId:input.projectId,repoId:'reports'})).toBeFalsy();
});
