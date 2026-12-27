global.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("lucide-react", () => {
  const Icon = () => <span />;
  return new Proxy({}, { get: () => Icon });
});
jest.mock("./CodeArchitectureHazardSummaryTable", () => function MockSummary() {
  return <div>Summary</div>;
});

const React = require("react");
const { act } = React;
const { createRoot } = require("react-dom/client");
const CodeArchitectureHazardPanel = require("./CodeArchitectureHazardPanel").default;

function renderPanel(props = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<CodeArchitectureHazardPanel
    method="STPA-Textbook"
    operationalContexts={[]}
    cbaRows={[]}
    {...props}
  />));
  return { host, root };
}

it('offers explicit regeneration for missing source data without treating it as an absent saved analysis',()=>{
  const onRunAnalysis=jest.fn();
  const {host,root}=renderPanel({onRunAnalysis,cbaRows:[{from:'Estimate Pose',action:'Publish pose estimate',to:'Plan Motion'}],
    restoration:{status:'failed',errorCode:'HAZARD_SOURCE_INCOMPLETE',error:'Saved hazard results are incomplete.'}});
  try {
    const button=[...host.querySelectorAll('button')].find(item=>item.textContent==='Start a new hazard analysis');
    expect(button).toBeTruthy();expect(button.disabled).toBe(false);
    expect(onRunAnalysis).not.toHaveBeenCalled();act(()=>button.click());
    expect(onRunAnalysis).toHaveBeenCalledWith('STPA-Scenario',{regenerate:true});
    expect(host.textContent).toContain('Existing saved records are retained');
    expect(host.textContent).not.toContain('Upgrade saved table storage');
  } finally {act(()=>root.unmount());host.remove();}
});

it('hides review notices without changing unresolved applicability or preprocessing conflicts', () => {
  const headers = ['Raw Analysis Row ID', 'Guide Phrase Applicable', 'Guide Phrase Applicability Origin', 'Hazards'];
  const latestRun = {userPreprocessingConflicts: ['Saved assessment needs reconciling'], generatedSheets: {Summary: [headers, ['RAW-1', 'Needs Review', 'Automatic screening', 'Needs review: unresolved applicability']]}};
  const {host, root} = renderPanel({latestRun});
  try {
    expect(host.textContent).not.toContain('guide-phrase decisions need review');
    expect(host.textContent).not.toContain('User preprocessing needs review');
    expect(latestRun.generatedSheets.Summary[1][1]).toBe('Needs Review');
    expect(latestRun.userPreprocessingConflicts).toEqual(['Saved assessment needs reconciling']);
    act(() => root.render(<CodeArchitectureHazardPanel method="STPA-Textbook" operationalContexts={[]} cbaRows={[]}
      latestRun={{...latestRun, generatedSheets: {Summary: [headers, ['RAW-1', 'Yes', 'Automatic screening', 'Needs review: downstream assessment pending']]}}} />));
    expect(host.textContent).not.toContain('guide-phrase decisions need review');
  } finally { act(() => root.unmount()); host.remove(); }
});

describe("CodeArchitectureHazardPanel eligibility gate", () => {
  it("shows include, exclude, and unresolved counts and runs only when rows are included", () => {
    const onRunAnalysis = jest.fn();
    const { host, root } = renderPanel({
      onRunAnalysis,
      cbaRows: [
        { from: "Estimate Pose", action: "Publish pose estimate", to: "Plan Motion" },
        { from: "Config", action: "Define __init__", to: "__init__" },
        { from: "helper_a", action: "Call helper_b", to: "helper_b", fromFile: "src/utils.py" },
      ],
    });
    try {
      expect(host.textContent).toContain("1 included · 1 excluded · 1 without an eligibility decision");
      expect(host.textContent).toContain("unresolved rows will not be analyzed");
      const runButton = Array.from(host.querySelectorAll("button"))
        .find((button) => button.textContent.includes("Run hazard analysis"));
      expect(runButton.disabled).toBe(false);
      act(() => runButton.click());
      expect(onRunAnalysis).toHaveBeenCalledWith("STPA-Scenario");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("disables analysis when no rows are marked Include", () => {
    const { host, root } = renderPanel({
      cbaRows: [{ from: "Config", action: "Define __init__", to: "__init__" }],
    });
    try {
      const runButton = Array.from(host.querySelectorAll("button"))
        .find((button) => button.textContent.includes("Run hazard analysis"));
      expect(runButton.disabled).toBe(true);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});

it('enables draft export/import before an AI run and saves only confirmed CSV edits', async () => {
  const draftRun = { generatedSheets: { Summary: [
    ['Raw Analysis Row ID', 'Causal Scenario'], ['RAW-1', ''], ['RAW-2', ''],
  ] } };
  const onImportSummary = jest.fn().mockResolvedValue();
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  const alert = jest.spyOn(window, 'alert').mockImplementation(() => {});
  const importInputRef = React.createRef();
  const { host, root } = renderPanel({ draftRun, onImportSummary, latestRun: null, importInputRef });
  try {
    for (const label of ['Export CSV', 'Import CSV…']) {
      expect([...host.querySelectorAll('button')].find(button => button.textContent === label).disabled).toBe(false);
    }
    expect(host.textContent).toContain('Incomplete hazard analysis draft');
    const input = importInputRef.current;
    expect(input).toBe(host.querySelector('input[type="file"]'));
    Object.defineProperty(input, 'files', { value: [{ text: async () => 'Raw Analysis Row ID,Causal Scenario\nRAW-1,Completed scenario' }] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(onImportSummary).not.toHaveBeenCalled();
    expect(host.textContent).toContain('CSV validated');
    expect(confirm).not.toHaveBeenCalled();
    await act(async () => { [...host.querySelectorAll('button')].find(button => button.textContent === 'Apply CSV import').click(); });
    expect(onImportSummary).toHaveBeenCalledWith([
      ['Raw Analysis Row ID', 'Causal Scenario'], ['RAW-1', 'Completed scenario'], ['RAW-2', ''],
    ], null);
    expect(host.textContent).toContain('Imported updates to 1 rows.');
    expect(alert).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount()); host.remove(); confirm.mockRestore(); alert.mockRestore();
  }
});

it('keeps hazard tools in the table pane and mounts the diagram only in split view', () => {
  const onSplitViewChange = jest.fn();
  const props = { diagram: <div data-testid="hazard-split-diagram" />, onSplitViewChange };
  const { host, root } = renderPanel(props);
  try {
    expect(host.querySelector('[data-testid="hazard-split-diagram"]')).toBeNull();
    const toggle = [...host.querySelectorAll('button')].find(button => button.textContent === 'Split view');
    act(() => toggle.click());
    expect(onSplitViewChange).toHaveBeenCalledWith(true);
    act(() => root.render(<CodeArchitectureHazardPanel {...props} splitView method="STPA-Textbook" />));
    expect(host.querySelector('[data-testid="hazard-split-diagram"]')).not.toBeNull();
    const tablePane = host.querySelector('[aria-label="Code architecture hazard analysis table"]');
    expect(tablePane.textContent).toContain('Table only');
    expect(tablePane.textContent).toContain('Export CSV');
    expect(host.querySelector('[aria-label="Resize diagram and table panes"]')).not.toBeNull();
  } finally { act(() => root.unmount()); host.remove(); }
});

it('shows save failures inline and retains the preview for retry', async () => {
  const draftRun = {generatedSheets:{Summary:[['Raw Analysis Row ID','Guide Phrase Applicable'],['RAW-1','']]}};
  const onImportSummary = jest.fn().mockRejectedValue(new Error('fixture storage failure'));
  const {host,root}=renderPanel({draftRun,latestRun:null,onImportSummary});
  try {
    const input=host.querySelector('input[type="file"]');
    Object.defineProperty(input,'files',{value:[{text:async()=> 'Raw Analysis Row ID,Guide Phrase Applicable\nRAW-1,No'}]});
    await act(async()=>{input.dispatchEvent(new Event('change',{bubbles:true}));});
    await act(async()=>{[...host.querySelectorAll('button')].find(b=>b.textContent==='Apply CSV import').click();});
    expect(host.querySelector('[role="status"]').textContent).toContain('fixture storage failure');
    expect([...host.querySelectorAll('button')].some(b=>b.textContent==='Apply CSV import')).toBe(true);
  } finally {act(()=>root.unmount());host.remove();}
});

it('reports unchanged CSVs inline without a browser alert', async () => {
  const draftRun={generatedSheets:{Summary:[['Raw Analysis Row ID','Guide Phrase Applicable'],['RAW-1','Yes']]}};
  const onImportSummary=jest.fn();
  const {host,root}=renderPanel({draftRun,latestRun:null,onImportSummary});
  try {
    const input=host.querySelector('input[type="file"]');
    Object.defineProperty(input,'files',{value:[{text:async()=> 'Raw Analysis Row ID,Guide Phrase Applicable\nRAW-1,Yes'}]});
    await act(async()=>{input.dispatchEvent(new Event('change',{bubbles:true}));});
    expect(host.querySelector('[role="status"]').textContent).toContain('Every row already matches');
    expect(onImportSummary).not.toHaveBeenCalled();
  } finally {act(()=>root.unmount());host.remove();}
});

it('shows the shared working icon and preparation percentage instead of the old message',()=>{
 const {host,root}=renderPanel({draftLoading:true,draftProgress:42});
 try{
  const progress=host.querySelector('[role="progressbar"]');
  expect(progress.getAttribute('aria-valuenow')).toBe('42');
  expect(progress.textContent).toBe('Preparing blank CSV template… 42%');
  expect(progress.querySelector('.xhandle-working-mark img').getAttribute('src')).toBe('/favicon.png');
  expect(host.textContent).not.toContain('Preparing hazard table…');
 }finally{act(()=>root.unmount());host.remove();}
});

it.each(['loading', 'failed'])('does not present a draft or generation action while restoration is %s', status => {
  const retry = jest.fn(), generate = jest.fn();
  const {host, root} = renderPanel({
    restoration:{status, error:status==='failed'?'Storage unavailable':'',retry},
    draftRun:{generatedSheets:{Summary:[['Function'],['Draft function']]}}, onRunAnalysis:generate,
  });
  try {
    expect(host.textContent).not.toContain('Incomplete hazard analysis draft');
    expect(host.textContent).not.toContain('Run hazard analysis');
    expect(host.textContent).toContain(status==='loading'?'Loading saved results':'Unable to load saved results');
    if (status === 'loading') {
      expect(host.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
      expect(host.querySelector('button')).toBeNull();
    } else {
      act(()=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Retry loading').click());
      expect(retry).toHaveBeenCalledTimes(1);
    }
    expect(generate).not.toHaveBeenCalled();
  } finally {act(()=>root.unmount());host.remove();}
});
it('keeps the summary visible with a separate refresh failure notice',()=>{
  const {host,root}=renderPanel({latestRun:{generatedSheets:{Summary:[['Function'],['Saved function']]}},restoration:{status:'failed',error:'busy',retry:jest.fn()}});
  try {expect(host.textContent).toContain('Previously loaded results are still shown');expect(host.textContent).toContain('Summary');}
  finally{act(()=>root.unmount());host.remove();}
});
it('does not show a routine restoration loader beside already available results',()=>{
 const {host,root}=renderPanel({latestRun:{generatedSheets:{Summary:[['Function'],['Saved function']]}},restoration:{status:'loading',progress:25,retry:jest.fn()}});
 try{expect(host.textContent).toContain('Summary');expect(host.textContent).not.toMatch(/Refreshing saved results|Retry loading|25%/);}
 finally{act(()=>root.unmount());host.remove();}
});
it('preserves the upgrade cancellation control while suppressing draft preparation',()=>{
 const cancelUpgrade=jest.fn();
 const {host,root}=renderPanel({latestRun:{generatedSheets:{Summary:[['Function'],['Saved function']]}},draftLoading:true,draftProgress:80,restoration:{status:'upgrading',progress:31,cancelUpgrade}});
 try{
  expect(host.textContent).toContain('Upgrading saved table storage… 31%');
  expect(host.textContent).not.toContain('80%');
  act(()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Cancel upgrade').click());
  expect(cancelUpgrade).toHaveBeenCalledTimes(1);
 }finally{act(()=>root.unmount());host.remove();}
});
it('shows a separate context save warning without hiding the summary',()=>{
  const {host,root}=renderPanel({latestRun:{generatedSheets:{Summary:[['Function'],['Saved function']]}},restoration:{status:'loaded',contextError:'quota',retry:jest.fn()}});
  try{expect(host.textContent).toContain('context updates could not be saved');expect(host.textContent).toContain('Summary');}
  finally{act(()=>root.unmount());host.remove();}
});

it('keeps a validated import visible when the draft temporarily reloads, and waits before Apply',async()=>{
 const {useHazardCsvImportOwner}=require('./useHazardCsvImport');
 const worker={terminated:false,postMessage:message=>{
  if(message.operation==='cancel')return;
  queueMicrotask(()=>worker.onmessage?.({data:{id:message.id,type:'result',result:message.operation==='prepare'?{changedRowCount:1,changedColumns:['Hazard'],governedColumns:[],unknownColumns:[],conflicts:[],conflictCount:0}: {}}}));
 },terminate:()=>{worker.terminated=true;}};
 const factory=jest.spyOn(require('./createHazardCsvImportWorker'),'default').mockReturnValue(worker);
 const draft={id:'pending-draft',projectId:'stable-project',repoId:'stable-repo',generatedSheets:{Summary:[['Raw Analysis Row ID','Hazard'],['one','']]}};
 function Workspace({loading=false}){useHazardCsvImportOwner(draft.projectId,draft.repoId);return <CodeArchitectureHazardPanel csvProjectId={draft.projectId} csvRepoId={draft.repoId} streamingCsvImport draftRun={loading?null:draft} draftLoading={loading} method="STPA-Textbook" onImportSummary={jest.fn()}/>;}
 const host=document.createElement('div');document.body.appendChild(host);const root=createRoot(host);
 try{
  await act(async()=>root.render(<Workspace/>));
  const input=host.querySelector('input[aria-label="Import code architecture hazard CSV"]');
  Object.defineProperty(input,'files',{configurable:true,value:[new File(['Raw Analysis Row ID,Hazard\none,Completed'],'completed.csv')]});
  await act(async()=>input.dispatchEvent(new Event('change',{bubbles:true})));
  const apply=()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Apply CSV import');
  expect(apply().disabled).toBe(false);
  await act(async()=>root.render(<Workspace loading/>));
  await act(async()=>new Promise(resolve=>setTimeout(resolve,30)));
  expect(host.textContent).toContain('CSV validated');expect(apply().disabled).toBe(true);expect(worker.terminated).toBe(false);
  await act(async()=>root.render(<Workspace/>));expect(apply().disabled).toBe(false);
 }finally{await act(async()=>{root.unmount();await new Promise(resolve=>setTimeout(resolve,10));});host.remove();factory.mockRestore();}
});

it('shows automatic validation progress and withholds the unfinished table and export',()=>{
 const latestRun={id:'synthetic-review',hazardMethod:'STPA-Textbook',runState:'reviewing',reviewRetryAt:Date.now()+30000,generatedSheets:{Summary:[['Raw Analysis Row ID','Hazard'],['row-1','Synthetic hazard']]}};
 const {host,root}=renderPanel({latestRun});try{
  expect(host.textContent).toContain('STPA validation will retry automatically.');
  expect(host.textContent).not.toMatch(/needs? review|review is pending/i);
  expect(host.textContent).not.toContain('Summary');
  expect([...host.querySelectorAll('button')].find(b=>b.textContent==='Export CSV').disabled).toBe(true);
  act(()=>root.render(<CodeArchitectureHazardPanel method="STPA-Textbook" cbaRows={[]} operationalContexts={[]} latestRun={{...latestRun,runState:'complete'}}/>));expect(host.textContent).toContain('Summary');
 }finally{act(()=>root.unmount());host.remove();}
});

it('prepares a blank CSV only on explicit request and exposes cancellation',()=>{
 const onPrepareDraft=jest.fn(),onCancelDraft=jest.fn();
 const props={onPrepareDraft,onCancelDraft,cbaRows:[{from:'Estimate Pose',action:'Publish pose',to:'Plan Motion'}]};
 const {host,root}=renderPanel(props);
 try{
  expect(onPrepareDraft).not.toHaveBeenCalled();
  const button=[...host.querySelectorAll('button')].find(item=>item.textContent==='Prepare blank CSV template');
  expect(button.disabled).toBe(false);act(()=>button.click());expect(onPrepareDraft).toHaveBeenCalledTimes(1);
  act(()=>root.render(<CodeArchitectureHazardPanel {...props} method="STPA-Textbook" draftLoading/>));
  act(()=>[...host.querySelectorAll('button')].find(item=>item.textContent==='Cancel CSV preparation').click());
  expect(onCancelDraft).toHaveBeenCalledTimes(1);
 }finally{act(()=>root.unmount());host.remove();}
});

it.each(['HARA', 'STPA-Textbook'])('keeps saved %s separate from the new STPA action', hazardMethod => {
  const onRunAnalysis = jest.fn();
  const latestRun = {id:'saved', hazardMethod, runState:'incomplete',
    generatedSheets:{Summary:[['Hazard'],['Saved finding']]}};
  const {host,root} = renderPanel({method:undefined, latestRun, onRunAnalysis,
    cbaRows:[{from:'Monitor',action:'Report status',to:'Display',hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual'}]});
  try {
    const picker = host.querySelector('[aria-label="Hazard method"]');
    expect([...picker.options].map(o=>[o.value,o.text])).toEqual([['STPA-Scenario','STPA']]);
    const click = label => act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent===label).click());
    click('Continue hazard analysis');
    expect(onRunAnalysis).toHaveBeenLastCalledWith(hazardMethod);
    click('Run hazard analysis');
    expect(onRunAnalysis).toHaveBeenLastCalledWith('STPA-Scenario');
    expect(latestRun.hazardMethod).toBe(hazardMethod);
  } finally {act(()=>root.unmount());host.remove();}
});

it('offers scenario-first STPA and runs the selected method', () => {
  const onRunAnalysis = jest.fn();
  const {host,root} = renderPanel({method:'STPA-Scenario',onRunAnalysis,
    cbaRows:[{from:'Scheduler',action:'Set speed',to:'Drive',hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual'}]});
  const picker=host.querySelector('[aria-label="Hazard method"]');
  expect([...picker.options].map(o=>[o.value,o.text])).toEqual([['STPA-Scenario','STPA']]);
  expect(picker.value).toBe('STPA-Scenario');
  const button = [...host.querySelectorAll('button')].find(item => item.textContent.includes('Run hazard analysis'));
  act(() => button.click());
  expect(onRunAnalysis).toHaveBeenCalledWith('STPA-Scenario');
  act(() => root.unmount());
  host.remove();
});

it('shows the live scenario stage, model and observed counters', () => {
  const {host,root} = renderPanel({method:'STPA-Scenario',isRunning:true,progress:{
    message:'System hazards and constraints',statusLabel:'Test model',progressLabel:'3 hazards · 9s elapsed',
    scenarioStages:[{tool:'Source indexing',task:'Grouping functions'},{tool:'Test model',task:'System hazards and constraints'}],
  }});
  const panel = host.querySelector('[aria-label="STPA activity"]');
  expect(panel.textContent).toContain('Test model');
  expect(panel.textContent).toContain('3 hazards · 9s elapsed');
  expect(panel.textContent).toContain('Grouping functions');
  act(() => root.unmount());
  host.remove();
});

it('shows JSON help for a fenced response and keeps the original text available', () => {
  const text = '```json\n{"scenario":{"id":"OS-01-TRANSFER"}}\n```';
  const {host,root} = renderPanel({method:'STPA-Scenario',progress:{
    error:true,scenarioRecovery:{index:0,total:1,responses:[text]},
  }});
  try {
    expect(host.textContent).toContain('scenario.id');
    expect(host.textContent).not.toContain('GROUP|ID');
    expect(host.querySelector('textarea[aria-label="Scenario response"]').value).toBe(text);
  } finally {act(()=>root.unmount());host.remove();}
});

it('previews citation edits, supports undo and requires a separate validation click', () => {
  const data = {
    scenario:{id:'OS-01',title:'Transfer',context:'Return',boundary:'Controller'},
    losses:[],hazards:[],
    controlActions:[{id:'CA-01',controller:'Scheduler',controlledProcess:'Drive',action:'Stop',
      analysisLevel:'Software interface refinement',evidenceStatus:'Call only',anchorRowIds:[2],
      guideApplicability:'Discrete',durationApplicable:false,allowAnchorFallback:true,noEvidenceStatus:'',boundaryReviewNote:false}],
    records:[{controlActionId:'CA-01',guide:'NP',context:'Return',unsafeAction:'Missing stop',
      hazardIds:['H-01'],causalScenario:'Queue delay',derivedConstraint:'Stop',verification:'Observe',sourceRowIds:[42],allocation:'Drive'}],
  };
  const original=JSON.stringify(data);
  const onRunAnalysis=jest.fn();
  const recovery={index:0,total:1,responses:[original],selections:[{ids:[2]}],
    evidenceRows:[[2,'Scheduler','Stop','Drive']],citationIssues:[{index:0}]};
  const {host,root}=renderPanel({method:'STPA-Scenario',onRunAnalysis,progress:{error:true,scenarioRecovery:recovery}});
  const press=label=>act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent.includes(label)).click());
  const field=host.querySelector('textarea[aria-label="Scenario response"]');
  try {
    expect(host.textContent).toContain('outside selected evidence: 42');
    expect(host.textContent).toContain('Scheduler → Stop → Drive');
    press('Apply proposed source edits');
    expect(JSON.parse(field.value).records[0].sourceRowIds).toEqual([]);
    press('Restore text before source edits');
    expect(field.value).toBe(original);
    expect(onRunAnalysis).not.toHaveBeenCalled();
  } finally { act(()=>root.unmount());host.remove(); }
});

describe('Scenario-first source inventory', () => {
  const {lineItemResults}=require('./ScenarioLineItems');
  const sources=[['Function (From)','Control Action','Function (To)'],
    ...Array.from({length:80},(_,i)=>['Publisher','Update '+(i+2),'Display'])];
  const sheets={'Functional Decomposition':sources,
    Summary:[['Operational Context ID','UCA / SD ID','Source Records (Header = 1)'],
      ['a','SD-001','2; 81'],['a','SD-002','2'],['a','UCA-003',''],['b','SD-004','3']]};
  const latestRun={id:'inventory',hazardMethod:'STPA-Scenario',pipelineVersion:'scenario-stpa-v5',generatedSheets:sheets};
  it('shows one row per finding, then uncited records, without generation',()=>{
    const onRunAnalysis=jest.fn();
    const {host,root}=renderPanel({method:'STPA-Scenario',latestRun,onRunAnalysis});
    const select=label=>act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent===label).click());
    try {
      expect(host.textContent).toContain('Summary');
      select('Coverage');
      expect(host.textContent).toContain('Source citation coverage · 3.8%');
      const rows=()=>host.querySelectorAll('[aria-label="Source line item results"] tbody tr');
      expect(rows()).toHaveLength(81);
      expect([...rows()].slice(0,4).map(tr=>tr.cells[1].textContent)).toEqual(['SD-001','SD-002','UCA-003','SD-004']);
      expect(rows()[0].textContent).toContain('Update 81');
      expect(rows()[0].textContent).not.toContain('SD-002');
      expect(rows()[2].textContent).toContain('No source');
      expect(host.textContent).toContain('3 cited · 77 uncited');
      const status=host.querySelector('[aria-label="Line item status"]');
      act(()=>{status.value='No finding citation';status.dispatchEvent(new Event('change',{bubbles:true}));});
      expect(rows()).toHaveLength(77);
      select('Detailed Findings (4)');
      expect(rows()).toHaveLength(0);
      expect(host.textContent).toContain('Summary');
      select('Coverage');
      expect(rows()).toHaveLength(81);
      expect(onRunAnalysis).not.toHaveBeenCalled();
    } finally {act(()=>root.unmount());host.remove();}
  });
  it('recomputes links per context without losing unreferenced or repeated source rows',()=>{
    const result=lineItemResults(sheets,'a');
    expect(result).toMatchObject({findings:3,cited:2,unlinked:1});
    expect(result.rows[0][5]).toBe('2; 81');
    expect(result.rows[1][5]).toBe('2');
    expect(result.rows[3][9]).toBe('No finding citation');
    expect(lineItemResults(sheets,'b').rows[1][9]).toBe('No finding citation');
    expect(lineItemResults({...sheets,Summary:sheets.Summary.slice(0,1)},'all').rows).toHaveLength(80);
  });
  it('exports each finding once and opens the selected source even with shared functions and filtered rows',()=>{
    const ScenarioLineItems=require('./ScenarioLineItems').default;
    const host=document.createElement('div'), root=createRoot(host);
    const onExport=jest.fn(), open=jest.fn();
    const trace=n=>JSON.stringify(['repo','functional-relationship:'+n]);
    const run={generatedSheets:{
      'Functional Decomposition':sources.map((row,i)=>[...row,i?trace(i+1):'Trace ID']),
      Summary:[...sheets.Summary.map((row,i)=>[...row,i?(i===4?'OS-02':'OS-01'):'Scenario ID',
        i?'Deviation '+i:'Unsafe Control Action',i?'Safety — Related':'Safety Significance'])],
    }};
    try {
      act(()=>root.render(<ScenarioLineItems run={run} contextId="all" onExport={onExport} onOpenArchitectureTarget={open}/>));
      expect(host.textContent).toContain('OS-01 · 3');
      expect(host.textContent).toContain('OS-02 · 1');
      const status=host.querySelector('[aria-label="Line item status"]');
      act(()=>{status.value='Cited';status.dispatchEvent(new Event('change',{bubbles:true}));});
      const rows=host.querySelectorAll('tbody tr');
      expect(rows).toHaveLength(3);
      expect(host.querySelectorAll('thead th')[3].textContent).toBe('Safety Significance');
      expect(rows[0].cells[3].textContent).toBe('Safety — Related');
      for (const [i,mode] of ['from','edge','to'].entries()) {
        const buttons=rows[0].cells[i+6].querySelectorAll('button[aria-label*="Functional diagram view"]');
        expect(buttons).toHaveLength(2);
        act(()=>buttons[1].click());
        expect(open).toHaveBeenLastCalledWith(expect.objectContaining({traceId:trace(81),mode}));
      }
      act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Export matching line items').click());
      expect(onExport.mock.calls[0][0][1][3]).toBe("Safety — Related");
      expect(onExport.mock.calls[0][0].slice(1).map(row=>row.slice(0,3))).toEqual([
        ['OS-01','SD-001','Deviation 1'],['OS-01','SD-002','Deviation 2'],['OS-02','SD-004','Deviation 4']]);
    } finally {act(()=>root.unmount());}
  });
  it('reports missing or corrupt saved links instead of showing misleading status',()=>{
    expect(()=>lineItemResults({},'all')).toThrow(/source inventory/);
    expect(()=>lineItemResults({...sheets,Summary:[sheets.Summary[0],['a','SD-005','82']]},'all')).toThrow(/invalid source/);
  });
  it('loads the complete saved sheet for paged v4 results, including sources beyond the current page',async()=>{
    const store=require('./codeArchitectureHazardStore');
    const resolve=jest.spyOn(store,'resolveCodeArchitectureHazardRun').mockResolvedValue(latestRun);
    const {host,root}=renderPanel({method:'STPA-Textbook',
      latestRun:{...latestRun,pipelineVersion:'scenario-stpa-v4',generatedSheets:undefined},
      tablePage:{unfilteredTotal:4,controls:<span>Finding search</span>,rows:[]}});
    try {
      await act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Coverage').click());
      expect(resolve).toHaveBeenCalled();
      expect(host.textContent).toContain('80 eligible line items');
      expect(host.textContent).not.toContain('Finding search');
      expect(host.textContent).toContain('Update 81');
    } finally {resolve.mockRestore();act(()=>root.unmount());host.remove();}
  });
});

it('keeps incomplete responses separate, rechecks locally and restores only the selected tab scope',()=>{
  const onRunAnalysis=jest.fn();
  const props={method:'STPA-Scenario',csvProjectId:'synthetic',csvRepoId:'source',onRunAnalysis};
  const sample={
    scenario:{title:'Test',context:'Synthetic',boundary:'Display'},
    losses:[{id:'L-01',description:'Missing report'}],
    hazards:[{id:'H-01',description:'Blank display',systemConstraint:'Publish updates',lossIds:['L-01']}],
    controlActions:[{controller:'Writer',controlledProcess:'Display',action:'Update',
      analysisLevel:'Software interface refinement',evidenceStatus:'Test',anchorRowIds:[2],guideApplicability:'Discrete',
      allowAnchorFallback:false,noEvidenceStatus:'',boundaryReviewNote:false,
      NP:[{context:'Update',unsafeAction:'Absent',hazardIds:['H-01'],causalScenario:'Timeout',
        derivedConstraint:'Show message',allocation:'Display',verification:'Test timeout',sourceRowIds:[2]}],
      P:[],T:[],D:[]}],
  };
  const original=JSON.stringify(sample);
  const recovery={scope:'test-scope',responses:['previous',original],originals:['previous',original],index:1,total:3,
    selections:[{ids:[2]},{ids:[2]}],coverage:{required:3,covered:1}};
  const {host,root}=renderPanel({...props,progress:{scenarioRecovery:recovery}});
  const button=label=>[...host.querySelectorAll('button')].find(item=>item.textContent.includes(label));
  const remount=project=>act(()=>root.render(<CodeArchitectureHazardPanel {...props} csvProjectId={project} key={project}/>));
  const {checkpointKey}=require('./scenarioStpaCheckpoint');
  const key=checkpointKey('synthetic','source','all');
  try{
    expect(host.textContent).toContain('1 of 3 required combinations');
    expect(host.textContent).toContain('controlActions[0].P');
    expect(host.textContent).toContain('controlActions[0].T');
    expect(button('Validate and generate').disabled).toBe(true);
    act(()=>button('Save incomplete copy').click());
    expect(JSON.parse(sessionStorage.getItem(key)).responses).toEqual(['previous',original]);
    remount('other');
    expect(button('Restore for local review')).toBeUndefined();
    remount('synthetic');
    act(()=>button('Restore for local review').click());
    const field=host.querySelector('[aria-label="Scenario response"]');
    expect(field.value).toBe(original);
    const action=sample.controlActions[0];
    action.P=[{...action.NP[0],unsafeAction:'Wrong value'}];
    action.T=[{...action.NP[0],unsafeAction:'Late'}];
    act(()=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,JSON.stringify(sample));
      field.dispatchEvent(new Event('input',{bubbles:true}));
    });
    expect(host.textContent).toContain('Local checks passed');
    expect(button('Validate and generate').disabled).toBe(false);
    expect(onRunAnalysis).not.toHaveBeenCalled();
    act(()=>button('Validate and generate').click());
    expect(onRunAnalysis).toHaveBeenCalledTimes(1);
    const resumed=onRunAnalysis.mock.calls[0][1].scenarioRecovery;
    expect(resumed.originals).toEqual(['previous',original]);
    expect(resumed.responses).toEqual(['previous',JSON.stringify(sample)]);
  } finally {sessionStorage.removeItem(key);act(()=>root.unmount());host.remove();}
});

it('requires an explicit retry for an invalid seven-guide response and preserves earlier requests',()=>{
  const onRunAnalysis=jest.fn();
  const recovery={version:6,scope:'example',responses:['previous','{}'],index:1,total:4,split:true,
    selections:[{ids:[2]},{ids:[3]}]};
  const {host,root}=renderPanel({method:'STPA-Scenario',onRunAnalysis,progress:{scenarioRecovery:recovery}});
  try {
    const retry=[...host.querySelectorAll('button')].find(button=>button.textContent.includes('Regenerate failed request'));
    expect(retry.textContent).toContain('3 paid requests possible');
    expect(onRunAnalysis).not.toHaveBeenCalled();
    act(()=>retry.click());
    expect(onRunAnalysis).toHaveBeenCalledWith('STPA-Scenario',{scenarioRecovery:{...recovery,regenerateLast:true}});
  } finally {act(()=>root.unmount());host.remove();}
});

it('shows all seven saved guide decisions for the selected scenario, including exclusions',async()=>{
  const {CODE_ARCHITECTURE_STPA_GUIDE_PHRASES:phrases}=require('./codeArchitectureHazardUtils');
  const sheet=[['Operational Context ID','Control Action ID','Control Action','Action records','Guide Phrase','Applicable','Rationale'],
    ...['a','b'].flatMap(id=>phrases.map((phrase,i)=>[id,'CA-01','Publish','2',phrase,i<5?'Yes':'No',id+' decision '+i]))];
  const latestRun={id:'example',hazardMethod:'STPA-Scenario',pipelineVersion:'scenario-stpa-v6',generatedSheets:{
    'Guide Phrase Decisions':sheet,'Functional Decomposition':[['Function (From)','Control Action','Function (To)'],['Writer','Publish','Display']],
    Summary:[['Operational Context ID','UCA / SD ID','Source Records (Header = 1)'],['a','SD-001','2']]}};
  const {host,root}=renderPanel({method:'STPA-Scenario',latestRun,selectedOperationalContextId:'a'});
  try {
    act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Coverage').click());
    const summary=[...host.querySelectorAll('summary')].find(el=>el.textContent.includes('Guide phrase decisions'));
    expect(summary.textContent).toContain('(7)');
    await act(async()=>{summary.click();await new Promise(resolve=>setTimeout(resolve,10));});
    const rows=host.querySelectorAll('[aria-label="Guide phrase decisions"] tbody tr');
    expect(rows).toHaveLength(7);
    expect([...rows].map(row=>row.cells[4].textContent)).toEqual(phrases);
    expect(rows[6].textContent).toContain('Noa decision 6');
  } finally {act(()=>root.unmount());host.remove();}
});

it('pages large scenario inventories locally and exports matching items across all pages',()=>{
  const ScenarioLineItems=require('./ScenarioLineItems').default;
  const sources=[['Function (From)','Control Action','Function (To)'],
    ...Array.from({length:431},(_,i)=>['Publisher','Update '+(i+2),'Display'])];
  const run={generatedSheets:{'Functional Decomposition':sources,
    Summary:[['Operational Context ID','UCA / SD ID','Source Records (Header = 1)','Scenario Part'],
      ['a','SD-001','432','2 of 2']]}};
  const host=document.createElement('div');
  const root=createRoot(host);
  const onExport=jest.fn();
  const click=label=>act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent===label).click());
  try {
    act(()=>root.render(<ScenarioLineItems run={run} contextId="all" onExport={onExport}/>));
    expect(host.textContent).toContain('analyzed in parts');
    expect(host.querySelectorAll('tbody tr')).toHaveLength(200);
    click('Next page');
    click('Next page');
    expect(host.querySelectorAll('tbody tr')).toHaveLength(31);
    expect(host.textContent).toContain('Update 431');
    click('Export matching line items');
    expect(onExport.mock.calls[0][0]).toHaveLength(432);
    const status=host.querySelector('[aria-label="Line item status"]');
    act(()=>{status.value='Cited';status.dispatchEvent(new Event('change',{bubbles:true}));});
    expect(host.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(host.textContent).toContain('Update 432');
  } finally {act(()=>root.unmount());}
});

it('semantic recovery resumes a saved response without exposing a model-output editor',()=>{
  const onRunAnalysis=jest.fn();
  const recovery={version:6,scope:'synthetic',responses:['first','{}'],index:1,total:4,split:true,
    semanticPlan:{catalog:{}},selections:[{ids:[2]},{ids:[3]}]};
  const {host,root}=renderPanel({method:'STPA-Scenario',onRunAnalysis,progress:{scenarioRecovery:recovery}});
  try {
    expect(host.querySelector('[aria-label="Scenario response"]')).toBeNull();
    const resume=[...host.querySelectorAll('button')].find(b=>b.textContent.includes('Resume automatic recovery'));
    expect(resume).toBeDefined();
    act(()=>resume.click());
    expect(onRunAnalysis).toHaveBeenCalledWith('STPA-Scenario',{scenarioRecovery:{...recovery,regenerateLast:true}});
  } finally {act(()=>root.unmount());host.remove();}
});

it('keeps saved results visible with a compact working mark during architecture loading',()=>{
  const {host,root}=renderPanel({
    hazardScope:{loading:true},latestRun:{generatedSheets:{Summary:[['Function'],['Saved function']]}},
  });
  try {
    expect(host.textContent).toContain('Summary');
    expect(host.textContent).toContain('Loading saved project architecture…');
    expect(host.querySelectorAll('.xhandle-working-mark img')).toHaveLength(1);
    expect(host.textContent).not.toContain('No current Functional model');
  } finally {act(()=>root.unmount());host.remove();}
});

it('shows measured architecture loading separately from analysis progress',()=>{
  const {host,root}=renderPanel({hazardScope:{loading:true,loadingPercent:42,loadingMessage:'Architecture rows loaded · 42%'}});
  try {
    expect(host.textContent).toContain('42%');
    expect(host.querySelector('progress[aria-label="Architecture rows loaded"]').value).toBe(42);
  } finally {act(()=>root.unmount());host.remove();}
});

it('opens grouped scenario results first and honors direct finding links including row zero',()=>{
  const latestRun={id:'example',hazardMethod:'STPA-Scenario',pipelineVersion:'scenario-stpa-v6',generatedSheets:{
    Summary:[['Scenario ID','UCA / SD ID','Hazard'],['OS-01','SD-01','H-01 Missing signal']]
  }};
  const {host,root}=renderPanel({latestRun});
  const tabs=()=>[...host.querySelectorAll('[aria-label="Scenario results view"] button')];
  const selected=()=>tabs().filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.textContent);
  try{
    expect(tabs().map(b=>b.textContent)).toEqual(['Hazard Groups','Detailed Findings (1)','Coverage']);
    expect(selected()).toEqual(['Hazard Groups']);
    act(()=>root.render(<CodeArchitectureHazardPanel latestRun={latestRun} highlightedRowIndex={0}/>));
    expect(selected()).toEqual(['Detailed Findings (1)']);
    expect(host.textContent).toContain('Summary');
  }finally{act(()=>root.unmount());host.remove();}
});

it('shows recovery notices on the default tab without showing detailed findings search',()=>{
  const latestRun={id:'saved',hazardMethod:'STPA-Scenario',pipelineVersion:'scenario-stpa-v6',generatedSheets:{
    Summary:[['Scenario ID','UCA / SD ID','Hazard'],['OS-01','SD-01','H-01 Missing signal']]
  }};
  const tablePage={unfilteredTotal:1,otherViewControls:<span>Inspect validated partial results</span>,controls:<span>Detailed search</span>};
  const {host,root}=renderPanel({latestRun,tablePage});
  try{
    expect(host.textContent).toContain('Inspect validated partial results');
    expect(host.textContent).not.toContain('Detailed search');
  }finally{act(()=>root.unmount());host.remove();}
});
