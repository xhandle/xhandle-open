import {parseScenarioRecords} from './scenarioStpaRecords';
import {prepareCitationEdits} from './scenarioStpaCitations';
import {scenarioReport} from './scenarioStpaCsv';
import {fetchLLMResponse} from '../../components/aiAnalysisSTPA';
import {saveCodeArchitectureHazardRun} from './codeArchitectureHazardStore';
import {runCodeArchitectureHazardAnalysis as run} from './codeArchitectureHazardRunner';
import {parseCsv, toCsvText} from '../../lib/csv';
import {isCodeArchitectureHazardAnalysisStale, normalizeCodeArchitectureHazardRun} from './codeArchitectureHazardUtils';

// Replay the pre-v6 contract, including older flat and pipe fixtures. Fresh
// generation under the current contract is exercised in the integration suite.
jest.mock('./scenarioStpaGuides',()=>({...jest.requireActual('./scenarioStpaGuides'),scenarioVersion:()=>5}));
jest.mock('../../components/aiAnalysisSTPA', () => ({fetchLLMResponse:jest.fn()}));
jest.mock('../../components/aiAnalysisLite', () => ({runLiteAIAnalysis:jest.fn()}));
jest.mock('./codeArchitectureHazardStore', () => ({saveCodeArchitectureHazardRun:jest.fn()}));

const row = {from:'Scheduler',action:'Set speed',to:'Drive',fromFile:'scheduler.js',traceId:'t1',
  hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual',controlActionDetails:'Apply "speed", in units\nper cycle'};
const options = {method:'STPA-Scenario',projectId:'project',repoMeta:{repoId:'source'},
  cbaRows:[row,{...row,traceId:'t2',action:'Read position'},{...row,traceId:'t3',action:'Excluded',hazardAnalysisEligibility:'Exclude'}]};
const action = {id:'CA-01', controller:'Scheduler',action:'Publish setpoint',target:'Drive',basis:'Transfer inferred',
  level:'SD', duration:false, applicability:'Discrete transfer, duration excluded'};
const line = (key, ref='2', id='CA-01') => [id,key,'Near end','Unsafe update','H-01','Possible queue delay',
  'Drive shall stop','Inject delay and verify stop',ref,'Drive'].join('|');
const plan = {scenario:'Transfer',scope:'Start to rest',structure:'Scheduler observes speed',
  losses:[{id:'L-01',loss:'Equipment damage'}],
  hazards:[{id:'H-01',hazard:'Excess speed',constraint:'Limit speed',lossIds:['L-01']}],
  groups:[action], raw:['NP','P','T'].map(key => line(key))};
const respond = data => fetchLLMResponse.mockResolvedValue(JSON.stringify(data));
beforeEach(() => {fetchLLMResponse.mockReset(); saveCodeArchitectureHazardRun.mockReset();});

test('abstracts before assessing, saves cited evidence and assumptions separately and round trips CSV', async () => {
  respond({...plan, groups:[action,{...action,id:'CA-02',level:'UCA',action:'Stop',basis:'Assumed supervisor'}],
    raw:[...plan.raw,...['NP','P','T'].map(key => line(key,'-','CA-02'))].join('\n')});
  const setProgress=jest.fn();
  saveCodeArchitectureHazardRun.mockImplementationOnce(async (_run,{onSaveProgress})=>{
    onSaveProgress({completed:16});
    onSaveProgress({completed:32});
  });
  const result = await run({...options,setProgress});
  const updates=setProgress.mock.calls.map(([p])=>p.progressLabel).filter(label=>label?.includes('pages written'));
  expect(updates).toEqual(['6 findings · 16 pages written']);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(fetchLLMResponse.mock.calls[0][0]).not.toContain('Excluded');
  expect(saveCodeArchitectureHazardRun).toHaveBeenCalledWith(result,{beforeChunk:expect.any(Function),onSaveProgress:expect.any(Function)});
  expect(result.hazardMethod).toBe(options.method);
  const sheets = result.generatedSheets;
  expect(sheets['Guide Phrase Decisions']).toHaveLength(9);
  expect(sheets['Functional Decomposition'][2]).toContain('No finding citation');
  const [headers,first,,,second] = sheets.Summary;
  expect(parseCsv(toCsvText(sheets.Summary))).toEqual(sheets.Summary);
  expect(first[headers.indexOf('Source Evidence')]).toBe('Record 2: '+row.controlActionDetails);
  expect(first).toEqual(expect.arrayContaining(['Transfer','t1','SD-001','1 of 2 eligible relationships cited · 2 supplied']));
  expect(second).toContain('UCA-004');
  expect(second[headers.indexOf('CSCI Mapping')]).toBe('System boundary');
  expect(second[headers.indexOf('Trace ID')]).toBe('');
  expect(second[headers.indexOf('Source Evidence')]).toBe('');
});

test('uses one request for a selected scenario and requires complete output', async () => {
  respond(plan);
  const result = await run({...options,operationalContexts:[{id:'s',scenario:'Return',mode:'Auto'},
    {id:'other',scenario:'Load',mode:'Slow'}],selectedOperationalContextId:'s'});
  expect(result.generatedSheets.Summary[1]).toContain('Return');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(fetchLLMResponse.mock.calls[0][4].requireCompleteOutput).toBe(true);
});
test('includes eligible relationships in every generated CSCI and saves the confirmed scenario for the run', async () => {
  respond(plan);
  const cbaRows = [
    {...row,architecture:{subsystem:'Example application',csci:'Scheduler'}},
    {...row,traceId:'t2',from:'Observer',fromFile:'observer.js',architecture:{subsystem:'Example application',csci:'Monitoring'}},
  ];
  const result = await run({...options,cbaRows,scenarioSelectionScope:'run',focusedEvidence:false,
    operationalContexts:[{id:'s',scenario:'Return',mode:'Auto'}]});
  expect(fetchLLMResponse.mock.calls[0][0]).toContain('observer.js');
  expect(result.generatedSheets['Functional Decomposition']).toHaveLength(3);
  const [headers, first] = result.generatedSheets.Summary;
  expect(first[headers.indexOf('CSCI Mapping')]).toBe('Example application / Scheduler');
  const [reportHeaders, reportRow] = scenarioReport(result.generatedSheets.Summary);
  expect(reportRow[reportHeaders.indexOf('Proposed Allocation')]).toContain('CSCI Mapping — Example application / Scheduler');
  const saved=normalizeCodeArchitectureHazardRun(saveCodeArchitectureHazardRun.mock.calls[0][0]);
  expect(saved).toMatchObject({scenarioSelectionScope:'run',operationalContexts:[expect.objectContaining({id:'s',scenario:'Return'})]});
  expect(isCodeArchitectureHazardAnalysisStale({
    run:saved, cbaRows, operationalContexts:[{id:'other',scenario:'Load',mode:'Slow'}],
  })).toBe(false);
});
test.each([
  {raw:[line('NP','999')]}, {raw:[line('NP').replace('H-01','H-99')]}, {raw:['bad']},
  {raw:plan.raw.slice(1)}, {raw:[...plan.raw,line('D')]}, {raw:[...plan.raw,line('P')]},
  {raw:[line('NP','-')]}, {groups:[{...action,duration:true}]},
])('rejects invalid data without another generation or partial save %#',async patch => {
  respond({...plan,...patch});
  await expect(run(options)).rejects.toThrow('validation failed');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});
test('uses software anchors only as fallback and resolves other citations across the directory', async () => {
  respond({...plan, groups:[{...action,anchors:[2]}],raw:[line('NP','-'),line('P','3 3'),line('T')]});
  const [headers,first,second] = (await run(options)).generatedSheets.Summary;
  expect(first[headers.indexOf('Trace ID')]).toBe('t1');
  expect(second[headers.indexOf('Trace ID')]).toBe('t2');
});
test('cancellation prevents further requests and persistence', async () => {
  const controller = new AbortController();
  fetchLLMResponse.mockImplementationOnce(() => {controller.abort(); return plan;});
  await expect(run({...options,signal:controller.signal})).rejects.toMatchObject({name:'AbortError'});
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});

test('590 calls, 15 groups and 52 records in one generation with exact references',async () => {
  const cbaRows = Array.from({length:590},(_,i) => ({...row,traceId:'t'+i,to:'Drive'+i,controlActionDetails:'Update '+i}));
  const groups = Array.from({length:15},(_,i) => ({...action,id:'CA-'+(i+1),action:'Set speed '+i,duration:i<7}));
  const raw = groups.flatMap(g => (g.duration ? ['NP','P','T','D'] : ['NP','P','T']).map(key => line(key,'591 2',g.id)));
  respond({...plan,groups,raw});
  const result = await run({...options,cbaRows});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  const report = scenarioReport(result.generatedSheets.Summary);
  expect(report).toHaveLength(53);
  const [headers,entry] = report;
  expect(headers).toHaveLength(35);
  expect(entry).toHaveLength(35);
  expect(entry[28]).toBe('591; 2');
  expect(entry[33]).toBe('Record 591: Update 589 ; Record 2: Update 0');
  expect(entry[34]).toContain('2 of 590');
  expect(parseCsv(toCsvText(report))).toEqual(report);
});

test('all contexts keep independent hazard, loss and action identities',async () => {
  respond(plan);
  const result = await run({...options,operationalContexts:[{id:'s',scenario:'Return',mode:'Auto'},
    {id:'other',scenario:'Load',mode:'Slow'}]});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  const [headers,first,,,second] = result.generatedSheets.Summary;
  for (const key of ['Scenario ID','Control Action ID','Hazard IDs','Loss IDs','UCA / SD ID']) {
    expect(first[headers.indexOf(key)]).not.toBe(second[headers.indexOf(key)]);
  }
});

test('keeps source data intact and escapes formula-like cells in the report', async () => {
  respond(plan);
  const result = await run({...options,cbaRows:[{...row,from:'=example()'}]});
  const summary = result.generatedSheets.Summary;
  expect(summary[1]).toContain('=example()');
  expect(scenarioReport(summary)[1][29]).toBe("'=example()");
});

test('rejects truncated output without repeating the request', async () => {
  fetchLLMResponse.mockResolvedValue('{"raw":[');
  await expect(run(options)).rejects.toThrow('incomplete or malformed');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});

const streamed = [
  'SCENARIO|Transfer|Start to rest',
  'STRUCTURE|Scheduler observes speed',
  'LOSS|L-01|Equipment damage',
  'HAZARD|H-01|Excess speed|L-01|Limit speed',
  'GROUP|CA-01|Scheduler|Drive|Set speed|SD|Transfer inferred|2|no|Discrete update',
  ...plan.raw,
  'END',
].join('\n');

test('receives a single stream and reports actual model output and local tools', async () => {
  const setProgress = jest.fn();
  fetchLLMResponse.mockImplementationOnce(async (prompt,sys,contexts,extra,opts) => {
    expect(opts.throwOnError).toBe(true);
    opts.onStreamText(streamed.slice(0,35));
    opts.onStreamText(streamed.slice(35));
    opts.onResponseMetadata({finishReason:'stop'});
    return streamed;
  });
  const result = await run({...options,setProgress});
  expect(result.generatedSheets.Summary).toHaveLength(4);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  const states = setProgress.mock.calls.map(([patch]) => patch);
  expect(states.some(p => p.progressLabel?.includes('1 loss · 1 hazard · 1 action · 3 findings'))).toBe(true);
  expect(states.some(p => p.statusLabel === 'xHandle · Source mapping')).toBe(true);
  expect(states.at(-1).scenarioStages[0].tool).toContain('Functional decomposition');
});

test('does not save a partial stream or hide provider output limits', async () => {
  fetchLLMResponse.mockImplementationOnce(async (prompt,sys,contexts,extra,opts) => {
    opts.onResponseMetadata({finishReason:'length'});
    return streamed;
  });
  await expect(run(options)).rejects.toThrow('output limit');
  fetchLLMResponse.mockResolvedValueOnce(streamed.slice(0,-3));
  await expect(run(options)).rejects.toThrow('END marker');
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});

test.each(['2|N/A|Discrete','2|No: Discrete','[2]|false|Discrete','2|Discrete|no','no|Discrete','2|no|Discrete | one update'])('handles GROUP formatting %s without replacing evidence',async tail => {
  fetchLLMResponse.mockResolvedValueOnce(streamed.replace('2|no|Discrete update',tail));
  const result = await run(options);
  expect(result.generatedSheets.Summary).toHaveLength(4);
  expect(result.generatedSheets.Summary[1]).toContain('t1');
});

test('retains a rejected line 14 in view and revalidates edited output against the same inputs without AI',async () => {
  const bad = streamed.replace('GROUP|','\n'.repeat(9)+'GROUP|').replace('2|no|','2|unclear|');
  fetchLLMResponse.mockResolvedValueOnce(bad);
  let recovery;
  await expect(run({...options,onScenarioRecovery:r=>{recovery=r;}})).rejects.toThrow('line 14');
  expect(recovery.lineNumber).toBe(14);
  expect(recovery.responses).toEqual([bad]);
  const retry = {...options,scenarioRecovery:{...recovery,responses:[streamed]}};
  await expect(run({...retry,organizationContext:'Changed'})).rejects.toThrow('changed');
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
  expect((await run(retry)).generatedSheets.Summary).toHaveLength(4);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
});

test('binds block findings to their own actions without injecting sample citations',async () => {
  const block = streamed.replace(/^CA-01\|/gm,'').replace('END',[
    'GROUP|CA-02|Controller|Drive|Hold|UCA|Assumed|-|yes|Sustained',
    ...['NP','P','T','D'].map(key => line(key,'-').slice(6)), 'END',
  ].join('\n'));
  fetchLLMResponse.mockResolvedValueOnce(block);
  const {generatedSheets:{Summary:[headers,...rows]}} = await run(options);
  expect(rows.map(row => row[headers.indexOf('Control Action ID')])).toEqual([...Array(3).fill('CA-01'),...Array(4).fill('CA-02')]);
  expect(fetchLLMResponse.mock.calls[0][0]).not.toContain('|2 7|');
});

test('requires complete coverage even when one finding per action is returned',async () => {
  fetchLLMResponse.mockResolvedValueOnce(streamed.replace(/^CA-01\|[PT]\|.*$/gm,''));
  await expect(run(options)).rejects.toThrow('Missing 2 of 3');
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});

test('keeps combined eight-field findings with explicit shared context', async () => {
  const combined = streamed.replace(/^CA-01\|(NP|P|T)\|Near end\|/gm, '$1|');
  fetchLLMResponse.mockResolvedValueOnce(combined);
  const [headers,...rows] = (await run(options)).generatedSheets.Summary;
  expect(rows).toHaveLength(3);
  for (const row of rows) {
    expect(row[headers.indexOf('Context')]).toContain('Transfer [Shared scenario context');
    expect(row[headers.indexOf('Unsafe Control Action')]).toBe('Unsafe update');
    expect(row[headers.indexOf('Trace ID')]).toBe('t1');
  }
});

test('does not shift a missing verification into the combined finding layout', async () => {
  const missing = streamed.replace('CA-01|NP|','NP|').replace('Inject delay and verify stop|','');
  fetchLLMResponse.mockResolvedValueOnce(missing);
  await expect(run(options)).rejects.toThrow('8 fields');
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});

test('removes only losses already implied by the cited hazards, preserving all hazard links', async () => {
  const data = streamed.replace('GROUP|', 'LOSS|L-02|Damage\nHAZARD|H-02|Abrupt stop|L-02|Stop smoothly\nGROUP|')
    .replace('CA-01|NP|Near end|Unsafe update|H-01|','NP|Near end|Unsafe update|H-01 L-01 H-02 L-02|')
    .replace('CA-01|P|Near end|Unsafe update|H-01|','P|Unsafe update|H-01 L-01|');
  fetchLLMResponse.mockResolvedValueOnce(data);
  const [headers,first,second] = (await run(options)).generatedSheets.Summary;
  expect(first[headers.indexOf('Hazard IDs')]).toBe('H-01; H-02');
  expect(first[headers.indexOf('Loss IDs')]).toBe('L-01; L-02');
  expect(second[headers.indexOf('Hazard IDs')]).toBe('H-01');
  expect(second[headers.indexOf('Loss IDs')]).toBe('L-01');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
});

test.each(['H-01 L-02','H-01 L-99','H-01 H-99','L-01','H-01 unexpected'])('rejects inconsistent finding IDs %s and identifies the original line',async ids => {
  const data = streamed.replace('GROUP|','LOSS|L-02|Unrelated loss\nGROUP|').replace('|H-01|Possible queue', '|'+ids+'|Possible queue');
  fetchLLMResponse.mockResolvedValueOnce(data);
  let recovery;
  await expect(run({...options,onScenarioRecovery:r=>{recovery=r;}})).rejects.toThrow('Record 1 at line 7');
  expect(recovery.lineNumber).toBe(7);
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});

test('redundant loss references cannot hide duplicate findings',async () => {
  respond({...plan,raw:[...plan.raw,line('P').replace('H-01','H-01 L-01')]});
  await expect(run(options)).rejects.toThrow('duplicates another finding');
});

const typed = {
  scenario:{id:'OS-01',title:'Transfer',context:'Docking',boundary:'Drive reports motion'},
  losses:[{id:'L-01',description:'Equipment damage'}],
  hazards:[{id:'H-01',description:'Excess speed',lossIds:['L-01'],systemConstraint:'Limit speed'}],
  controlActions:[{id:'CA-01',controller:'Scheduler',controlledProcess:'Drive',action:'Publish speed',
    analysisLevel:'Software interface refinement',evidenceStatus:'Call only',anchorRowIds:[2],
    guideApplicability:'Discrete',durationApplicable:false,allowAnchorFallback:false,noEvidenceStatus:'',boundaryReviewNote:false}],
  records:['NP','P','T'].map(guide=>({controlActionId:'CA-01',guide,context:'Docking',unsafeAction:guide+' update',
    hazardIds:['H-01'],causalScenario:'Delayed signal | missed update',derivedConstraint:'Stop within 5 ms',
    verification:'Delay signal and observe stop',sourceRowIds:[2],allocation:'Drive'})),
};
const large = {...options,scenarioInspection:{callers:['Caller06'],ranges:[[9,10]]},cbaRows:Array.from({length:70},(_,i)=>({...row,traceId:'r'+i,from:'Caller'+String(i).padStart(2,'0')}))};
test('profiles and inspects locally, generates once and assembles a traceable audit',async()=>{
  respond(typed);
  const {generatedSheets:sheets} = await run(large);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  const audit = JSON.parse(sheets['Scenario Audit'][1][1]);
  expect(audit.profile.full.total).toBe(70);
  expect(audit.selection.ids).toEqual([2,3,4,5,6,7,8,9,10]);
  expect(audit.review.mapping[0].refs).toEqual([2]);
  expect(scenarioReport(sheets.Summary)[1][34]).toContain('eligible relationships cited');
});
test('unseen citations stay invalid through local correction, without additional calls',async()=>{
  let recovery;
  const bad = {...typed,records:typed.records.map(r=>({...r,sourceRowIds:[11]}))};
  fetchLLMResponse.mockResolvedValueOnce(JSON.stringify(bad));
  await expect(run({...large,onScenarioRecovery:r=>{recovery=r;}})).rejects.toThrow('sources');
  await expect(run({...large,scenarioRecovery:recovery})).rejects.toThrow('sources');
  await run({...large,scenarioRecovery:{...recovery,responses:[JSON.stringify(typed)]}});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
});
test.each([{sourceRowIds:['2']},{sourceRowIds:[]},{hazardIds:['L-01']},{guide:'D'},{extra:true}])('rejects malformed schema or linkage %#',async patch=>{
  respond({...typed,records:[{...typed.records[0],...patch},...typed.records.slice(1)]});
  await expect(run(options)).rejects.toThrow('validation failed');
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});
test('explicit fallback and local validation are visible',async()=>{
  const data = {...typed,controlActions:[{...typed.controlActions[0],allowAnchorFallback:true}],
    records:typed.records.map(r=>({...r,sourceRowIds:[]}))};
  fetchLLMResponse.mockResolvedValueOnce(JSON.stringify(data));
  const result = await run(options);
  expect(scenarioReport(result.generatedSheets.Summary)[1][9]).toMatch(/resolved from action anchors/);
});
test('oversized UTF-8 scope is blocked before transmission',async()=>{
  await expect(run({...options,organizationContext:'界'.repeat(80000)})).rejects.toThrow('input budget');
  expect(fetchLLMResponse).not.toHaveBeenCalled();
});

test('legacy dash in source fields marks an assumption without changing prose',async()=>{
  const block = streamed.replace('END',[
    'GROUP|CA-02|Supervisor|Drive|Hold|UCA|dash|dash|no|Discrete',
    ...['NP','P','T'].map(key => line(key,'DASH').replace(/^CA-01\|(.*?)\|Near end\|/,'$1|')), 'END',
  ].join('\n'));
  fetchLLMResponse.mockResolvedValueOnce(block);
  const [headers,...rows] = (await run(options)).generatedSheets.Summary;
  expect(rows).toHaveLength(6);
  expect(rows[3][headers.indexOf('Action Basis')]).toBe('dash');
  expect(rows[3][headers.indexOf('Source Evidence')]).toBe('');
  expect(rows[3][headers.indexOf('Evidence Status')]).toContain('Assumed');
});

test('reports missing software evidence and conflicting duration together without changing decisions',async()=>{
  const bad = streamed.replace('2|no|Discrete','dash|no|Discrete').replaceAll('|2|Drive','|dash|Drive')
    .replace('END',[line('D','3'),'END'].join('\n'));
  fetchLLMResponse.mockResolvedValueOnce(bad);
  let recovery;
  await expect(run({...options,onScenarioRecovery:r=>{recovery=r;}})).rejects
    .toThrow(/CA-01 needs software evidence at lines 6, 7, 8.*CA-01 has a D finding but duration is marked no at line 9/);
  expect(recovery.lineNumber).toBe(6);
  expect(recovery.responses[0]).toBe(bad);
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});

test('preserves descriptive single-scenario IDs in the audit and scopes each report locally', async () => {
  const data = {...typed,scenario:{...typed.scenario,id:'OS-01-DOCK-TRANSFER'}};
  const response = '```json\n'+JSON.stringify(data)+'\n```';
  for (let i=0;i<2;i++) fetchLLMResponse.mockResolvedValueOnce(response);
  const runResult = await run({...options,operationalContexts:[
    {id:'load',scenario:'Load',mode:'Auto'}, {id:'return',scenario:'Return',mode:'Manual'}]});
  const sheets = runResult.generatedSheets;
  const [headers,...rows] = sheets.Summary;
  expect(rows.map(row => row[headers.indexOf('Scenario ID')])).toEqual([
    'OS-01','OS-01','OS-01','OS-02','OS-02','OS-02']);
  expect(sheets['Scenario Audit'].slice(1).map(([id,json])=>[id,JSON.parse(json).analysis.scenario.id]))
    .toEqual([['OS-01',data.scenario.id],['OS-02',data.scenario.id]]);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
});

test.each(['OS-02','OS-010','OS-01-','OS-01--X','OS-01/other'])('rejects unrelated or malformed scenario ID %s',async id=>{
  respond({...typed,scenario:{...typed.scenario,id}});
  await expect(run(options)).rejects.toThrow('scenario.id');
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});

test('an ID correction reuses the selected evidence without sending a paid request',async()=>{
  const bad = {...typed,scenario:{...typed.scenario,id:'OS-02'}};
  let recovery;
  fetchLLMResponse.mockResolvedValueOnce(JSON.stringify(bad));
  await expect(run({...large,onScenarioRecovery:r=>{recovery=r;}})).rejects.toThrow('scenario.id');
  fetchLLMResponse.mockClear();
  const corrected = {...typed,scenario:{...typed.scenario,id:'OS-01-DOCK'}};
  const retry = data => run({...large,scenarioRecovery:{...recovery,responses:[JSON.stringify(data)]}});
  await expect(retry({...corrected,records:typed.records.map(r=>({...r,sourceRowIds:[11]}))})).rejects.toThrow('sources');
  const {generatedSheets} = await retry(corrected);
  expect(generatedSheets.Summary).toHaveLength(4);
  expect(fetchLLMResponse).not.toHaveBeenCalled();
});

test('shows unseen IDs together and prepares local source edits without trusting line numbers',async()=>{
  const data = {...typed,controlActions:[{...typed.controlActions[0],allowAnchorFallback:true}],
    records:typed.records.map((r,i)=>({...r,sourceRowIds:[[2,11],[12,3],[3]][i]}))};
  const original = JSON.stringify(data);
  let recovery;
  fetchLLMResponse.mockResolvedValueOnce(original);
  await expect(run({...large,onScenarioRecovery:r=>{recovery=r;}})).rejects.toThrow(/Record 1.*sources.*11/);
  const prompt = fetchLLMResponse.mock.calls[0][0];
  expect(prompt.match(/"enum":\[2,3,4,5,6,7,8,9,10\]/g)).toHaveLength(2);
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
  expect(recovery.evidenceRows.map(r=>r[0])).toEqual([2,3,4,5,6,7,8,9,10]);
  expect(recovery.citationIssues.map(x=>x.replacement)).toEqual([[2],[]]);
  expect(recovery.citationIssues[1].message).toMatch(/Record 2.*12.*cross-action IDs separately: 3/);
  const edited = prepareCitationEdits(data,recovery.citationIssues);
  expect(JSON.parse(edited).records.map(r=>r.sourceRowIds)).toEqual([[2],[],[3]]);
  expect(JSON.stringify(data)).toBe(original);
  const result = await run({...large,scenarioRecovery:{...recovery,responses:[edited]}});
  const audit = JSON.parse(result.generatedSheets['Scenario Audit'][1][1]);
  expect(audit.originalResponse).toBe(original);
  expect(audit.review.mapping.map(x=>x.kind)).toEqual(['explicit','anchor','explicit']);
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
});

test('invalid anchors and duration conflicts never authorize automatic repair',async()=>{
  const data = {...typed,controlActions:[{...typed.controlActions[0],anchorRowIds:[97],allowAnchorFallback:true}],
    records:[...typed.records,{...typed.records[0],guide:'D',sourceRowIds:[98]}]};
  let recovery;
  respond(data);
  await expect(run({...options,onScenarioRecovery:r=>{recovery=r;}})).rejects.toThrow(/anchors.*97/);
  expect(recovery.citationIssues.map(x=>x.message).join(' ')).toMatch(/97.*98.*durationApplicable=false/);
  expect(recovery.citationIssues.every(issue=>!issue.replacement)).toBe(true);
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});

function nestedDraft() {
  const {controller,controlledProcess,action,analysisLevel,evidenceStatus,anchorRowIds,guideApplicability,
    allowAnchorFallback,noEvidenceStatus,boundaryReviewNote} = typed.controlActions[0];
  const guides = Object.fromEntries(typed.records.map(({guide,controlActionId,...record})=>[guide,[record]]));
  return {
    scenario:{title:'Return',context:'Docking',boundary:'Motion feedback'},
    losses:typed.losses,hazards:typed.hazards,
    controlActions:[{controller,controlledProcess,action,analysisLevel,evidenceStatus,anchorRowIds,
      guideApplicability,allowAnchorFallback,noEvidenceStatus,boundaryReviewNote,...guides,D:[]}],
  };
}

test('one nested generation assigns IDs and keeps every finding, guide decision and source in sync',async()=>{
  const draft=nestedDraft();
  const first=draft.controlActions[0];
  draft.controlActions.push({...first,action:'Maintain position',guideApplicability:'Sustained',
    D:[{...first.T[0],unsafeAction:'Hold too long',sourceRowIds:[3]}]});
  respond(draft);
  const runResult=await run(options);
  expect(runResult.pipelineVersion).toBe('scenario-stpa-v5');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  const [prompt,,,,request]=fetchLLMResponse.mock.calls[0];
  expect(request.workflow).toBe('hazard-scenario-stpa-v5');
  expect(prompt).not.toMatch(/"controlActionId"|"durationApplicable"/);
  const sheets=runResult.generatedSheets;
  const audit=JSON.parse(sheets['Scenario Audit'][1][1]);
  expect(JSON.parse(audit.originalResponse)).toEqual(draft);
  expect(audit.analysis.controlActions.map(a=>[a.id,a.durationApplicable])).toEqual([['CA-01',false],['CA-02',true]]);
  expect(audit.analysis.records.map(r=>r.guide)).toEqual(['NP','P','T','NP','P','T','D']);
  const decisions=sheets['Guide Phrase Decisions'];
  expect([decisions[4][5],decisions[8][5]]).toEqual(['No','Yes']);
  const report=scenarioReport(sheets.Summary);
  expect(report).toHaveLength(8);
  expect(report[7][4]).toBe('CA-02');
  expect(report[7][28]).toBe('3');
  expect(parseCsv(toCsvText(report))).toEqual(report);
});

test.each(['missing D','missing timing','mixed formats','unseen source','undeclared hazard'])('blocks incomplete nested responses with %s',async problem=>{
  const draft=nestedDraft();
  const a=draft.controlActions[0];
  if(problem==='missing D') delete a.D;
  if(problem==='missing timing') a.T=[];
  if(problem==='mixed formats') draft.records=typed.records;
  if(problem==='unseen source') a.P[0].sourceRowIds=[99];
  if(problem==='undeclared hazard') a.T[0].hazardIds=['H-02'];
  respond(draft);
  await expect(run(options)).rejects.toThrow('validation failed');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});

test('distinct aliases cannot collide with a later declared numeric ID or change source links',async()=>{
  const labels=['CA-01','CA-01-A','CA-01-B','CA-02'];
  const draft={...typed,controlActions:labels.map(id=>({...typed.controlActions[0],id,action:'Send '+id})),
    records:labels.flatMap(controlActionId=>typed.records.map(r=>({...r,controlActionId})))};
  respond(draft);
  const {generatedSheets:sheets}=await run(options);
  const audit=JSON.parse(sheets['Scenario Audit'][1][1]);
  expect(audit.idMappings).toEqual([{from:'CA-01-A',to:'CA-03'},{from:'CA-01-B',to:'CA-04'}]);
  expect(JSON.parse(audit.originalResponse)).toEqual(draft);
  const expected=['CA-01','CA-03','CA-04','CA-02'];
  expect(audit.analysis.controlActions.map(a=>a.id)).toEqual(expected);
  expect(audit.analysis.records.map(r=>r.controlActionId)).toEqual(expected.flatMap(id=>[id,id,id]));
  expect(sheets['Guide Phrase Decisions'].slice(1).map(r=>r[1])).toEqual(expected.flatMap(id=>Array(4).fill(id)));
  expect(scenarioReport(sheets.Summary).slice(1).map(r=>[r[4],r[28]])).toEqual(expected.flatMap(id=>Array(3).fill([id,'2'])));
});

test('reports duplicate, malformed and dangling IDs together without guessing aliases',async()=>{
  const draft={...typed,controlActions:['CA-01-A','CA-01-A','CA-'].map(id=>({...typed.controlActions[0],id})),
    hazards:[{...typed.hazards[0],lossIds:['L-25']}],records:[{...typed.records[0],hazardIds:['H-33']}]};
  respond(draft);
  await expect(run(options)).rejects.toThrow(/controlActions\[1\].*duplicates controlActions\[0\].*invalid CA ID.*L-25.*undeclared CA ID.*CA-01.*H-33/);
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
});

test('revalidates a nested source correction locally without changing the response format or unrelated fields',async()=>{
  const draft=nestedDraft();
  draft.controlActions[0].P[0].sourceRowIds=[2,42];
  let recovery;
  respond(draft);
  await expect(run({...options,onScenarioRecovery:r=>{recovery=r;}})).rejects.toThrow('42');
  const updated=prepareCitationEdits(draft,recovery.citationIssues,5);
  expect(JSON.parse(updated)).toEqual(nestedDraft());
  const result=await run({...options,scenarioRecovery:{...recovery,responses:[updated]}});
  expect(JSON.parse(result.generatedSheets['Scenario Audit'][1][1]).originalResponse).toBe(JSON.stringify(draft));
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
});

function coverageDraft(incomplete) {
  const draft=nestedDraft();
  const base=draft.controlActions[0];
  draft.controlActions=Array.from({length:8},(_,i)=>({
    ...base,NP:[...base.NP],action:'Publish reading '+i,
    P:incomplete && [1,3].includes(i)?[]:base.P,
    T:incomplete && [1,2,3].includes(i)?[]:base.T,
    D:i===0?[{...base.P[0],unsafeAction:'Reading retained'}]:[],
  }));
  return draft;
}

test('incomplete coverage reports all empty required arrays and stops before the next scenario',async()=>{
  const contexts=[{id:'a',scenario:'Read',mode:'Automatic'},{id:'b',scenario:'Reset',mode:'Manual'}];
  const incomplete=coverageDraft(true);
  incomplete.controlActions[0].NP.push({...incomplete.controlActions[0].NP[0],context:'Restart'});
  const original=JSON.stringify(incomplete);
  fetchLLMResponse.mockResolvedValueOnce(original).mockResolvedValueOnce(JSON.stringify(nestedDraft()));
  let recovery;
  const input={...options,operationalContexts:contexts,onScenarioRecovery:r=>{recovery=r;}};
  await expect(run(input)).rejects.toThrow('Missing 5 of 25');
  expect(fetchLLMResponse).toHaveBeenCalledTimes(1);
  expect(saveCodeArchitectureHazardRun).not.toHaveBeenCalled();
  expect(recovery.coverage).toMatchObject({required:25,covered:20,findings:21});
  expect(recovery.coverage.missing.map(x=>x.path)).toEqual([
    'controlActions[1].P','controlActions[1].T','controlActions[2].T','controlActions[3].P','controlActions[3].T']);
  const schema=JSON.parse(fetchLLMResponse.mock.calls[0][0].split('\n').find(line=>line.startsWith('{"type":"object"')));
  const fields=schema.properties.controlActions.items.properties;
  for(const key of ['NP','P','T']) expect(fields[key].minItems).toBe(1);
  expect(fields.D.minItems).toBeUndefined();
  const corrected=coverageDraft(false);
  corrected.controlActions[0].NP=incomplete.controlActions[0].NP;
  const resumed=await run({...input,scenarioRecovery:{...recovery,responses:[JSON.stringify(corrected)]}});
  expect(fetchLLMResponse).toHaveBeenCalledTimes(2);
  expect(saveCodeArchitectureHazardRun).toHaveBeenCalledTimes(1);
  const sheets=resumed.generatedSheets;
  expect(JSON.parse(sheets['Scenario Audit'][1][1]).originalResponse).toBe(original);
  expect(scenarioReport(sheets.Summary)).toHaveLength(30);
});

test('scenario results use direct statements and retain the operating boundary',async()=>{
  respond({...plan,scope:'Offline replay only',
    hazards:[{...plan.hazards[0],hazard:'HYPOTHETICAL: vehicle exceeds speed limit'}],
    raw:plan.raw.map(item=>item.replace('Unsafe update','Tentative: unsafe update')).join('\n')});
  const result=await run(options);
  const summary=JSON.stringify(result.generatedSheets.Summary);
  expect(summary).toContain('Vehicle exceeds speed limit');
  expect(summary).toContain('Unsafe update');
  expect(summary).not.toMatch(/hypothetical:|tentative:/i);
  expect(JSON.stringify(result.generatedSheets)).toContain('Offline replay only');
});

test('invalid catalog entries report the STPA validation error before formatting',()=>{
  expect(()=>parseScenarioRecords(JSON.stringify({...plan,hazards:[null]}),new Map(),5))
    .toThrow('Scenario-first STPA validation failed: H missing id');
});
