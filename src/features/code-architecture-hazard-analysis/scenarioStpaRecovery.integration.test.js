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

test('optional responsibility context preserves serial requests, evidence, guide decisions and profile',async()=>{
  const {adoptProjectFunctionalRows}=require('../code-architecture-context/functionalModel');
  const input=largeInventory(2,'synthetic-responsibilities');
  input.organizationContext='Profile: Example\nSeparate obligations.';
  input.operationalContexts=input.operationalContexts.slice(0,2);
  input.cbaRows=adoptProjectFunctionalRows(input.cbaRows.map(row=>({...row,
    from:'Writer',fromNodeId:'writer',toNodeId:row.to,
    fromDetails:'Publish the accepted reading.',toDetails:'Present the latest reading.',
    fromArchitecture:{csci:'Input',csc:'Writer'},toArchitecture:{csci:'Output',csc:'Status'},
    functionalModel:{kind:'exchange',sourceTraceIds:[row.traceId],sourceRowRefs:[1]},
  })));
  let active=false;
  fetchLLMResponse.mockReset().mockImplementation(async (prompt,a,b,c,options)=>{
    expect(active).toBe(false);
    active=true;
    await Promise.resolve();
    options.onResponseMetadata({finishReason:'end_turn',usage:{input_tokens:500,output_tokens:200,other:'ignored'}});
    active=false;
    return JSON.stringify(governedDraft());
  });
  const before=await run({...input,useResponsibilities:false});
  const after=await run({...input,useResponsibilities:true});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(4);
  for (const i of [0,1]) {
    const base=fetchLLMResponse.mock.calls[i][0];
    const prompt=fetchLLMResponse.mock.calls[i+2][0];
    expect(prompt.endsWith(base)).toBe(true);
    expect(prompt).toContain('["Writer","Input","Writer","Publish the accepted reading.",[2,3],[]]');
    expect(prompt).toContain('Present the latest reading.');
    const {selection}=JSON.parse(after.generatedSheets['Scenario Audit'][i+1][1]);
    expect(selection.responsibilityCount).toBe(3);
    expect(selection.usage).toEqual({input_tokens:500,output_tokens:200});
    expect(selection.promptBytes).toBe(Buffer.byteLength(prompt));
  }
  expect(after.generatedSheets['Guide Phrase Decisions']).toEqual(before.generatedSheets['Guide Phrase Decisions']);
  expect(after.generatedSheets['Functional Decomposition']).toEqual(before.generatedSheets['Functional Decomposition']);
});

test('background parse failure retains four validated scenarios and retries only the fifth',async()=>{
  const {createHazardRunRegistry}=require('./hazardRunRegistry');
  const registry=createHazardRunRegistry();
  const scope='synthetic:example';
  const original=registry.start(scope);
  const input=largeInventory(3,'synthetic-background-failure');
  input.operationalContexts.push({id:'c4',scenario:'Next shift',mode:'Auto'});
  const response=JSON.stringify(numberedDraft());
  fetchLLMResponse.mockReset();
  for (let i=0;i<4;i++) fetchLLMResponse.mockResolvedValueOnce(response);
  fetchLLMResponse.mockResolvedValueOnce('{"scenario":');
  const other=registry.start('other');
  await expect(registry.track(scope,original,()=>run({...input,
    onScenarioRecovery:r=>{original.progress={error:true,scenarioRecovery:r};}
  }))).rejects.toThrow(/malformed JSON/);
  registry.finish(scope,original);
  expect(registry.get('other')).toBe(other);
  expect(other.progress.scenarioRecovery).toBeUndefined();
  registry.finish('other',other);
  expect(registry.hasPendingWork()).toBe(false);
  const saved=registry.get(scope).progress.scenarioRecovery;
  expect(saved.index).toBe(4);
  expect(saved.responses.slice(0,4)).toEqual(Array(4).fill(response));
  const retry=registry.start(scope);
  fetchLLMResponse.mockClear().mockResolvedValueOnce(response);
  const result=await run({...input,scenarioRecovery:{...saved,regenerateLast:true},confirmScenarioRequests:({remaining})=>remaining===1});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(result.generatedSheets['Scenario Audit'].slice(1).map(r=>JSON.parse(r[1]).local)).toEqual([true,true,true,true,false]);
  registry.finish(scope,retry);
  expect(registry.get(scope)).toBeUndefined();
});

test('concurrent scenarios share only the first catalog and publish in planned order',async()=>{
  const input={...largeInventory(3,'synthetic-concurrent'),organizationContext:'Example profile'};
  input.operationalContexts.push({id:'c4',scenario:'Next shift',mode:'Auto'});
  let active=0,peak=0;
  const finish=[];
  fetchLLMResponse.mockReset().mockImplementation(async prompt=>{
    const i=fetchLLMResponse.mock.calls.length-1;
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setTimeout(resolve,i===1?40:1));
    active--;
    finish.push(i);
    const draft=governedDraft();
    draft.hazards[0].description='Display unavailable '+i;
    return JSON.stringify(draft);
  });
  const result=await run({...input,parallelScenarios:true});
  expect(finish[0]).toBe(0);
  expect(finish[1]).toBe(2);
  expect(peak).toBe(3);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(5);
  for(const [prompt] of fetchLLMResponse.mock.calls.slice(1)){
    expect(prompt).toContain('Display unavailable 0');
    expect(prompt).not.toContain('Display unavailable 2');
  }
  expect(result.generatedSheets['Scenario Audit'].slice(1).map(r=>JSON.parse(r[1]).context.id)).toEqual(['c0','c1','c2','c3','c4']);
  fetchLLMResponse.mockClear();
  const baseline=await run({...input,parallelScenarios:false});
  expect(scenarioReport(result.generatedSheets.Summary)).toEqual(scenarioReport(baseline.generatedSheets.Summary));
  expect(result.generatedSheets['Guide Phrase Decisions']).toEqual(baseline.generatedSheets['Guide Phrase Decisions']);
  expect(result.generatedSheets['Functional Decomposition']).toEqual(baseline.generatedSheets['Functional Decomposition']);
});

test.each(['parse','transport'])('parallel %s failure keeps paid later replies through tab recovery',async kind=>{
  const input={...largeInventory(3,'synthetic-reuse-'+kind),parallelScenarios:true};
  const text=JSON.stringify(numberedDraft());
  const key=checkpointKey(input.projectId,'reports','all');
  fetchLLMResponse.mockReset().mockResolvedValueOnce(text).mockImplementationOnce(async()=>{
    await new Promise(resolve=>setTimeout(resolve,20));
    if(kind==='transport')throw new Error('Disconnected');
    return '{';
  }).mockResolvedValue(text);
  await expect(run({...input,onScenarioRecovery:r=>sessionStorage.setItem(key,JSON.stringify({...r,key}))})).rejects.toThrow();
  const saved=readCheckpoint(key);
  expect(saved.pending.map(r=>r.index)).toEqual([2,3]);
  fetchLLMResponse.mockClear();
  const result=await run({...input,scenarioRecovery:{...saved,regenerateLast:kind==='parse'},confirmScenarioRequests:({remaining})=>remaining===1});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(result.generatedSheets['Scenario Audit'].slice(1).map(r=>JSON.parse(r[1]).local)).toEqual([true,false,true,true]);
  expect(readCheckpoint(key)).toBeNull();
});

function candidatePlan(){
  return {groups:[['Writer','Display','Publish','Age','Acknowledgement','Binding unknown',[2]]],
    losses:['Missing report'],hazards:[['No reading',1,'Report status']],links:[]};
}

function compactDraft(){
  const draft=governedDraft();
  const second=structuredClone(draft.controlActions[0]);
  second.action='Check acknowledgement';
  draft.controlActions.push(second);
  draft.links=[[2,1,'feedback','An old acknowledgement can suppress an update.']];
  for(const a of draft.controlActions) for(const k of keys) for(const f of a[k].findings){
    f.u=f.unsafeAction;
    f.h=f.hazardNumbers;
    delete f.unsafeAction;
    delete f.hazardNumbers;
  }
  return draft;
}

test('semantic planning is shared, supports new actions and maps causal links in stable order',async()=>{
  const input={...largeInventory(7,'synthetic-semantic'),semanticStpa:true,organizationContext:'Example profile'};
  const response=JSON.stringify(compactDraft());
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockResolvedValue(response);
  const runResult=await run(input);
  const sheets=runResult.generatedSheets;
  expect(fetchLLMResponse).toHaveBeenCalledTimes(5);
  expect(fetchLLMResponse.mock.calls[0][0]).toContain('Example profile');
  for(const [prompt] of fetchLLMResponse.mock.calls.slice(1)) {
    expect(prompt).toContain('candidatePlan=');
    expect(prompt).toContain('No action quota');
  }
  expect(sheets['Guide Phrase Decisions']).toHaveLength(1+4*2*7);
  for (const [id,json] of sheets['Scenario Audit'].slice(1)) {
    const {review}=JSON.parse(json);
    expect(review.semantic.routing.map(row=>row[0])).toEqual([2,3,4,5,6,7,8]);
    expect(review.semantic.links[0]).toMatchObject({from:id+'-CA-02',to:id+'-CA-01',type:'feedback'});
  }
  expect(scenarioReport(sheets.Summary).every(row=>row.length===35)).toBe(true);
});

test('semantic recovery reuses the plan and rejects changed scope and bad links',async()=>{
  const input={...largeInventory(3,'synthetic-plan-recovery'),semanticStpa:true,organizationContext:'Example profile'};
  const bad=compactDraft();
  bad.links[0][0]=3;
  const saved=jest.fn();
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockResolvedValueOnce(JSON.stringify(bad));
  await expect(run({...input,onScenarioRecovery:saved})).rejects.toThrow('invalid causal link');
  const scenarioRecovery={...saved.mock.calls[0][0],regenerateLast:true};
  fetchLLMResponse.mockClear().mockResolvedValue(JSON.stringify(compactDraft()));
  await expect(run({...input,scenarioRecovery,organizationContext:'Changed'})).rejects.toThrow(/changed/);
  expect(fetchLLMResponse).not.toHaveBeenCalled();
  await run({...input,scenarioRecovery});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(4);
  expect(fetchLLMResponse.mock.calls.every(([prompt])=>prompt.includes('candidatePlan='))).toBe(true);
});

test('focused routing accounts for every occurrence and restores the plan after a failed link',async()=>{
  const input={...largeInventory(1200,'synthetic-focused'),organizationContext:'Example profile',semanticStpa:true,focusedEvidence:true};
  input.operationalContexts=input.operationalContexts.slice(0,1);
  const saved=jest.fn(), confirm=jest.fn(()=>true);
  let fail=true;
  fetchLLMResponse.mockReset().mockImplementation(async prompt=>{
    if(prompt.includes('\nsamples=')){
      const plan=candidatePlan();
      plan.groups[0][6]=[JSON.parse(prompt.split('\nsamples=')[1])[0][0]];
      return JSON.stringify(plan);
    }
    const data=JSON.parse(prompt.split('\n').at(-1));
    const id=data.evidence[0][3][0][0],draft=compactDraft();
    for (const a of draft.controlActions){
      a.anchorRowIds=[id];
      for(const key of keys) for (const f of a[key].findings) f.sourceRowIds=[id];
    }
    if(fail)draft.links[0][0]=9;
    return JSON.stringify(draft);
  });
  await expect(run({...input,onScenarioRecovery:saved,confirmScenarioRequests:confirm})).rejects.toThrow('invalid causal link');
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({remaining:2,focused:true}));
  fail=false;
  const result=await run({...input,scenarioRecovery:{...saved.mock.calls[0][0],regenerateLast:true},confirmScenarioRequests:confirm});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(3);
  const {review,selection}=JSON.parse(result.generatedSheets['Scenario Audit'][1][1]);
  const {routing,indexedOnly}=review.semantic;
  expect(indexedOnly.length).toBeGreaterThan(0);
  expect(selection.planAnchorIds.length).toBeGreaterThan(0);
  expect([...routing,...indexedOnly].map(x=>x[0]).sort((a,b)=>a-b)).toEqual(Array.from({length:1200},(_,i)=>i+2));
},30000);

test('semantic JSON detects one duplicated closing brace only between complete actions',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const text=JSON.stringify(compactDraft());
  const broken=text.replace('},{"controller"', '}},{"controller"');
  const parse=(x,semantic=true)=>parseScenarioRecords(x,new Set([2]),6,true,semantic);
  const fixed=parse(broken);
  expect(fixed.plan.delimiterCorrections).toEqual([{offset:broken.indexOf(',{"controller"')-1,from:'}',to:''}]);
  expect(fixed.plan.contract).toEqual(parse(text).plan.contract);
  expect(()=>parse(broken,false)).toThrow('malformed JSON');
  expect(()=>parse(broken.slice(0,-1))).toThrow('malformed JSON');
});

const automaticInput=projectId=>({...largeInventory(7,projectId),semanticStpa:true,
  organizationContext:'Example profile',enableScenarioResume:true,
  confirmScenarioRequests:jest.fn(()=>true),confirmScenarioReuse:jest.fn(()=>true)});

test('one disclosed retry restores compact decisions without changing the report',async()=>{
  const input=automaticInput('synthetic-automatic');
  const plan=JSON.stringify(candidatePlan());
  const draft=compactDraft();
  const original=JSON.stringify(draft);
  for(const action of draft.controlActions) for(const key of keys){
    const {applicable:a,rationale:r,findings:f}=action[key];
    action[key]={a,r,f};
  }
  const compact=JSON.stringify(draft);
  expect(compact.length).toBeLessThan(original.length);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValueOnce('{').mockResolvedValue(compact);
  const result=(await run(input)).generatedSheets;
  expect(input.confirmScenarioRequests).toHaveBeenCalledWith(expect.objectContaining({remaining:5,retryLimit:1}));
  expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
  expect(JSON.parse(result['Scenario Audit'][1][1]).selection.rejectedAttempt.reason).toBe('malformed JSON');
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue(original);
  const clean=(await run({...input,enableScenarioResume:false})).generatedSheets;
  expect(scenarioReport(result.Summary)).toEqual(scenarioReport(clean.Summary));
  expect(result['Guide Phrase Decisions']).toEqual(clean['Guide Phrase Decisions']);
});

test('exhausted retry leaves siblings reusable after restart and clears checkpoints on save',async()=>{
  const input=automaticInput('synthetic-resume');
  const text=JSON.stringify(compactDraft());
  const plan=JSON.stringify(candidatePlan());
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValueOnce(text)
    .mockImplementation(async prompt=>prompt.includes('Midday') ? '{' : text);
  await expect(run(input)).rejects.toThrow('malformed JSON');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
  fetchLLMResponse.mockReset().mockResolvedValue(text);
  await expect(run({...input,confirmScenarioReuse:()=>false})).rejects.toThrow('checkpoint was kept');
  expect(fetchLLMResponse).not.toHaveBeenCalled();
  const result=await run(input);
  expect(input.confirmScenarioReuse).toHaveBeenCalledTimes(1);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(result.generatedSheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]).local)).toEqual([true,false,true,true]);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue(text);
  await run(input);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(5);
  expect(input.confirmScenarioReuse).toHaveBeenCalledTimes(1);
});

test('a changed profile cannot reuse interrupted parts and cancellation never regenerates',async()=>{
  const input=automaticInput('synthetic-scope');
  const text=JSON.stringify(compactDraft()),plan=JSON.stringify(candidatePlan());
  const controller=new AbortController();
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockImplementationOnce(async()=>{
    controller.abort();
    return '{';
  });
  await expect(run({...input,signal:controller.signal})).rejects.toThrow();
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue(text);
  await run({...input,organizationContext:'Different profile'});
  expect(input.confirmScenarioReuse).not.toHaveBeenCalled();
  expect(fetchLLMResponse).toHaveBeenCalledTimes(5);
});

test('semantic recovery repairs dangling endpoints only, with no editor or loss of findings',async()=>{
  const input=automaticInput('synthetic-validation');
  const bad=compactDraft();
  bad.links[0][0]=9;
  const onScenarioRecovery=jest.fn();
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockResolvedValueOnce(JSON.stringify(bad))
    .mockResolvedValueOnce('{"positions":[2]}').mockResolvedValue(JSON.stringify(compactDraft()));
  const runResult=await run({...input,onScenarioRecovery});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
  expect(fetchLLMResponse.mock.calls[2][0]).toMatch(/^Repair dangling/);
  const first=JSON.parse(runResult.generatedSheets['Scenario Audit'][1][1]);
  expect(first.selection.repair.kind).toBe('link endpoints');
  expect(JSON.parse(first.selection.rejectedAttempt.response)).toEqual(bad);
  expect(JSON.parse(first.originalResponse)).toEqual(compactDraft());
  expect(onScenarioRecovery).not.toHaveBeenCalled();
});

test('ambiguous correction never publishes and preserves independent completed work',async()=>{
  const input=automaticInput('synthetic-invalid-link');
  const bad=compactDraft();
  bad.links[0][0]=9;
  const text=JSON.stringify(compactDraft());
  let saved;
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(async prompt=>{
    if(prompt.startsWith('Repair dangling'))return '{"positions":[null]}';
    return prompt.includes('Midday') ? JSON.stringify(bad) : text;
  });
  await expect(run({...input,onScenarioRecovery:r=>{saved=r;}})).rejects.toThrow('invalid causal link');
  expect(saved.pending.map(p=>p.index).sort()).toEqual([2,3]);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
  expect(await getLatestCodeArchitectureHazardRun({projectId:input.projectId,repoId:'reports'})).toBeFalsy();
  fetchLLMResponse.mockReset().mockResolvedValueOnce('{"positions":[2]}');
  const resumed=await run({...input,scenarioRecovery:{...saved,regenerateLast:true}});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(resumed.generatedSheets['Scenario Audit']).toHaveLength(5);
});

test('a failed shared plan uses the same bounded validation budget',async()=>{
  const input=automaticInput('synthetic-plan-correction');
  fetchLLMResponse.mockReset().mockResolvedValueOnce('{').mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockResolvedValue(JSON.stringify(compactDraft()));
  const result=await run(input);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
  expect(JSON.parse(result.generatedSheets['Scenario Audit'][1][1]).review.semantic.plan.stats.rejectedAttempt.reason).toBe('invalid shared plan');
});

test('successful manual regeneration also retires the interrupted automatic checkpoint',async()=>{
  const input=automaticInput('synthetic-manual-resume');
  const plan=JSON.stringify(candidatePlan()),text=JSON.stringify(compactDraft());
  let saved;
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue('{');
  await expect(run({...input,onScenarioRecovery:value=>{saved=value;}})).rejects.toThrow('malformed JSON');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(3);
  fetchLLMResponse.mockReset().mockResolvedValue(text);
  await run({...input,scenarioRecovery:{...saved,regenerateLast:true}});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(4);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue(text);
  await run(input);
  expect(input.confirmScenarioReuse).not.toHaveBeenCalled();
  expect(fetchLLMResponse).toHaveBeenCalledTimes(5);
});

test('declining the disclosed request budget leaves the provider untouched',async()=>{
  const input=automaticInput('synthetic-decline');
  fetchLLMResponse.mockReset();
  await expect(run({...input,confirmScenarioRequests:()=>false})).rejects.toThrow('before sending');
  expect(fetchLLMResponse).not.toHaveBeenCalled();
});

test('incremental analysis revalidates exact parts and requests only a changed scenario after replanning',async()=>{
  const input=automaticInput('synthetic-incremental');
  const plan=JSON.stringify(candidatePlan()),text=JSON.stringify(compactDraft());
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue(text);
  const previousRun=await run(input);
  const repeat={...input,incremental:true,previousRun};
  fetchLLMResponse.mockClear();
  const same=await run(repeat);
  expect(fetchLLMResponse).not.toHaveBeenCalled();
  expect(scenarioReport(same.generatedSheets.Summary)).toEqual(scenarioReport(previousRun.generatedSheets.Summary));
  const contexts=structuredClone(input.operationalContexts);
  contexts[1].scenario='Synthetic change';
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue(text);
  const changed=await run({...repeat,operationalContexts:contexts});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  expect(changed.generatedSheets['Scenario Audit'].slice(1).map(r=>JSON.parse(r[1]).local)).toEqual([true,false,true,true]);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue(text);
  await run({...repeat,regenerate:true});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(5);
});

test('typed repeated text expands identically and rejects incorrect references',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const draft=compactDraft();
  const parse=()=>parseScenarioRecords(JSON.stringify(draft),new Set([2]),6,true,true);
  const expected=parse().plan.contract;
  draft.shared=[['d','Display shall render valid updates.']];
  const f=draft.controlActions[0].NP.findings[0];
  delete f.derivedConstraint;
  f.d={ref:1};
  expect(parse().plan.contract).toEqual(expected);
  f.d={ref:2};
  expect(parse).toThrow('invalid shared reference');
  draft.shared[0][0]='a';
  f.d={ref:1};
  expect(parse).toThrow('invalid shared reference');
});

test('incremental reuse rejects changed evidence and altered model text',async()=>{
  const input=automaticInput('synthetic-stale-evidence');
  const plan=JSON.stringify(candidatePlan()),text=JSON.stringify(compactDraft());
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue(text);
  const previousRun=await run(input);
  const repeat={...input,incremental:true,previousRun};
  const rows=structuredClone(input.cbaRows);
  rows[0].action='Revised command';
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue(text);
  await run({...repeat,cbaRows:rows});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(5);
  const item=previousRun.generatedSheets['Scenario Audit'][2];
  item[1]=JSON.stringify({...JSON.parse(item[1]),originalResponse:'{}'});
  fetchLLMResponse.mockClear();
  await run(repeat);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
});

test('a restored semantic checkpoint corrects two broken links and skips the saved parallel response',async()=>{
  const input=automaticInput('synthetic-checkpoint-resume');
  const plan=JSON.stringify(candidatePlan()),text=JSON.stringify(compactDraft());
  const bad=compactDraft();
  bad.links=[[2,3,'feedback','Missing receipt'],[2,3,'execution','Receipt drives publication']];
  let saved;
  fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValueOnce(text)
    .mockImplementationOnce(async()=>{await new Promise(r=>setTimeout(r,10));return JSON.stringify(bad);})
    .mockResolvedValue(text);
  await expect(run({...input,enableScenarioResume:false,onScenarioRecovery:r=>{saved=r;}})).rejects.toThrow('invalid causal link');
  expect(saved.pending.length).toBeGreaterThan(0);
  const response=JSON.stringify({positions:[1,1]});
  fetchLLMResponse.mockReset().mockResolvedValueOnce(response).mockResolvedValue(text);
  const complete=await run({...input,scenarioRecovery:{...JSON.parse(JSON.stringify(saved)),regenerateLast:true}});
  expect(fetchLLMResponse.mock.calls[0][0]).toMatch(/^Repair dangling/);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(4-1-saved.pending.length);
  const repaired=JSON.parse(complete.generatedSheets['Scenario Audit'][2][1]);
  expect(repaired.selection.repair.reply).toBe(response);
  expect(repaired.review.semantic.links).toHaveLength(2);

  const queued=compactDraft();
  queued.shared=[['d','Display shall render valid updates.']];
  const finding=queued.controlActions[0].NP.findings[0];
  delete finding.derivedConstraint;
  finding.d={ref:2};
  saved.pending[0].text=JSON.stringify(queued);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(response).mockResolvedValue(text);
  await run({...input,scenarioRecovery:{...saved,regenerateLast:true}});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(4-saved.pending.length);
  expect(fetchLLMResponse.mock.calls.some(([prompt])=>prompt.includes('Omit shared and never emit ref objects'))).toBe(true);
});

test('incomplete guide decisions regenerate with fixed instructions and no rejected text',async()=>{
  const input=automaticInput('synthetic-guide-retry');
  const bad=compactDraft();
  bad.controlActions[0].action='Rejected action fixture';
  delete bad.controlActions[0].LATE;
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockResolvedValueOnce(JSON.stringify(bad))
    .mockResolvedValue(JSON.stringify(compactDraft()));
  const result=await run(input);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
  expect(fetchLLMResponse.mock.calls[2][0]).toContain('Include NP, P, EARLY, LATE, ORDER, SHORT and LONG');
  expect(fetchLLMResponse.mock.calls[2][0]).not.toContain('Rejected action fixture');
  expect(result.generatedSheets['Guide Phrase Decisions']).toHaveLength(57);
});

function referenceDraft(base=1) {
  const draft=compactDraft();
  const f=draft.controlActions[0].NP.findings[0];
  delete f.u;
  delete f.derivedConstraint;
  delete f.allocation;
  delete f.sourceRowIds;
  Object.assign(f,{base,s:[2],context:'Other operating condition',causalScenario:'Independent failure'});
  return draft;
}

test('cross-scenario references preserve fresh decisions and causal paths, including after checkpoint reuse',async()=>{
  const input={...automaticInput('synthetic-cross-reference'),crossScenarioReuse:true};
  const first=JSON.stringify(compactDraft()),later=JSON.stringify(referenceDraft());
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockResolvedValueOnce(first)
    .mockRejectedValueOnce(Error('Offline')).mockResolvedValue(later);
  await expect(run(input)).rejects.toThrow('Offline');
  fetchLLMResponse.mockClear();
  const result=await run(input);
  expect(input.confirmScenarioRequests).toHaveBeenCalledWith(expect.objectContaining({crossScenario:true}));
  expect(input.confirmScenarioReuse).toHaveBeenCalled();
  expect(fetchLLMResponse.mock.calls.length).toBeLessThanOrEqual(3);
  for (const [prompt] of fetchLLMResponse.mock.calls) expect(prompt).toContain('baseline=');
  const audit=result.generatedSheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]));
  expect(audit[0].local).toBe(true);
  expect(audit[0].selection.baselineCandidates).toBeUndefined();
  for (const part of audit.slice(1)) {
    expect(part.selection.baselineReuse.sources).toEqual([[1,'OS-01',1]]);
    expect(part.analysis.records[0]).toMatchObject({context:'Other operating condition',causalScenario:'Independent failure',
      unsafeAction:'Display NP',derivedConstraint:'Display shall render valid updates.',allocation:'Display',sourceRowIds:[2]});
  }
  expect(result.generatedSheets['Guide Phrase Decisions']).toHaveLength(57);
  fetchLLMResponse.mockClear();
  const repeated=await run({...input,incremental:true,previousRun:result});
  expect(fetchLLMResponse).not.toHaveBeenCalled();
  for(const row of repeated.generatedSheets['Scenario Audit'].slice(2)){
    expect(JSON.parse(row[1]).selection.baselineReuse?.sources).toEqual([[1,'OS-01',1]]);
  }
});

test('a mismatched guide is regenerated automatically without baseline references',async()=>{
  const input={...automaticInput('synthetic-cross-repair'),crossScenarioReuse:true};
  const text=JSON.stringify(compactDraft());
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockResolvedValueOnce(text)
    .mockResolvedValueOnce(JSON.stringify(referenceDraft(2))).mockResolvedValue(text);
  const result=await run(input);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
  expect(fetchLLMResponse.mock.calls.filter(([body])=>body.includes('baseline='))).toHaveLength(3);
  const repaired=JSON.parse(result.generatedSheets['Scenario Audit'][2][1]);
  expect(repaired.selection.repair.kind).toBe('regeneration');
  expect(repaired.selection.baselineReuse).toBeUndefined();
});

test('baseline templates require visible anchors and explicit citations with a matching software action',()=>{
  const {collectBaseline,baselineFor,expandBaseline}=require('./scenarioStpaBaseline');
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const rows=[];
  const data=parseScenarioRecords(JSON.stringify(compactDraft()),new Set([2]),6,true,true).plan.contract;
  data.controlActions.forEach(a=>{a.anchorRowIds=[3];});
  collectBaseline(rows,data,'OS-01');
  expect(baselineFor(rows,new Set([2]),8000)).toBeNull();
  expect(baselineFor(rows,new Set([3]),8000)).toBeNull();
  expect(baselineFor(rows,new Set([2,3]),10)).toBeNull();
  const offered=baselineFor(rows,new Set([2,3]),8000);
  for(const change of [a=>{a.action='Changed';},a=>{a.NP.findings[0].s=[3];},
    a=>{a.NP.findings[0].d='Conflict';},a=>{a.analysisLevel='Boundary control action';}]){
    const draft=referenceDraft();
    change(draft.controlActions[0]);
    expect(()=>expandBaseline(JSON.stringify(draft),offered.rows)).toThrow('Invalid cross-scenario reference');
  }
});

if (process.env.STPA_SYNTHETIC_MEMORY_TEST==='true') {
  test('large synthetic multi-scenario analysis retains all decisions under a limited heap',async()=>{
    const input={...automaticInput('synthetic-memory'),...largeInventory(16000,'synthetic-memory'),
      crossScenarioReuse:true,scenarioConcurrency:6,
      operationalContexts:Array.from({length:13},(_,n)=>({id:'scope'+n,scenario:'Reporting mode '+n,mode:'Report'}))};
    let parts=0,peak=0;
    const sample=()=>{peak=Math.max(peak,process.memoryUsage().heapUsed);};
    // fake-indexeddb otherwise retains every token array on the same JS heap
    // as the report. Spill cloned pages to disk, keeping the indexes in memory.
    const fs=require('fs'),path=require('path');
    const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'synthetic-stpa-'));
    const clone=global.structuredClone;
    let pages=0;
    const diskPage=(metadata,file)=>Object.defineProperty(metadata,'tokens',{
      enumerable:true,get:()=>deserialize(fs.readFileSync(file)),
    });
    global.structuredClone=value=>{
      if(!value?.generation || !Array.isArray(value.tokens))return clone(value);
      const {tokens,...metadata}=value;
      const file=path.join(dir,String(++pages));
      fs.writeFileSync(file,serialize(tokens),{flag:'wx',mode:0o600});
      return diskPage(clone(metadata),file);
    };
    const timer=setInterval(sample,250);
    try {
      fetchLLMResponse.mockReset().mockImplementation(async (prompt,_sys,_contexts,_extra,options)=>{
        if(prompt.includes('\nsamples=')){
          const plan=candidatePlan();
          plan.groups[0][6]=[JSON.parse(prompt.split('\nsamples=')[1])[0][0]];
          return JSON.stringify(plan);
        }
        const data=JSON.parse(prompt.split('\n').at(-1));
        const id=data.evidence[0][3][0][0],draft=compactDraft();
        while(draft.controlActions.length<7) {
          const next=structuredClone(draft.controlActions[0]);
          next.action='Check reading '+draft.controlActions.length;
          draft.controlActions.push(next);
        }
        for(const action of draft.controlActions){
          action.anchorRowIds=[id];
          for(const key of keys) for(const f of action[key].findings) f.sourceRowIds=[id];
        }
        const text=JSON.stringify(draft);
        for(let i=0;i<text.length;i+=8)options.onStreamText(text.slice(i,i+8));
        parts++;
        fetchLLMResponse.mockClear();
        sample();
        return text;
      });
      const result=await run(input);
      const sheets=result.generatedSheets;
      expect(sheets['Scenario Audit']).toHaveLength(parts+1);
      expect(sheets['Guide Phrase Decisions']).toHaveLength(parts*49+1);
      expect(sheets.Summary).toHaveLength(parts*35+1);
      expect(pages).toBeGreaterThan(0);
      console.info('Synthetic memory run',{parts,pages,findings:parts*35,sampledHeapMiB:Math.ceil(peak/1048576)});
    } finally {
      clearInterval(timer);
      global.structuredClone=clone;
      fs.rmSync(dir,{recursive:true,force:true});
    }
  },240000);
}

function completePart(prompt) {
  const data=JSON.parse(prompt.split('\n').at(-1));
  const id=data.evidence[0][3][0][0];
  const draft=compactDraft();
  for (const action of draft.controlActions) {
    action.anchorRowIds=[id];
    for (const key of keys) for (const f of action[key].findings) f.sourceRowIds=[id];
  }
  return JSON.stringify(draft);
}

const truncatePart=async (prompt,b,c,d,options)=>{
  options.onStreamText('{"incomplete":');
  options.onResponseMetadata({finishReason:'max_tokens'});
};

test('a truncated shared plan retries with fewer examples without narrowing scenario evidence',async()=>{
  const input=automaticInput('synthetic-plan-limit');
  fetchLLMResponse.mockReset().mockImplementationOnce(truncatePart)
    .mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(completePart);
  const sheets=(await run(input)).generatedSheets;
  const first=JSON.parse(sheets['Scenario Audit'][1][1]);
  expect(first.review.semantic.plan.stats.sampleIds).toHaveLength(4);
  expect(first.selection.ids).toEqual([2,3,4,5,6,7,8]);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
});

test('a parallel output limit splits only the failed part and restores both children in order',async()=>{
  const input=automaticInput('synthetic-parallel-limit');
  let interrupted=true;
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementation(async (prompt,...args)=>{
      const data=JSON.parse(prompt.split('\n').at(-1));
      if (data.context.scenario==='Midday') {
        if (!data.subpart) return truncatePart(prompt,...args);
        if (data.subpart==='B' && interrupted) throw Error('Synthetic interruption');
      }
      return completePart(prompt);
    });
  await expect(run(input)).rejects.toThrow('Synthetic interruption');
  interrupted=false;
  // The pool stops admitting new work on a transport error. The last
  // scenario may still be unsent, but completed peers must never repeat.
  const sentLast=fetchLLMResponse.mock.calls.slice(1).some(([p])=>p.includes('"scenario":"Overnight"'));
  fetchLLMResponse.mockClear();
  const sheets=(await run(input)).generatedSheets;
  const audit=sheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]));
  expect(audit.map(r=>r.context.scenario)).toEqual(['Morning','Midday','Midday','Evening','Overnight']);
  expect(audit.slice(1,3).flatMap(r=>r.selection.ids).sort()).toEqual([2,3,4,5,6,7,8]);
  expect(audit[1].local).toBe(true);
  expect(audit[3].local).toBe(true);
  const resumed=fetchLLMResponse.mock.calls.map(([p])=>JSON.parse(p.split('\n').at(-1)));
  expect(resumed.map(d=>d.subpart || d.context.scenario).sort()).toEqual(sentLast ? ['B'] : ['B','Overnight']);
  expect(sheets['Guide Phrase Decisions']).toHaveLength(5*2*7+1);
  expect(sheets.Summary.every(row=>row.length===sheets.Summary[0].length)).toBe(true);
});

test('repeated output limits stop at four subdivisions without publishing incomplete data',async()=>{
  const input={...automaticInput('synthetic-repeated-limit'),...largeInventory(64,'synthetic-repeated-limit')};
  input.operationalContexts=input.operationalContexts.slice(0,1);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(truncatePart);
  await expect(run(input)).rejects.toThrow('token output limit');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
  expect(await getLatestCodeArchitectureHazardRun({projectId:input.projectId,repoId:'reports'})).toBeFalsy();
});

test('large automatic scope covers each relationship once after output-aware planning and subdivision',async()=>{
  const input={...automaticInput('synthetic-bounded'),...largeInventory(1300,'synthetic-bounded')};
  input.operationalContexts=input.operationalContexts.slice(0,1);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementationOnce(truncatePart).mockImplementation(completePart);
  const sheets=(await run(input)).generatedSheets;
  const audit=sheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]));
  expect(audit.length).toBeGreaterThan(2);
  expect(audit.flatMap(r=>r.review.semantic.routing.map(([id])=>id)).sort((a,b)=>a-b))
    .toEqual(input.cbaRows.map((_,i)=>i+2));
  for (const {selection} of audit) expect(selection.ids.length).toBeLessThanOrEqual(Math.floor(selection.maxTokens/100));
  expect(sheets['Guide Phrase Decisions']).toHaveLength(audit.length*14+1);
});

test('manual recovery keeps a completed half and rejects a different split history',async()=>{
  const input=automaticInput('synthetic-subdivision-recovery');
  input.operationalContexts=input.operationalContexts.slice(0,1);
  let saved;
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementationOnce(truncatePart).mockImplementationOnce(completePart).mockRejectedValueOnce(Error('Stopped'));
  await expect(run({...input,onScenarioRecovery:value=>{saved=value;}})).rejects.toThrow('Stopped');
  expect(saved.subdivisions).toEqual([0]);
  expect(saved.responses).toHaveLength(1);
  fetchLLMResponse.mockReset().mockImplementation(completePart);
  await expect(run({...input,scenarioRecovery:{...saved,subdivisions:[]}})).rejects.toThrow('request plan changed');
  const sheets=(await run({...input,scenarioRecovery:saved})).generatedSheets;
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(sheets['Scenario Audit'].slice(1).map(([id])=>id)).toEqual(['OS-01-P01A','OS-01-P01B']);
});

test('a single relationship cannot be subdivided or published from a partial stream',async()=>{
  const input={...automaticInput('synthetic-single'),...largeInventory(1,'synthetic-single')};
  input.operationalContexts=input.operationalContexts.slice(0,1);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(truncatePart);
  await expect(run(input)).rejects.toThrow('token output limit');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
});

test('pre-limit automatic checkpoints retain the original request layout across restart',async()=>{
  const {openDB}=require('idb');
  const legacyDb=await openDB('xhandle-scenario-resume',1,{
    upgrade(db) { db.createObjectStore('parts').createIndex('expires','expires'); },
  });
  const prior=new Set((await legacyDb.getAllKeys('parts')).map(k=>k[0]));
  legacyDb.close();
  const input={...automaticInput('synthetic-legacy-layout'),...largeInventory(180,'synthetic-legacy-layout')};
  input.operationalContexts=input.operationalContexts.slice(0,1);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockRejectedValueOnce(Error('Stopped'));
  await expect(run(input)).rejects.toThrow('Stopped');
  const db=await openDB('xhandle-scenario-resume');
  try {
    const keys=await db.getAllKeys('parts');
    const [key]=keys.filter(k=>!prior.has(k[0]) && k[1]===-1 && JSON.parse(k[0]).at(-1)===2);
    const value=await db.get('parts',key);
    const identity=JSON.parse(key[0]);
    identity[identity.length-1]=1;
    delete value.value.rowLimit;
    delete value.value.subdivisions;
    await db.delete('parts',key);
    await db.put('parts',value,[JSON.stringify(identity),-1]);
  } finally { db.close(); }
  fetchLLMResponse.mockReset().mockImplementation(completePart);
  const sheets=(await run(input)).generatedSheets;
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(JSON.parse(sheets['Scenario Audit'][1][1]).selection.ids).toHaveLength(180);
});

function pagedInput(id) {
  const input={...automaticInput(id),...largeInventory(1,id),confirmScenarioContinuation:jest.fn(()=>true)};
  input.operationalContexts=input.operationalContexts.slice(0,1);
  return input;
}

function respondSection(prompt) {
  const {guide,after}=JSON.parse(prompt.split('\n').at(-1));
  const draft=governedDraft(),action=draft.controlActions[0];
  if (!guide) {
    for (const key of keys) delete action[key];
    return JSON.stringify({...draft,links:[]});
  }
  if (guide==='NP' && after) action.NP.findings[0].unsafeAction='Omit the second update';
  return JSON.stringify({...action[guide],more:guide==='NP' && !after});
}

test('single-relationship output can span multiple pages with all seven guide decisions',async()=>{
  const input=pagedInput('synthetic-sections');
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementationOnce(truncatePart).mockImplementation(respondSection);
  const sheets=(await run(input)).generatedSheets;
  expect(input.confirmScenarioContinuation).toHaveBeenCalledTimes(2);
  expect(sheets['Guide Phrase Decisions']).toHaveLength(8);
  expect(sheets.Summary).toHaveLength(7);
  expect(JSON.stringify(sheets.Summary)).toContain('Omit the second update');
  expect(JSON.parse(sheets['Scenario Audit'][1][1]).selection.sections).toHaveLength(9);
});

test('declining additional pages saves no partial draft and a restart reuses completed sections',async()=>{
  const input=pagedInput('synthetic-section-resume');
  input.confirmScenarioContinuation.mockReturnValueOnce(true).mockReturnValueOnce(false);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementationOnce(truncatePart).mockImplementation(respondSection);
  await expect(run(input)).rejects.toThrow('before additional requests');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(10);
  expect(await getLatestCodeArchitectureHazardRun({projectId:input.projectId,repoId:'reports'})).toBeFalsy();
  fetchLLMResponse.mockClear();
  const sheets=(await run(input)).generatedSheets;
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(JSON.parse(sheets['Scenario Audit'][1][1]).selection.sections.filter(s=>s.reused)).toHaveLength(8);
});

test('a repeated finding cannot drive an endless sequence of paid pages',async()=>{
  const input=pagedInput('synthetic-repeat-pages');
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementationOnce(truncatePart).mockImplementation(prompt=>{
      const data=JSON.parse(prompt.split('\n').at(-1));
      return respondSection(JSON.stringify({...data,after:''}));
    });
  await expect(run(input)).rejects.toThrow('repeated finding');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(5);
});

test('approved recovery can continue past four splits without duplicating evidence',async()=>{
  const input={...pagedInput('synthetic-extended'),...largeInventory(8,'synthetic-extended')};
  input.operationalContexts=input.operationalContexts.slice(0,1);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementation(async (prompt,...args)=>{
      const {evidence}=JSON.parse(prompt.split('\n').at(-1));
      if (evidence.flatMap(row=>row[3]).length>1) return truncatePart(prompt,...args);
      return completePart(prompt);
    });
  const sheets=(await run(input)).generatedSheets;
  expect(input.confirmScenarioContinuation).toHaveBeenCalledTimes(1);
  const audit=sheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]));
  expect(audit.flatMap(r=>r.selection.ids).sort()).toEqual([2,3,4,5,6,7,8,9]);
  expect(sheets['Guide Phrase Decisions']).toHaveLength(113);
});

test('additional shared-plan retries shrink examples without cutting the analysis scope',async()=>{
  const input={...automaticInput('synthetic-small-plan'),confirmScenarioContinuation:jest.fn(()=>true)};
  fetchLLMResponse.mockReset().mockImplementationOnce(truncatePart).mockImplementationOnce(truncatePart)
    .mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(completePart);
  const sheets=(await run(input)).generatedSheets;
  const audit=JSON.parse(sheets['Scenario Audit'][1][1]);
  expect(audit.review.semantic.plan.stats.sampleIds).toHaveLength(2);
  expect(audit.selection.ids).toHaveLength(7);
  expect(input.confirmScenarioContinuation).toHaveBeenCalledTimes(1);
});

test('a truncated guide falls back to individual findings and rejects foreign citations',async()=>{
  const input=pagedInput('synthetic-finding-limit');
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementationOnce(truncatePart).mockImplementationOnce(respondSection)
    .mockImplementationOnce(truncatePart).mockImplementationOnce(prompt=>{
      expect(prompt).toContain('supply one finding.');
      const page=JSON.parse(respondSection(prompt));
      page.findings[0].sourceRowIds=[33];
      return JSON.stringify(page);
    });
  await expect(run(input)).rejects.toThrow('source references');
  expect(await getLatestCodeArchitectureHazardRun({projectId:input.projectId,repoId:'reports'})).toBeFalsy();
});

test('one synthetic relationship spans hundreds of complete sections beyond a single response',async()=>{
  const input=pagedInput('synthetic-many-pages');
  const pageCount=160;
  let emitted=0;
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementationOnce(truncatePart).mockImplementation(prompt=>{
      const data=JSON.parse(prompt.split('\n').at(-1));
      if (data.guide!=='NP') return respondSection(prompt);
      const page=governedDraft().controlActions[0].NP;
      const start=emitted;
      if (start) expect(data.after.unsafeAction).toBe('Omit update '+start);
      page.findings=Array.from({length:4},()=>({...page.findings[0],unsafeAction:'Omit update '+(++emitted)}));
      return JSON.stringify({...page,more:emitted<pageCount*4});
    });
  const sheets=(await run(input)).generatedSheets;
  const {selection}=JSON.parse(sheets['Scenario Audit'][1][1]);
  expect(selection.responseCharacters).toBeGreaterThan(200000);
  expect(selection.sections).toHaveLength(pageCount+7);
  expect(sheets.Summary).toHaveLength(pageCount*4+5);
  expect(sheets['Guide Phrase Decisions']).toHaveLength(8);
  expect(input.confirmScenarioContinuation).toHaveBeenCalledTimes(Math.ceil((pageCount+7)/8));
},30000);

test('cancelling a memory pause preserves the completed part for the next run',async()=>{
  const input=automaticInput('synthetic-pressure-restart');
  const text=JSON.stringify(compactDraft()),plan=JSON.stringify(candidatePlan());
  const controller=new AbortController(),previous=window.xhandleDesktop;
  let high=false,paused;
  try {
    window.xhandleDesktop={memoryPressure:()=>high};
    fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue(text);
    await expect(run({...input,signal:controller.signal,setProgress:progress=>{
      if(progress.statusLabel==='xHandle · Source mapping')high=true;
      if(progress.statusLabel==='xHandle · Memory pressure'){
        paused=progress;
        controller.abort();
      }
    }})).rejects.toHaveProperty('name','AbortError');
    expect(paused.progressLabel).toContain('1 checkpointed');
    expect(paused.progressLabel).toContain('System memory pressure');
    expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
    high=false;
    fetchLLMResponse.mockClear();
    const result=await run(input);
    expect(fetchLLMResponse).toHaveBeenCalledTimes(3);
    expect(result.generatedSheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]).local)).toEqual([true,false,false,false]);
  } finally {window.xhandleDesktop=previous;}
});

test('bounded parallel windows consume saved replies in order before requesting the next window',async()=>{
  const input=automaticInput('synthetic-windowed');
  input.scenarioConcurrency=4;
  input.operationalContexts=Array.from({length:19},(_,i)=>({id:'context-'+i,scenario:'Mode '+i,mode:'Auto'}));
  let processed=0;
  const seen=[];
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementation(async prompt=>{
      seen.push(processed);
      return completePart(prompt);
    });
  const result=await run({...input,setProgress:p=>{
    if(p.statusLabel==='xHandle · Source mapping')processed++;
  }});
  expect(seen).toEqual([0,...Array(8).fill(1),...Array(8).fill(9),17,17]);
  expect(result.generatedSheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]).context.id))
    .toEqual(input.operationalContexts.map(context=>context.id));
});

test.each([
  [{extraField:'Rejected fixture'},'unexpected field #1'],
  [{'Rejected fixture':'value'},'unexpected field #1'],
  [null,'expected an object'],
  [[],'expected an object'],
])('malformed finding %j gets a precise diagnostic and a literal-only retry',async(item,detail)=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const bad=compactDraft();
  bad.controlActions[0].NP.findings[0]=item;
  const text=JSON.stringify(bad);
  expect(()=>parseScenarioRecords(text,new Set([2]),6,true,true))
    .toThrow('invalid analysis.controlActions[0].NP.findings[0] ('+detail+')');
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockResolvedValueOnce(text).mockResolvedValue(JSON.stringify(compactDraft()));
  const result=await run(automaticInput('synthetic-finding-retry'));
  expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
  const prompt=fetchLLMResponse.mock.calls[2][0];
  expect(prompt).toContain('exactly the required keys from $defs.finding');
  expect(prompt).not.toMatch(/Rejected fixture|extraField|"shared":|"ref":/);
  expect(result.generatedSheets['Guide Phrase Decisions']).toHaveLength(57);
});

test('baseline expansion uses the same delimiter repairs as finding validation',async()=>{
  const input={...automaticInput('synthetic-base-delimiters'),crossScenarioReuse:true};
  const reply=JSON.stringify(referenceDraft()).replace('},{"controller"', '}},{"controller"');
  expect(()=>JSON.parse(reply)).toThrow();
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockResolvedValueOnce(JSON.stringify(compactDraft())).mockResolvedValue(reply);
  const result=await run(input);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(5);
  for (const row of result.generatedSheets['Scenario Audit'].slice(2)) {
    const part=JSON.parse(row[1]);
    expect(part.selection.baselineReuse.reply).toEqual(reply);
    expect(part.review.delimiterCorrections).toHaveLength(1);
    expect(part.analysis.records[0].unsafeAction).toBe('Display NP');
  }
});

test('unoffered base triggers full regeneration without guessing a source',async()=>{
  const input={...automaticInput('synthetic-unoffered-base'),crossScenarioReuse:false};
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockResolvedValueOnce(JSON.stringify(referenceDraft())).mockResolvedValue(JSON.stringify(compactDraft()));
  await run(input);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
  const retry=fetchLLMResponse.mock.calls[2][0];
  expect(retry).toContain('Never emit base. Provide u');
  expect(retry).not.toMatch(/baseline=|"base":/);
});

describe('release review',()=>{
  const parse=text=>require('./scenarioStpaRecords').parseScenarioRecords(text,new Set([2]),6,true,true);
  test.each(['"u"','"\\u0075"'])('rejects duplicate finding keys including escaped spellings %s',key=>{
    const text=JSON.stringify(compactDraft()).replace('"u":',key+':"Contradiction","u":');
    expect(()=>parse(text)).toThrow(/malformed JSON|duplicate/i);
  });
  test('prevents baseline expansion from erasing a duplicate reference',()=>{
    const {readJson}=require('./scenarioStpaEvidence');
    expect(()=>readJson('{"f":[{"base":2,"base":1}]}')).toThrow(/duplicate/i);
  });
  test('does not reflect unknown identifier text in diagnostics',()=>{
    const draft=compactDraft();
    draft.controlActions[1].ORDER.findings[0].SyntheticPrivateIdentifier='example';
    expect(()=>parse(JSON.stringify(draft))).toThrow(/unexpected field #\d+/);
  });
  test('revalidates rejected pending parts on recovery',async()=>{
    const input=automaticInput('synthetic-repeat-pending');
    const valid=JSON.stringify(compactDraft());
    let saved;
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
      .mockResolvedValueOnce(valid).mockResolvedValue('{');
    await expect(run({...input,onScenarioRecovery:r=>{saved=r;}})).rejects.toThrow(/malformed JSON/);
    expect(saved.pending.length).toBeGreaterThan(0);
    saved.pending[0].selection.rejectedAttempt={reason:'malformed JSON'};
    fetchLLMResponse.mockReset().mockResolvedValue(valid);
    const result=await run({...input,scenarioRecovery:{...saved,regenerateLast:true}});
    expect(result.generatedSheets['Scenario Audit']).toHaveLength(5);
    expect(fetchLLMResponse).toHaveBeenCalledTimes(3);
  });
});

test('release review regenerates only obsolete durable replies after a validator change',async()=>{
  const input=automaticInput('synthetic-stale-parser');
  const original=await require('./scenarioStpaResume').openScenarioResume([]);
  original.close();
  const store=await require('idb').openDB('xhandle-scenario-resume',1);
  const previous=new Set((await store.getAllKeys('parts')).map(k=>k[0]));
  store.close();
  const valid=JSON.stringify(compactDraft());
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockResolvedValueOnce(valid).mockRejectedValue(Error('Offline'));
  await expect(run(input)).rejects.toThrow('Offline');
  const db=await require('idb').openDB('xhandle-scenario-resume',1);
  try {
    const keys=await db.getAllKeys('parts');
    const key=keys.find(k=>!previous.has(k[0]) && k[1]===0 && k.length===2);
    const entry=await db.get('parts',key);
    // Earlier parsers accepted duplicate keys. The saved bytes and digest agree.
    entry.value.text=valid.replace('"u":','"u":"Superseded","u":');
    entry.value.digest=require('hash.js').sha256().update(entry.value.text).digest('hex');
    await db.put('parts',entry,key);
  } finally {db.close();}
  fetchLLMResponse.mockReset().mockResolvedValue(valid);
  const result=await run(input);
  expect(result.generatedSheets['Scenario Audit']).toHaveLength(5);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(4);
});

test('release review handles independent faults, an interrupted window and ordered restart',async()=>{
  const input={...automaticInput('synthetic-fault-window'),scenarioConcurrency:4,
    operationalContexts:Array.from({length:36},(_,i)=>({id:'sample-'+i,scenario:'Sample '+i,mode:'Auto'}))};
  const calls=new Map();
  let offline=true;
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementation(async prompt=>{
      const id=JSON.parse(prompt.split('\n').at(-1)).context.id;
      const n=(calls.get(id)||0)+1;
      calls.set(id,n);
      if(offline && id==='sample-18')throw Error('Offline');
      const reply=completePart(prompt);
      if(n===1 && id==='sample-2')return reply.replace('"u":','"u":"Conflict","u":');
      if(n===1 && id==='sample-7')return reply.replace('"u":','"base":1,"u":');
      if(n===1 && id==='sample-12')return '{';
      return reply;
    });
  await expect(run(input)).rejects.toThrow('Offline');
  offline=false;
  const result=await run(input);
  expect(result.generatedSheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]).context.id))
    .toEqual(input.operationalContexts.map(c=>c.id));
  expect([...calls.values()].reduce((a,b)=>a+b,0)).toBe(40);
  expect(Math.max(...calls.values())).toBe(2);
},30000);

test('release review keeps arbitrary catalog values out of errors',()=>{
  const draft=fullDraft();
  draft.controlActions[0].NP.findings[0].hazardIds=['SyntheticPrivateLabel'];
  const parse=()=>require('./scenarioStpaRecords').parseScenarioRecords(JSON.stringify(draft),new Set([2]),6);
  expect(parse).toThrow('undeclared H ID');
  expect(parse).not.toThrow(/SyntheticPrivateLabel/);
});

test.each([1,24])('release review replays identical malformed findings across %i source rows',async count=>{
  const input={...automaticInput('synthetic-shape-'+count),...largeInventory(count,'synthetic-shape-'+count)};
  const draft=compactDraft();
  draft.controlActions[1].ORDER.findings[0].base=1;
  const bad=JSON.stringify(draft);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockResolvedValueOnce(bad).mockResolvedValue(JSON.stringify(compactDraft()));
  const saved=await run(input);
  expect(fetchLLMResponse.mock.calls[2][0]).toContain('Never emit base');
  expect(saved.generatedSheets['Guide Phrase Decisions']).toHaveLength(57);
});

test('release review excludes partial literals from the baseline schema',async()=>{
  const input={...automaticInput('synthetic-exclusive-base'),crossScenarioReuse:true};
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockResolvedValue(JSON.stringify(compactDraft()));
  await run(input);
  const prompt=fetchLLMResponse.mock.calls.find(([body])=>body.includes('baseline='))[0];
  const line=prompt.split('\n').at(-2);
  const schema=JSON.parse(line.slice(line.indexOf('{"type":"object"')));
  const finding=schema.$defs.finding;
  const valid=new (require('ajv'))().compile(finding);
  const common={c:'Mode',p:'Cause',v:'Verify',s:[2],h:[1],g:finding.properties.g.enum[0],
    b:'Reason',t:finding.properties.t.enum[0]};
  const fields={u:'Action',d:'Constraint',a:'Allocation'};
  expect(valid({...common,...fields})).toBe(true);
  expect(valid({...common,base:1})).toBe(true);
  for(const key of Object.keys(fields))expect(valid({...common,base:1,[key]:fields[key]})).toBe(false);
});

test('release review accepts validated baseline checkpoints generated before mutually exclusive fields',async()=>{
  const input={...automaticInput('synthetic-old-wire'),crossScenarioReuse:true};
  const valid=JSON.stringify(compactDraft());
  const hash=text=>require('hash.js').sha256().update(text).digest('hex');
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockResolvedValueOnce(valid).mockResolvedValueOnce(JSON.stringify(referenceDraft())).mockRejectedValue(Error('Offline'));
  await expect(run(input)).rejects.toThrow('Offline');
  const prompt=fetchLLMResponse.mock.calls[2][0];
  const lines=prompt.split('\n');
  const line=lines.at(-2);
  const start=line.indexOf('{"type":"object"');
  const wire=JSON.parse(line.slice(start));
  delete wire.$defs.finding.oneOf[1].not;
  lines[lines.length-2]=line.slice(0,start)+JSON.stringify(wire);
  const oldHash=hash(lines.join('\n'));
  expect(oldHash).not.toBe(hash(prompt));
  const db=await require('idb').openDB('xhandle-scenario-resume',1);
  let replaced=false;
  try {
    for(const key of await db.getAllKeys('parts')) {
      const saved=await db.get('parts',key);
      if(saved.value?.selection?.promptHash!==hash(prompt))continue;
      saved.value.selection.promptHash=oldHash;
      await db.put('parts',saved,key);
      replaced=true;
    }
  } finally {db.close();}
  expect(replaced).toBe(true);
  fetchLLMResponse.mockReset().mockResolvedValue(valid);
  const result=await run(input);
  const second=JSON.parse(result.generatedSheets['Scenario Audit'][2][1]);
  expect(second.local).toBe(true);
  expect(second.selection.baselineReuse.sources).toEqual([[1,'OS-01',1]]);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  // An unchanged incremental run after recovery must also reuse the old wire entry.
  fetchLLMResponse.mockClear();
  const repeated=await run({...input,incremental:true,previousRun:result});
  expect(fetchLLMResponse).not.toHaveBeenCalled();
  expect(JSON.parse(repeated.generatedSheets['Scenario Audit'][2][1]).selection.baselineReuse.sources)
    .toEqual([[1,'OS-01',1]]);
  // A different prior prompt must still invalidate that part alone.
  const priorRow=result.generatedSheets['Scenario Audit'][2];
  second.selection.promptHash=hash('different synthetic prompt');
  priorRow[1]=JSON.stringify(second);
  await run({...input,incremental:true,previousRun:result});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
});

test('a tight evidence budget restores the full older prompt before selecting details',async()=>{
  const input={...automaticInput('synthetic-tight-baseline'),crossScenarioReuse:true};
  for(const row of input.cbaRows)row.controlActionDetails='Synthetic status data. '.repeat(1200);
  const baselines=require('./scenarioStpaBaseline');
  const offer=baselines.baselineFor;
  const old=jest.spyOn(baselines,'baselineFor').mockImplementation((...args)=>{
    const result=offer(...args);
    return result && {...result,legacySchema:true};
  });
  // Model a dense evidence directory with one entry per 64 bytes of spare room.
  const detail=jest.spyOn(require('./semanticStpa'),'focusDetail').mockImplementation((_routes,_visible,room)=>{
    const entries=Math.floor((room-64)/64);
    return {ids:[entries],prefix:'scenarioEvidenceByRelationshipId='+JSON.stringify('x'.repeat(64*entries))+'\n'};
  });
  const valid=JSON.stringify(compactDraft());
  try {
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
      .mockResolvedValueOnce(valid).mockResolvedValueOnce(JSON.stringify(referenceDraft())).mockRejectedValue(Error('Offline'));
    await expect(run(input)).rejects.toThrow('Offline');
    expect(fetchLLMResponse.mock.calls[2][0]).toContain('scenarioEvidenceByRelationshipId=');
    old.mockRestore();
    fetchLLMResponse.mockReset().mockResolvedValue(valid);
    const result=await run(input);
    const second=JSON.parse(result.generatedSheets['Scenario Audit'][2][1]);
    expect(second.local).toBe(true);
    expect(second.selection.baselineReuse.sources).toEqual([[1,'OS-01',1]]);
    expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
    fetchLLMResponse.mockClear();
    await run({...input,incremental:true,previousRun:result});
    expect(fetchLLMResponse).not.toHaveBeenCalled();
  } finally {old.mockRestore();detail.mockRestore();}
});

describe('nested finding recovery',()=>{
  const {parseScenarioRecords}=require('./scenarioStpaRecords');
  const {validationFeedback}=require('./scenarioStpaRepair');
  function failure(draft) {
    try { parseScenarioRecords(JSON.stringify(draft),new Set([2]),6,true,true); }
    catch(error){return error;}
    throw Error('Unexpectedly accepted invalid finding');
  }
  function shortDraft(){
    const draft=compactDraft();
    const action=draft.controlActions[0];
    action.SHORT={a:true,r:'Duration affects delivery',f:[{...action.NP.findings[0],u:'Display ended prematurely'}]};
    return draft;
  }
  test.each([undefined,null,17,'17',[],[0],[-1],[17,1.2],[17,'17'],[99]].map(value=>[value]))(
    'rejects invalid SHORT hazard numbers %j with specific feedback',value=>{
      const draft=shortDraft();
      draft.controlActions[0].SHORT.f[0].h=value;
      const error=failure(draft);
      expect(error.message).toContain('analysis.controlActions[0].SHORT.findings[0].hazardNumbers');
      expect(validationFeedback(error)).toBe('invalid finding hazards');
    });
  test.each(keys)('routes nested fields for a later %s finding and preserves citation handling',key=>{
    const draft=compactDraft(),action=draft.controlActions[1];
    const f={...action.NP.findings[0]};
    action[key]={applicable:true,rationale:'Synthetic check',findings:[{...f},f]};
    f.verificationType='Invalid option';
    expect(validationFeedback(failure(draft))).toBe('invalid classification');
    f.verificationType='Characterization';
    f.sourceRowIds=[2,'bad'];
    expect(validationFeedback(failure(draft))).toBe('invalid evidence');
    f.sourceRowIds=[2];
    delete f.h;
    f.hazardNumbers=[17,'bad'];
    const error=failure(draft);
    expect(error.message).toContain(key+'.findings[1].hazardNumbers[1]');
    expect(validationFeedback(error)).toBe('invalid finding hazards');
  });
  test('regenerates SHORT with declared numeric links and never forwards rejected text',async()=>{
    const draft=shortDraft(),valid=JSON.stringify(draft);
    draft.controlActions[0].SHORT.f[0].h='Rejected fixture';
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
      .mockResolvedValueOnce(JSON.stringify(draft)).mockResolvedValue(valid);
    const result=await run(automaticInput('synthetic-short-retry'));
    expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
    const retry=fetchLLMResponse.mock.calls[2][0];
    expect(retry).toContain('nonempty array of positive integers');
    expect(retry).not.toMatch(/Rejected fixture|baseline=|"shared":|"base":/);
    const part=JSON.parse(result.generatedSheets['Scenario Audit'][1][1]);
    expect(part.analysis.records.find(r=>r.guide==='SHORT').hazardIds).toEqual(['H-17']);
  });
  test('exhausted SHORT retry pauses safely and resumes only the failed part',async()=>{
    const input=automaticInput('synthetic-short-recovery');
    const draft=shortDraft(),valid=JSON.stringify(draft);
    delete draft.controlActions[0].SHORT.f[0].h;
    const bad=JSON.stringify(draft);
    let checkpoint;
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
      .mockResolvedValueOnce(valid).mockImplementation(async prompt=>prompt.includes('Midday') ? bad : valid);
    await expect(run({...input,onScenarioRecovery:value=>{checkpoint=value;}})).rejects.toThrow('hazardNumbers (missing required array)');
    expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
    expect(checkpoint.index).toBe(1);
    expect(checkpoint.pending).toHaveLength(2);
    expect(await getLatestCodeArchitectureHazardRun({projectId:input.projectId,repoId:input.repoMeta.repoId})).toBeFalsy();
    fetchLLMResponse.mockReset().mockResolvedValue(valid);
    const result=await run({...input,scenarioRecovery:{...checkpoint,regenerateLast:true}});
    expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
    expect(fetchLLMResponse.mock.calls[0][0]).toContain('nonempty array of positive integers');
    expect(result.generatedSheets['Scenario Audit']).toHaveLength(5);
  });
});

test.each([4,16])('wire instructions agree with finding schema at concurrency %i',async scenarioConcurrency=>{
  const input={...automaticInput('synthetic-wire-'+scenarioConcurrency),crossScenarioReuse:true,scenarioConcurrency};
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockResolvedValue(JSON.stringify(compactDraft()));
  const result=await run(input);
  expect(JSON.parse(result.generatedSheets['Scenario Audit'][1][1]).selection.concurrency).toBe(scenarioConcurrency);
  const prompts=fetchLLMResponse.mock.calls.slice(1).map(([body])=>body);
  expect(prompts).toHaveLength(4);
  expect(prompts.some(body=>body.includes('baseline='))).toBe(true);
  for(const body of prompts) {
    const line=body.split('\n').at(-2);
    const wire=JSON.parse(line.slice(line.indexOf('{"type":"object"')));
    expect(wire.properties.shared).toBeUndefined();
    expect(wire.$defs.finding.required).toEqual(expect.arrayContaining(['h','s']));
    expect(body).toContain('h is a nonempty array');
    expect(body).not.toMatch(/in hazardNumbers|using hazardNumbers|in sourceRowIds|use findings:|matching one-based entry/);
    expect(body).toContain(body.includes('baseline=')?'Never mix base':'Never emit base');
  }
});

test('malformed shared tables get literal recovery',()=>{
  expect(require('./scenarioStpaRepair').validationFeedback(new Error('Semantic STPA validation failed: invalid shared text')))
    .toBe('invalid shared reference');
});

test('literal requests restore old shared and baseline checkpoints without repeating valid calls',async()=>{
  const requests=require('./scenarioStpaRequests');
  const original=requests.scenarioRequests;
  const old=jest.spyOn(requests,'scenarioRequests').mockImplementation(async options=>{
    const parts=await original(options);
    return parts.map(job=>({...job,prompt:(scenario,feedback,baseline)=>job.prompt(scenario,feedback,baseline,false)}));
  });
  const input={...automaticInput('synthetic-previous-shared'),crossScenarioReuse:true};
  const draft=compactDraft(),finding=draft.controlActions[0].NP.findings[0];
  draft.shared=[['d',finding.derivedConstraint]];
  delete finding.derivedConstraint;
  finding.d={ref:1};
  try {
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
      .mockResolvedValueOnce(JSON.stringify(draft)).mockResolvedValueOnce(JSON.stringify(referenceDraft()))
      .mockRejectedValue(Error('Offline'));
    await expect(run(input)).rejects.toThrow('Offline');
    expect(fetchLLMResponse.mock.calls[1][0]).toContain('matching one-based entry');
  } finally {old.mockRestore();}
  fetchLLMResponse.mockReset().mockResolvedValue(JSON.stringify(compactDraft()));
  const result=await run(input);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  const parts=result.generatedSheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]));
  expect(parts.map(part=>part.local)).toEqual([true,true,false,false]);
  expect(parts[1].selection.baselineReuse.sources).toEqual([[1,'OS-01',1]]);
  expect(fetchLLMResponse.mock.calls[0][0]).not.toContain('matching one-based entry');
});

test('healthy automatic recovery preserves normal request count and concurrency',async()=>{
  const plan=JSON.stringify(candidatePlan()),text=JSON.stringify(compactDraft());
  const times=[];
  for(let i=0;i<(process.env.STPA_TIMING ? 24 : 1);i++) {
    const input={...automaticInput('synthetic-healthy-'+i),scenarioConcurrency:16,crossScenarioReuse:true,confirmScenarioContinuation:jest.fn()};
    fetchLLMResponse.mockReset().mockResolvedValueOnce(plan).mockResolvedValue(text);
    const start=performance.now();
    const result=await run(input);
    times.push(performance.now()-start);
    expect(fetchLLMResponse).toHaveBeenCalledTimes(5);
    expect(input.confirmScenarioContinuation).not.toHaveBeenCalled();
    expect(JSON.parse(result.generatedSheets['Scenario Audit'][1][1]).selection.concurrency).toBe(16);
  }
  if(process.env.STPA_TIMING) console.log('Healthy timings',JSON.stringify(times));
});

describe('bounded automatic escalation',()=>{
  test('an invalid parallel response and failed correction split only the rejected evidence',async()=>{
    const input={...automaticInput('synthetic-validation-subdivision'),confirmScenarioContinuation:jest.fn(()=>false)};
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(prompt=>{
      const data=JSON.parse(prompt.split('\n').at(-1));
      if(data.context.scenario==='Midday' && !data.subpart) return '{}';
      return completePart(prompt);
    });
    const result=await run(input);
    const parts=result.generatedSheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]));
    expect(parts.map(r=>r.context.scenario)).toEqual(['Morning','Midday','Midday','Evening','Overnight']);
    expect(parts.slice(1,3).flatMap(r=>r.selection.ids).sort()).toEqual([2,3,4,5,6,7,8]);
    expect(fetchLLMResponse).toHaveBeenCalledTimes(8);
    expect(input.confirmScenarioContinuation).not.toHaveBeenCalled();
  });
  test('repeated invalid single-row responses escalate to validated guide sections',async()=>{
    const input=pagedInput('synthetic-validation-sections');
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
      .mockResolvedValueOnce('{').mockResolvedValueOnce('{}').mockImplementation(respondSection);
    const result=await run(input);
    expect(JSON.parse(result.generatedSheets['Scenario Audit'][1][1]).selection.sections).toHaveLength(9);
    expect(input.confirmScenarioContinuation).toHaveBeenCalledTimes(2);
  });
  test('a provider timeout is retried inside the existing allowance',async()=>{
    const input=automaticInput('synthetic-timeout-retry');
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
      .mockRejectedValueOnce(Object.assign(Error('Timed out'),{name:'TimeoutError'})).mockImplementation(completePart);
    const result=await run(input);
    expect(fetchLLMResponse).toHaveBeenCalledTimes(6);
    expect(JSON.parse(result.generatedSheets['Scenario Audit'][1][1]).selection.transportRetries).toBe(1);
  });
  test.each([401,403,429])('HTTP %i stops without another call',async status=>{
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
      .mockRejectedValue(Object.assign(Error('Rejected'),{status}));
    await expect(run(pagedInput('synthetic-stop-'+status))).rejects.toThrow('Rejected');
    expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  });
  test('persistent planning outage uses one shared retry and stops',async()=>{
    fetchLLMResponse.mockReset().mockRejectedValue(Object.assign(Error('Unavailable'),{status:503}));
    await expect(run(automaticInput('synthetic-plan-outage'))).rejects.toThrow('Unavailable');
    expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  });
});

test('validation recovery releases the worker pool for subsequent independent scenarios',async()=>{
  const input={...automaticInput('synthetic-worker-recovery'),scenarioConcurrency:4,confirmScenarioContinuation:jest.fn(),
    operationalContexts:Array.from({length:15},(_,i)=>({id:'a'+i,scenario:'Mode '+i,mode:'Reporting'}))};
  let active=0,peak=0;
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(async prompt=>{
    const data=JSON.parse(prompt.split('\n').at(-1));
    if(data.context.scenario==='Mode 1' && !data.subpart) return '{';
    if(Number(data.context.scenario.split(' ')[1])>=9) {
      peak=Math.max(peak,++active);
      await new Promise(resolve=>setTimeout(resolve,12));
      active--;
    }
    return completePart(prompt);
  });
  await run(input);
  expect(peak).toBeGreaterThan(1);
});

test('malformed guide page is retried independently without resending completed sections',async()=>{
  const input=pagedInput('synthetic-guide-json');
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementationOnce(truncatePart)
    .mockImplementationOnce(respondSection).mockResolvedValueOnce('{').mockImplementation(respondSection);
  const result=await run(input);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(12);
  const sections=JSON.parse(result.generatedSheets['Scenario Audit'][1][1]).selection.sections;
  expect(sections).toHaveLength(9);
  expect(sections[1].retried).toBe(true);
});

test('stop interrupts automatic provider backoff before another call',async()=>{
  const controller=new AbortController();
  const input=automaticInput('synthetic-stop-retry');
  fetchLLMResponse.mockReset().mockRejectedValue(Object.assign(Error('Disconnected'),{name:'NetworkError'}));
  await expect(run({...input,signal:controller.signal,setProgress:progress=>{
    if(progress.message.includes('Temporary provider failure'))controller.abort();
  }})).rejects.toHaveProperty('name','AbortError');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
});

test('a model context limit never publishes a partial reply and resumes both smaller parts',async()=>{
  const input={...automaticInput('synthetic-context-limit'),confirmScenarioContinuation:jest.fn()};
  input.operationalContexts=input.operationalContexts.slice(0,1);
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
    .mockImplementationOnce(async(prompt,b,c,d,options)=>{
      options.onResponseMetadata({finishReason:'model_context_window_exceeded'});
      return completePart(prompt);
    }).mockImplementationOnce(completePart).mockRejectedValueOnce(Error('Stopped'));
  await expect(run(input)).rejects.toThrow('Stopped');
  fetchLLMResponse.mockReset().mockImplementation(completePart);
  const result=await run(input);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  const parts=result.generatedSheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]));
  expect(parts.map(p=>p.local)).toEqual([true,false]);
  expect(parts.flatMap(p=>p.selection.ids).sort()).toEqual([2,3,4,5,6,7,8]);
});

test('two invalid siblings retain their validation failures when the first split shifts later jobs',async()=>{
  const input={...automaticInput('synthetic-sibling-recovery'),scenarioConcurrency:4,confirmScenarioContinuation:jest.fn(()=>false)};
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(prompt=>{
    const data=JSON.parse(prompt.split('\n').at(-1));
    if(['Midday','Evening'].includes(data.context.scenario) && !data.subpart)return '{}';
    return completePart(prompt);
  });
  const result=await run(input);
  const parts=result.generatedSheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]));
  expect(parts.map(r=>r.context.scenario)).toEqual(['Morning','Midday','Midday','Evening','Evening','Overnight']);
  for(const start of [1,3])expect(parts.slice(start,start+2).flatMap(r=>r.selection.ids).sort()).toEqual([2,3,4,5,6,7,8]);
  expect(input.confirmScenarioContinuation).not.toHaveBeenCalled();
});

test('split requests retain specific guide feedback across restart for one 48-row scope',async()=>{
  const id='synthetic-guide-split-resume';
  const input={...automaticInput(id),...largeInventory(48,id),operationalContexts:[],
    confirmScenarioContinuation:jest.fn(()=>false)};
  const bad=compactDraft();
  delete bad.controlActions[0].LATE;
  const messages=[];
  input.setProgress=p=>messages.push(p.message);
  const instruction='Include NP, P, EARLY, LATE, ORDER, SHORT and LONG';
  const children=[];
  let interrupt=true;
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(prompt=>{
    const data=JSON.parse(prompt.split('\n').at(-1));
    if (!data.subpart) return JSON.stringify(bad);
    expect(data.checklist.responseStyle).toContain(instruction);
    children.push(data.subpart);
    if (interrupt && data.subpart==='B') throw Error('Synthetic interruption');
    return completePart(prompt);
  });
  await expect(run(input)).rejects.toThrow('Synthetic interruption');
  expect(messages.some(m=>m?.includes('Validation failed: incomplete guide decisions'))).toBe(true);
  interrupt=false;
  const result=await run(input);
  expect(children).toEqual(['A','B','B']);
  const parts=result.generatedSheets['Scenario Audit'].slice(1).map(row=>JSON.parse(row[1]));
  expect(parts.flatMap(p=>p.selection.ids).sort((a,b)=>a-b)).toEqual(Array.from({length:48},(_,i)=>i+2));
  expect(parts[0].local).toBe(true);
  expect(input.confirmScenarioContinuation).not.toHaveBeenCalled();
});

test('repeated invalid hazards disclose the reason before extra calls without publishing',async()=>{
  const id='synthetic-hazard-split';
  const input={...automaticInput(id),...largeInventory(48,id),operationalContexts:[],
    confirmScenarioContinuation:jest.fn(()=>false)};
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(prompt=>{
    const draft=JSON.parse(completePart(prompt));
    draft.controlActions[0].NP.findings[0].h=[999];
    return JSON.stringify(draft);
  });
  await expect(run(input)).rejects.toThrow('additional requests');
  expect(input.confirmScenarioContinuation).toHaveBeenCalledWith({calls:8,reason:'invalid finding hazards at analysis.controlActions[0].NP.findings[0].hazardNumbers[0] (undeclared H ID)'});
  expect(fetchLLMResponse.mock.calls.slice(2).every(([p])=>p.includes('Every finding must include h'))).toBe(true);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(7);
});

test('a healthy small generic scope completes in one assessment without subdivisions',async()=>{
  const id='synthetic-small-generic';
  const input={...automaticInput(id),...largeInventory(48,id),operationalContexts:[],
    confirmScenarioContinuation:jest.fn(()=>false)};
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(completePart);
  const result=await run(input);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  expect(fetchLLMResponse.mock.calls[1][0]).toContain('Decision a is a boolean');
  expect(result.generatedSheets['Guide Phrase Decisions']).toHaveLength(15);
  expect(input.confirmScenarioContinuation).not.toHaveBeenCalled();
});

describe('safe recovery diagnostics',()=>{
  const parse=text=>require('./scenarioStpaRecords').parseScenarioRecords(text,new Set([2]),6,true,true);
  const {validationFeedback}=require('./scenarioStpaRepair');
  function failure(text) {
    try { parse(text); } catch(error) { return error; }
    throw Error('Expected rejection');
  }
  test('distinguishes duplicate keys from syntax errors without echoing response text',()=>{
    const text=JSON.stringify(compactDraft());
    const duplicate=text.replace('"u":','"\\u0075":"SyntheticSecret","u":');
    const err=failure(duplicate);
    expect(validationFeedback(err)).toBe('duplicate JSON field');
    expect(err.message).not.toContain('SyntheticSecret');
    expect(validationFeedback(failure(text.slice(0,-1)))).toBe('malformed JSON');
  });
  test('rejects unknown action fields without copying model keys or values to the diagnostic',()=>{
    const draft=compactDraft();
    draft.controlActions[0].SyntheticPrivateKey='SyntheticPrivateValue';
    const err=failure(JSON.stringify(draft));
    const diagnostic=require('./scenarioStpaRepair').validationDiagnostic(err);
    expect(diagnostic).toMatch(/^invalid action header at analysis.controlActions\[0\] \(unexpected field #\d+\)$/);
    expect(diagnostic).not.toContain('SyntheticPrivate');
  });
  test('checks every field after a logged trailing comma correction without changing quoted content',()=>{
    const draft=compactDraft();
    draft.scenario.boundary='Quoted punctuation ,] and ,} stays literal.';
    const text=JSON.stringify(draft);
    const corrected=parse(text.slice(0,-1)+', }');
    expect(corrected.plan.contract).toEqual(parse(text).plan.contract);
    expect(corrected.plan.delimiterCorrections).toEqual([{offset:text.length-1,from:',',to:''}]);
    expect(()=>parse(text.slice(0,-1)+',,}')).toThrow();
    expect(()=>parse(text.replace('"links":[','"links":[,') )).toThrow();
    expect(()=>parse(text.replace('"u":','"u":"ambiguous","u":').slice(0,-1)+',}')).toThrow();
  });
  test('keeps the scenario shape through alternating header and JSON failures',async()=>{
    const id='synthetic-alternating-format';
    const input={...automaticInput(id),...largeInventory(48,id),operationalContexts:[],
      confirmScenarioContinuation:jest.fn(()=>false)};
    let attempt=0;
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
      .mockImplementation(prompt=>{
        if (++attempt%2===0) return '{';
        const draft=JSON.parse(completePart(prompt));
        draft.scenario.extra='Synthetic detail';
        return JSON.stringify(draft);
      });
    await expect(run(input)).rejects.toThrow('additional requests');
    expect(fetchLLMResponse).toHaveBeenCalledTimes(7);
    for(const [prompt] of fetchLLMResponse.mock.calls.slice(1)) {
      expect(prompt).toContain('exactly three scenario fields');
      const header=JSON.parse(prompt.split('\n').at(-2)).properties.scenario;
      expect(header.required).toEqual(['title','context','boundary']);
      expect(header.additionalProperties).toBe(false);
    }
  });
  test('a syntax retry retains compact guidance and identifies a later action failure before spending more',async()=>{
    const id='synthetic-contract-recovery';
    const input={...automaticInput(id),...largeInventory(48,id),operationalContexts:[],
      confirmScenarioContinuation:jest.fn(()=>false)};
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan()))
      .mockResolvedValueOnce('{').mockImplementation(prompt=>{
        const draft=JSON.parse(completePart(prompt));
        delete draft.controlActions[0].boundaryReviewNote;
        return JSON.stringify(draft);
      });
    await expect(run(input)).rejects.toThrow('additional requests');
    const retry=fetchLLMResponse.mock.calls[2][0];
    const wire=JSON.parse(retry.split('\n').at(-2));
    expect(wire.properties.links.items.prefixItems[2].enum).toEqual(['input','decision','execution','feedback']);
    expect(wire.properties.controlActions.minItems).toBe(1);
    expect(retry).toContain('Decision a is a boolean');
    for(const [prompt] of fetchLLMResponse.mock.calls.slice(1)) {
      expect(prompt).toContain('scenario.boundary');
      expect(prompt).toContain('no trailing commas');
      expect(prompt).toContain('boundaryReviewNote must be boolean');
    }
    expect(JSON.parse(retry.split('\n').at(-1)).checklist.responseStyle).toContain('soft target');
    expect(input.confirmScenarioContinuation).toHaveBeenCalledWith({calls:8,
      reason:expect.stringContaining('analysis.controlActions[0].boundaryReviewNote')});
    expect(fetchLLMResponse.mock.calls.slice(3).every(([p])=>p.includes('boundaryReviewNote must be boolean'))).toBe(true);
    expect(fetchLLMResponse).toHaveBeenCalledTimes(7);
  });
});

test('an exhausted split tree with no usable replies can restart at the full scope only after confirmation',async()=>{
  const id='synthetic-empty-checkpoint';
  const input={...automaticInput(id),...largeInventory(48,id),operationalContexts:[],
    confirmScenarioContinuation:jest.fn(()=>false)};
  fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockResolvedValue('{');
  await expect(run(input)).rejects.toThrow('additional requests');
  fetchLLMResponse.mockReset();
  input.confirmScenarioReuse.mockReturnValue(false);
  await expect(run(input)).rejects.toThrow('checkpoint was kept');
  expect(input.confirmScenarioReuse).toHaveBeenCalledWith({emptyExhaustedPlan:true,parts:5});
  expect(fetchLLMResponse).not.toHaveBeenCalled();
  input.confirmScenarioReuse.mockReturnValue('fresh');
  fetchLLMResponse.mockResolvedValueOnce(JSON.stringify(candidatePlan())).mockImplementation(completePart);
  const result=await run(input);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  const audit=JSON.parse(result.generatedSheets['Scenario Audit'][1][1]);
  expect(audit.selection.ids).toHaveLength(48);
  expect(audit.selection.subpart).toBeUndefined();
});

test('Opus constrains planning and assessment separately and leaves endpoint repair independent',async()=>{
  const settings={'xhandle.aiProvider.active':'anthropic','xhandle.aiProviderModel.anthropic':'claude-opus-5'};
  const previous=Object.keys(settings).map(k=>[k,localStorage.getItem(k)]);
  try {
    for(const [k,v] of Object.entries(settings)) localStorage.setItem(k,v);
    const input=automaticInput('synthetic-structured');
    const draft=compactDraft();
    draft.links[0][0]=9;
    fetchLLMResponse.mockReset().mockResolvedValueOnce(JSON.stringify({
      groups:[{controller:'Writer',process:'Display',outcome:'Publish',state:'Age',feedback:'Acknowledgement',limitation:'Binding unknown',sampleIds:[2]}],
      losses:[{description:'Missing report',hazards:[{state:'No reading',constraint:'Report status'}]}],links:[],
    }))
      .mockResolvedValueOnce(JSON.stringify(draft)).mockResolvedValueOnce('{"positions":[2]}')
      .mockResolvedValue(JSON.stringify(compactDraft()));
    await run(input);
    const [plan,full,repair]=fetchLLMResponse.mock.calls.map(call=>call[4].scenarioSchema);
    expect(plan.properties.groups.items.properties.sampleIds.items.enum).toContain(2);
    expect(fetchLLMResponse.mock.calls[0][0]).toContain('specified named fields');
    expect(plan.properties.scenario).toBeUndefined();
    expect(repair).toBeUndefined();
    expect(full.properties.scenario.additionalProperties).toBe(false);
    expect(full.properties.scenario.required).toEqual(['title','context','boundary']);
    expect(full.$defs.decision.required).toEqual(['a','r','f']);
    expect(full.$defs.finding.properties.s.items).toEqual({type:'integer'});
    expect(JSON.stringify(full)).not.toMatch(/"minimum"|"prefixItems"|"oneOf"|"maxItems"/);
    expect(fetchLLMResponse.mock.calls[2][0]).toMatch(/^Repair dangling/);
  } finally {
    for(const [k,v] of previous) if(v===null) localStorage.removeItem(k); else localStorage.setItem(k,v);
  }
});

test('named planner preserves all references and rejects invented evidence or fields',()=>{
  const {planningSchema,planningTuples}=require('./scenarioStpaFormat');
  const {validatePlan}=require('./semanticStpa');
  const allowed=new Set([2,4]),schema=planningSchema(allowed);
  const group={controller:'Sender',process:'Reader',outcome:'Publish',state:'Age',feedback:'Ack',limitation:'Unknown',sampleIds:[4]};
  const plan={groups:[group,{...group,controller:'Reader',sampleIds:[2]}],losses:[
      {description:'L',hazards:[{state:'Late',constraint:'Report'},{state:'Stale',constraint:'Reject'}]},
      {description:'Other',hazards:[{state:'Early',constraint:'Wait'}]}],
    links:[{oneBasedSourceGroup:2,oneBasedDestinationGroup:1,type:'feedback',hypothesis:'Delayed acknowledgement'}]};
  const read=()=>validatePlan(planningTuples(plan,schema),allowed);
  expect(read().links).toEqual([[2,1,'feedback','Delayed acknowledgement']]);
  expect(read().hazards).toEqual([['Late',1,'Report'],['Stale',1,'Reject'],['Early',2,'Wait']]);
  const children=plan.losses[0].hazards;
  plan.losses[0].hazards=[];
  expect(read).toThrow('Missing STPA planning hazards');
  plan.losses[0].hazards=children;
  group.sampleIds=[3];
  expect(read).toThrow('group evidence');
  group.extra='Unexpected';
  expect(read).toThrow('planning fields');
});
