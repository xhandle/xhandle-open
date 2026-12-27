jest.mock('./softwareHazardSource', () => ({resolveSoftwareHazardSource:jest.fn(async ({current})=>current)}));
global.IS_REACT_ACT_ENVIRONMENT = true;
jest.mock('./artifactAI', () => ({DERIVE_BY_KIND:{'software-requirements':jest.fn(),'system-requirements':jest.fn()}}));
jest.mock('./artifactUtils', () => ({...jest.requireActual('./artifactUtils'),ensureArtifactStorageReady:jest.fn(async()=>{}),loadArtifactRows:jest.fn(()=>[]),loadArtifactRowsAsync:jest.fn(),saveArtifactRowsAsync:jest.fn(async()=>{})}));
jest.mock('./useArtifactReview', () => ({useArtifactReview:()=>({reviewItems:[],reviewByRow:{},reviewDrawerOptions:{}})}));
jest.mock('../../components/activity/ActivityCenter', () => ({useActivityCenter:()=>({startActivity:jest.fn(),updateActivity:jest.fn(),finishActivity:jest.fn()})}));
jest.mock('./EngineeringArtifactTable', () => ({__esModule:true,default:({rows})=><div data-testid="rows">{rows.map(row=>row.requirementText).join('|')}</div>}));
const React=require('react');
const {act}=React;
const {createRoot}=require('react-dom/client');
const Panel=require('./EngineeringArtifactPanel').default;
const ActionsMenu=require('../../components/ActionsMenu').default;
const {DERIVE_BY_KIND}=require('./artifactAI');
const {loadArtifactRows,loadArtifactRowsAsync,saveArtifactRowsAsync}=require('./artifactUtils');
const props={kind:'software-requirements',project:{id:'p',name:'Example'},repo:{id:'r'},cbaRows:[{from:'A',action:'Command',to:'B'}]};
let root,host;
beforeEach(()=>{
 jest.clearAllMocks();loadArtifactRows.mockReturnValue([]);loadArtifactRowsAsync.mockResolvedValue([]);saveArtifactRowsAsync.mockResolvedValue();
 DERIVE_BY_KIND['software-requirements'].mockResolvedValue([{id:'SWR-001',requirementText:'The software shall retain the command.'}]);
 host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();});
async function generate(){await act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Derive from Functional Decomposition').click());}
test('the workspace menu owns requirement commands and stays open while changing the resume option', async () => {
  function Workspace() {
    const [target, setTarget] = React.useState(null);
    return <>
      <ActionsMenu label="Code architecture actions"><div ref={setTarget}/></ActionsMenu>
      <section aria-label="Software table"><Panel {...props} actionsTarget={target}/></section>
    </>;
  }
  await act(async () => root.render(<Workspace/>));
  const menu = host.querySelector('details');
  const content = host.querySelector('section[aria-label="Software table"]');
  expect(content.querySelector('h2')).toBeNull();
  expect(content.textContent).not.toMatch(/(?:Functional|CSU) table:/);
  const button = label => [...menu.querySelectorAll('button')].find(item => item.textContent === label);
  for (const label of ['Refresh Sources', 'Derive from Functional Decomposition', 'Add Requirement', 'Clear Contents']) {
    expect(button(label)).toBeDefined();
    expect([...content.querySelectorAll('button')].some(item => item.textContent === label)).toBe(false);
  }
  act(() => { menu.open = true; menu.querySelector('input').click(); });
  expect(menu.open).toBe(true);
  expect(menu.querySelector('input').checked).toBe(false);
  await act(async () => button('Derive from Functional Decomposition').click());
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(menu.querySelector('summary'));
  expect(DERIVE_BY_KIND['software-requirements']).toHaveBeenCalledTimes(1);
  expect(menu.querySelector('input').checked).toBe(false);
});

test('the standard derive button publishes the structured trace without inheriting an unrelated approval', async () => {
  loadArtifactRowsAsync.mockResolvedValue([{ id: 'SWR-001', internalId: 'old-row', requirementText: 'An approved requirement', approvedAt: '2026-01-01' }]);
  const proposal = { id: 'SWR-001', internalId: 'draft-row', requirementText: 'The intake shall reject invalid records.',
    engineeringObligation: { identity: 'stable-draft' }, obligationEvidence: [{ type: 'architecture', sourceId: 'FD-1', role: 'supports' }], approvedAt: null };
  DERIVE_BY_KIND['software-requirements'].mockResolvedValue([proposal]);
  await act(async () => root.render(<Panel {...props}/>));
  expect(host.textContent).not.toContain('Draft by obligation');
  await generate();
  expect(DERIVE_BY_KIND['software-requirements']).toHaveBeenCalledWith(expect.objectContaining({ cbaRows: props.cbaRows }));
  expect(saveArtifactRowsAsync).toHaveBeenCalledWith(props.kind, 'p', 'r', [expect.objectContaining(proposal)]);
});

test('leaving and reopening a running derivation keeps the button disabled and publishes saved results', async () => {
 let release;
 DERIVE_BY_KIND['software-requirements'].mockImplementation(() => new Promise(resolve => { release = resolve; }));
 await act(async () => root.render(<Panel {...props}/>));
 await generate();
 await act(async () => root.render(null));
 await act(async () => root.render(<Panel {...props}/>));
 const button = [...host.querySelectorAll('button')].find(b => b.textContent === 'Deriving...');
 expect(button.disabled).toBe(true);
 await act(async () => button.click());
 expect(DERIVE_BY_KIND['software-requirements']).toHaveBeenCalledTimes(1);
 loadArtifactRowsAsync.mockImplementation(async kind => kind === props.kind ? [{id:'SWR-001',requirementText:'Saved in background'}] : []);
 await act(async () => release([{id:'SWR-001',requirementText:'Saved in background'}]));
 // Real storage dispatches this after committing, even if the original panel unmounted.
 await act(async () => window.dispatchEvent(new CustomEvent('xhandle:code-architecture-assurance:changed', {detail:{kind:props.kind,projectId:'p',repoId:'r'}})));
 expect(host.textContent).toContain('Saved in background');
 expect([...host.querySelectorAll('button')].find(b => b.textContent === 'Derive from Functional Decomposition').disabled).toBe(false);
});
test('a delayed initial storage read cannot erase newly generated requirements',async()=>{
 let release;loadArtifactRowsAsync.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
 await act(async()=>root.render(<Panel {...props}/>));
 await generate();
 expect(host.textContent).toContain('The software shall retain the command.');
 await act(async()=>release([]));
 expect(host.textContent).toContain('The software shall retain the command.');
});
test('empty generation preserves existing requirements and reports failure',async()=>{
 loadArtifactRowsAsync.mockResolvedValue([{id:'SWR-001',requirementText:'Existing requirement'}]);
 DERIVE_BY_KIND['software-requirements'].mockResolvedValue([]);
 await act(async()=>root.render(<Panel {...props}/>));
 await generate();
 expect(host.textContent).toContain('Existing requirement');
 expect(host.textContent).toMatch(/no.*requirements.*generated/i);
 expect(saveArtifactRowsAsync).not.toHaveBeenCalled();
});

test('loading stored results does not start a save/reload feedback loop',async()=>{
 jest.useFakeTimers();
 try {
  loadArtifactRowsAsync.mockResolvedValue([{id:'SWR-001',requirementText:'Saved requirement'}]);
  await act(async()=>root.render(<Panel {...props}/>));
  await act(async()=>jest.advanceTimersByTime(1000));
  expect(saveArtifactRowsAsync).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Saved requirement');
 } finally {jest.useRealTimers();}
});

test('an older change-event reload cannot replace completed generation',async()=>{
 await act(async()=>root.render(<Panel {...props}/>));
 let release;let softwareReads=0;
 loadArtifactRowsAsync.mockImplementation(kind=>kind==='software-requirements' && ++softwareReads===1
  ? new Promise(resolve=>{release=resolve;}) : Promise.resolve([]));
 await act(async()=>window.dispatchEvent(new CustomEvent('xhandle:code-architecture-assurance:changed',
  {detail:{kind:props.kind,projectId:'p',repoId:'r'}})));
 await generate();
 await act(async()=>release([]));
 expect(host.textContent).toContain('The software shall retain the command.');
});

test.each(['system-requirements','subsystem-requirements','design-elements'])('%s loads its active results only once', async kind => {
 await act(async()=>root.render(<Panel {...props} kind={kind}/>));
 expect(loadArtifactRowsAsync.mock.calls.filter(([requested])=>requested===kind)).toHaveLength(1);
});

test('generated requirements survive leaving and reopening the panel',async()=>{
 const stored=new Map();
 loadArtifactRowsAsync.mockImplementation(async kind=>stored.get(kind)||[]);
 saveArtifactRowsAsync.mockImplementation(async(kind,_project,_repo,rows)=>{stored.set(kind,rows);});
 await act(async()=>root.render(<Panel {...props}/>));
 await generate();
 await act(async()=>root.render(null));
 await act(async()=>root.render(<Panel {...props}/>));
 expect(host.textContent).toContain('The software shall retain the command.');
});

test('failed storage load reports the error without autosaving an empty replacement',async()=>{
 jest.useFakeTimers();
 try {
  loadArtifactRows.mockReturnValue([{id:'SWR-001',requirementText:'Retained in memory'}]);
  loadArtifactRowsAsync.mockRejectedValue(new Error('Saved requirements are incomplete or damaged.'));
  const warn=jest.spyOn(console,'warn').mockImplementation(()=>{});
  await act(async()=>root.render(<Panel {...props}/>));
  await act(async()=>jest.advanceTimersByTime(1000));
  expect(host.textContent).toContain('incomplete or damaged');
  expect(host.textContent).toContain('Retained in memory');
  expect(saveArtifactRowsAsync).not.toHaveBeenCalled();
  warn.mockRestore();
 } finally {jest.useRealTimers();}
});

test('storage preflight failure prevents model requests',async()=>{
 const {ensureArtifactStorageReady}=require('./artifactUtils');
 ensureArtifactStorageReady.mockRejectedValueOnce(new Error('Requirements storage upgrade is blocked.'));
 await act(async()=>root.render(<Panel {...props}/>));
 await generate();
 expect(DERIVE_BY_KIND['software-requirements']).not.toHaveBeenCalled();
 expect(host.textContent).toContain('storage upgrade is blocked');
});

test('shows fallback and hazard-import diagnostics rather than an unqualified success',async()=>{
 const rows=[{id:'SWR-001',requirementText:'Fallback draft',source:'functional-derived-fallback'}];
 rows.derivationReport={fallbackRows:1,failures:['AI returned no usable software requirements.'],hazardRows:3,importedSafetyRows:0,excludedSafetyRows:2,missingRequirementRows:1};
 DERIVE_BY_KIND['software-requirements'].mockResolvedValue(rows);
 await act(async()=>root.render(<Panel {...props}/>));
 await generate();
 expect(host.textContent).toContain('Derivation incomplete.');
 expect(host.textContent).not.toMatch(/for review|needs review/i);
 expect(host.textContent).toContain('2 excluded by safety significance');
 expect(host.textContent).toContain('1 missing requirement text');
});


test('downstream derivation reloads authoritative requirements at click time and refreshes when their publication changes',async()=>{
 let source=[{id:'SWR-1',requirementText:'Earlier requirement'}];
 loadArtifactRowsAsync.mockImplementation(async kind=>kind==='software-requirements'?source:[]);
 DERIVE_BY_KIND['system-requirements'].mockResolvedValue([{id:'SYS-1',requirementText:'The system shall reject stale commands.'}]);
 await act(async()=>root.render(<Panel {...props} kind="system-requirements"/>));
 source=[{id:'SWR-2',requirementText:'Current paged requirement'}];
 await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Derive from Software Requirements').click());
 expect(DERIVE_BY_KIND['system-requirements']).toHaveBeenCalledWith(expect.objectContaining({softwareRequirements:source}));
 source=[];
 await act(async()=>window.dispatchEvent(new CustomEvent('xhandle:code-architecture-assurance:changed',{detail:{kind:'software-requirements',projectId:'p',repoId:'r'}})));
 expect([...host.querySelectorAll('button')].find(button=>button.textContent==='Derive from Software Requirements').disabled).toBe(true);
});
