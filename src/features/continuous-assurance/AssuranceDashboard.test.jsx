import 'fake-indexeddb/auto';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import Dashboard from './AssuranceDashboard';
import {ActivityProvider,ActivitiesButton} from '../../components/activity/ActivityCenter';
import {assessRepository} from './repositoryAssessment';
import {assurancePreferenceKey, assuranceSourceId, enableCompletedRunAssurance} from './assuranceWorkflow';

jest.mock('../../components/generateFunctionalDecompositionFromGitHub',()=>({
  requestFunctionalFileImpact:jest.fn(),
  generateFunctionalDecompositionFromGitHub:jest.fn(async()=>{throw Error('Scoped analysis needs additional context');}),
}));
jest.mock('./createCodeDiffWorker',()=>()=>({postMessage(){},terminate(){}}));
jest.mock('./repositoryChangeHistory',()=>({...jest.requireActual('./repositoryChangeHistory'),captureRepositoryHistory:async()=>null}));
jest.mock('./repositoryAssessment',()=>({assessRepository:jest.fn()}));
global.IS_REACT_ACT_ENVIRONMENT=true;
global.TextEncoder=require('util').TextEncoder;
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
global.structuredClone=value=>require("v8").deserialize(require("v8").serialize(value));
function AssuranceDashboard(props){
  return <ActivityProvider><ActivitiesButton onOpenProject={props.onOpenProject}/><Dashboard {...props}/></ActivityProvider>;
}

test('explicit enablement records a check, pages its changes and restores history on reopen',async()=>{
  const props={projects:[{id:'p',name:'Example',repos:[{id:'s',owner:'example',repo:'source',branch:'main',commitSha:'a'.repeat(40)}]}]};
  assessRepository.mockResolvedValue({targetSha:'b'.repeat(40),baselineSha:'a'.repeat(40),outstanding:Array.from({length:75},(_,i)=>({kind:'modified',path:'path-'+i})),sinceLastCheck:null});
  const host=document.createElement('div'),root=createRoot(host);
  const button=name=>[...host.querySelectorAll('button')].find(b=>b.textContent===name);
  const settle=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,60));});
  try{
    act(()=>root.render(<AssuranceDashboard {...props}/>));await settle();
    act(()=>host.querySelector('input[type=checkbox]').click());await settle();
    expect(assessRepository).toHaveBeenCalledTimes(1);
    act(()=>button('Changes').click());await settle();
    expect(host.textContent).toContain('path-49');expect(host.textContent).not.toContain('path-50');
    act(()=>button('Next').click());await settle();expect(host.textContent).toContain('path-74');
    act(()=>root.render(null));act(()=>root.render(<AssuranceDashboard {...props}/>));await settle();
    act(()=>button('History').click());
    expect(host.querySelector('.as-document-history')).not.toBeNull();
    expect(host.querySelector('.as-history-tools details[open]')).toBeNull();
    expect(host.querySelector('.as-repository-history')).toBeNull();
    const log=host.querySelector('.as-history-tools details:last-child');
    act(()=>log.querySelector('summary').click());
    expect(log.open).toBe(true);
    expect(log.textContent).toContain('75 outstanding changes');
  } finally{act(()=>root.unmount());}
});

test('runner report must match the selected baseline and repeat paths are rejected',()=>{
 const {validateRunnerReport}=require('./RunnerSettings');
 const job={source:'sample',owner:'example',repo:'example',branch:'main',generation:2,baselineSha:'a'.repeat(40)};
 const report={...job,format:'xhandle-assurance-check-v1',at:Date.now(),targetSha:'b'.repeat(40),changes:[{kind:'modified',path:'src/control.py'}]};
 expect(validateRunnerReport(report,job)).toBe(report);
 expect(()=>validateRunnerReport({...report,generation:1},job)).toThrow('match');
 expect(()=>validateRunnerReport({...report,changes:[...report.changes,...report.changes]},job)).toThrow('Invalid');
});

test('selecting a changed file creates its recovery checkpoint and reaches merge and version history', async () => {
  const {openCbaIndexedDB, XHANDLE_IDB_CBA_STORE: store} = require('../code-architecture-assurance/codeArchitectureStorage');
  const {putRawRecord} = require('../code-architecture-storage/chunkedRecord');
  const {codeArchitectureRowsKey} = require('../code-architecture-assurance/codeArchitectureStorage');
  const acquisition = require('../code-architecture-context/codeSourceAcquisition');
  const read = jest.spyOn(acquisition, 'readGitHubSnapshotFile').mockResolvedValue({
    content:'def dispatch():\n    publish()\ndef publish():\n    pass\n', textDigest:'fixture-digest',
  });
  const project = {id:'review-ui', name:'Review example', repos:[{id:'source',owner:'example',repo:'control',branch:'main',commitSha:'a'.repeat(40)}]};
  const scope = codeArchitectureRowsKey(project.id, 'source');
  const db = await openCbaIndexedDB();
  await putRawRecord(db, store, scope, []);
  await putRawRecord(db, store, scope + ':metadata', {commitSha:'a'.repeat(40)});
  db.close();
  assessRepository.mockResolvedValue({targetSha:'b'.repeat(40),baselineSha:'a'.repeat(40),
    outstanding:[{kind:'added',path:'src/dispatch.py'}],sinceLastCheck:null});
  const host = document.createElement('div'), root = createRoot(host);
  const button = name => [...host.querySelectorAll('button')].find(item => item.textContent === name);
  async function waitFor(predicate) {
    for (let index = 0; index < 100; index++) {
      await act(async () => {await new Promise(resolve => setTimeout(resolve, 10));});
      if (predicate()) return;
    }
    throw Error(host.textContent);
  }
  try {
    act(() => root.render(<AssuranceDashboard projects={[project]}/>));
    await waitFor(() => button('Check for changes') && !button('Check for changes').disabled);
    act(() => button('Check for changes').click());
    await waitFor(() => host.textContent.includes('1 outstanding file'));
    act(() => button('Analysis').click());
    await waitFor(() => button('Review file update'));
    act(() => button('Review file update').click());
    await waitFor(() => button('Approve and merge file update') && !button('Approve and merge file update').disabled);
    expect(host.textContent).toContain('src/dispatch.py');
    expect(read.mock.calls[0][0].ref).toBe('b'.repeat(40));
    act(() => button('Approve and merge file update').click());
    await waitFor(() => host.textContent.includes('Merged ·'));
    expect(host.textContent).toContain('Merged ·');
    expect(host.textContent).toContain('Original ·');
  } finally {act(() => root.unmount());read.mockRestore();}
});

test('automatic mode is opt-in, applies detected no-impact changes, and persists the mode for this source',async () => {
  const {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE:store,codeArchitectureRowsKey} = require('../code-architecture-assurance/codeArchitectureStorage');
  const {putRawRecord,readRecord} = require('../code-architecture-storage/chunkedRecord');
  const project = {id:'auto-ui',name:'Automatic example',repos:[{id:'s',owner:'example',repo:'source',branch:'main',commitSha:'a'.repeat(40)}]};
  const scope = codeArchitectureRowsKey(project.id,'s'), db = await openCbaIndexedDB();
  await putRawRecord(db,store,scope,[]);await putRawRecord(db,store,scope + ':metadata',{commitSha:'a'.repeat(40)});
  assessRepository.mockResolvedValue({targetSha:'b'.repeat(40),baselineSha:'a'.repeat(40),outstanding:[{kind:'modified',path:'README.md'}]});
  const host = document.createElement('div'), root = createRoot(host);
  const settle = () => act(async () => {await new Promise(resolve => setTimeout(resolve,20));});
  const button = text => [...host.querySelectorAll('button')].find(item => item.textContent === text);
  function Workspace() {
    const [saved,setSaved] = React.useState(project);
    return <AssuranceDashboard projects={[saved]} onSourceUpdated={({revision}) => setSaved(current => ({
      ...current,repos:current.repos.map(repo => ({...repo,commitSha:revision.commitSha})),
    }))}/>;
  }
  try {
    act(() => root.render(<Workspace/>));await settle();
    let mode = host.querySelector('[aria-label="Automatic architecture updates"]');
    expect(mode.checked).toBe(false);
    act(() => mode.click());
    act(() => button('Check for changes').click());
    for (let index = 0; index < 100 && !host.textContent.includes('Only excluded files changed · baseline updated'); index++) await settle();
    expect(host.textContent).toContain('Only excluded files changed · baseline updated');
    await settle();await settle();
    expect(host.textContent).toContain('Only excluded files changed · baseline updated');
    expect(host.textContent).toContain('Unchanged files');
    expect((await readRecord(db,store,scope + ':metadata')).assuranceBaselineSha).toBe('b'.repeat(40));
    act(() => root.render(null));act(() => root.render(<AssuranceDashboard projects={[project]}/>));await settle();
    expect(host.querySelector('[aria-label="Automatic architecture updates"]').checked).toBe(true);
    act(() => button('History').click());
    let original;
    for (let index = 0; index < 100 && !original; index++) {
      await settle();original = [...host.querySelectorAll('button')].find(item => item.textContent.startsWith('Original ·'));
    }
    act(() => original.click());
    for (let index = 0; index < 100 && !button('Confirm source restoration'); index++) await settle();
    act(() => button('Confirm source restoration').click());
    for (let index = 0; index < 100 && !host.textContent.includes('Restored ·'); index++) await settle();
    expect(host.textContent).toContain('Restored ·');
    act(() => button('Overview').click());await settle();
    expect(host.querySelector('[aria-label="Automatic architecture updates"]').checked).toBe(false);
  } finally {act(() => root.unmount());db.close();}
});

test('a partially applied automatic update can continue in manual review against its latest version',async () => {
  const {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE:store,codeArchitectureRowsKey} = require('../code-architecture-assurance/codeArchitectureStorage');
  const {putRawRecord} = require('../code-architecture-storage/chunkedRecord');
  const {activeSourceRevision} = require('./sourceVersions');
  const project = {id:'partial-auto-ui',name:'Partial automatic example',repos:[{id:'s',owner:'example',repo:'source',branch:'main',commitSha:'a'.repeat(40)}]};
  const scope = codeArchitectureRowsKey(project.id,'s'), db = await openCbaIndexedDB();
  await putRawRecord(db,store,scope,[]);await putRawRecord(db,store,scope + ':metadata',{commitSha:'a'.repeat(40)});
  const acquisition=require('../code-architecture-context/codeSourceAcquisition');
  jest.spyOn(acquisition,'readGitHubSnapshotFile').mockImplementation(async({ref})=>({content:ref==='a'.repeat(40)?'enabled: false\n':'enabled: true\n'}));
  require('../../components/generateFunctionalDecompositionFromGitHub').requestFunctionalFileImpact.mockResolvedValue(JSON.stringify({classification:'configuration',impact:'possible',reason:'Runtime settings changed'}));
  assessRepository.mockResolvedValue({targetSha:'b'.repeat(40),baselineSha:'a'.repeat(40),outstanding:[
    {kind:'modified',path:'README.rst'},{kind:'modified',path:'settings.yaml'},
  ]});
  const host = document.createElement('div'), root = createRoot(host);
  const button = text => [...host.querySelectorAll('button')].find(item => item.textContent === text);
  async function waitFor(predicate) {
    for (let index = 0; index < 100; index++) {
      await act(async () => {await new Promise(resolve => setTimeout(resolve,10));});
      if (predicate()) return;
    }
    throw Error(host.textContent);
  }
  try {
    act(() => root.render(<AssuranceDashboard projects={[project]}/>));
    await waitFor(() => !button('Check for changes').disabled);
    const mode = host.querySelector('[aria-label="Automatic architecture updates"]');
    act(() => mode.click());
    act(() => button('Check for changes').click());
    await waitFor(() => host.textContent.includes('Review this file manually') && button('Check for changes') && !button('Check for changes').disabled);
    expect(await activeSourceRevision(scope)).toMatchObject({sequence:2,commitSha:'a'.repeat(40)});
    act(() => button('Changes').click());await waitFor(() => button('Review file update'));
    act(() => button('Review file update').click());
    await waitFor(() => host.querySelector('input:not([type=checkbox])'));
    act(() => {
      const input = host.querySelector('input:not([type=checkbox])');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Reviewed configuration impact');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    act(() => button('Stage no-change assessment').click());
    await waitFor(() => button('Confirm file review') && !button('Confirm file review').disabled);
    expect(host.textContent).not.toContain('Check for changes against the current baseline');
  } finally {act(() => root.unmount());db.close();}
});

test('a scoped automatic failure offers an in-place retry that completes without advancing the failed baseline',async()=>{
 const {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE:STORE,codeArchitectureRowsKey}=require('../code-architecture-assurance/codeArchitectureStorage');
 const {putRawRecord,readRecord}=require('../code-architecture-storage/chunkedRecord');
 const {generateFunctionalDecompositionFromGitHub:generate}=require('../../components/generateFunctionalDecompositionFromGitHub');
 const project={id:'retry-example',name:'Retry example',repos:[{id:'source',owner:'example',repo:'control',branch:'main',commitSha:'a'.repeat(40)}]};
 const scope=codeArchitectureRowsKey(project.id,'source'),db=await openCbaIndexedDB();
 await putRawRecord(db,STORE,scope+':run',{sourceFileTypes:['.cpp']});
 await putRawRecord(db,STORE,scope,[]);await putRawRecord(db,STORE,scope+':metadata',{commitSha:'a'.repeat(40)});
 assessRepository.mockResolvedValue({targetSha:'b'.repeat(40),baselineSha:'a'.repeat(40),outstanding:[{kind:'added',path:'logic.cpp'}]});
 generate.mockRejectedValueOnce(Object.assign(new Error('Incomplete table'),{code:'SOURCE_ANALYSIS_INCOMPLETE'}))
  .mockResolvedValueOnce({rows:[],metadata:{commitSha:'b'.repeat(40),sourceAnalysis:{manifestKey:'synthetic-manifest'}}});
 const host=document.createElement('div'),root=createRoot(host),settle=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
 const button=text=>[...host.querySelectorAll('button')].find(item=>item.textContent===text);
 async function waitFor(test){for(let n=0;n<120;n++){await settle();if(test())return;}throw Error(host.textContent);}
 try{
  act(()=>root.render(<AssuranceDashboard projects={[project]}/>));await settle();
  act(()=>host.querySelector('[aria-label="Automatic architecture updates"]').click());
  act(()=>button('Check for changes').click());
  await waitFor(()=>button('Retry automatic update')&&!button('Retry automatic update').disabled);
  expect((await readRecord(db,STORE,scope+':metadata')).commitSha).toBe('a'.repeat(40));
  expect(host.textContent).toContain('Scoped analysis could not finish for logic.cpp');
  act(()=>button('Retry automatic update').click());
  await waitFor(()=>host.textContent.includes('Architecture baseline updated'));
  expect((await readRecord(db,STORE,scope+':metadata')).assuranceBaselineSha).toBe('b'.repeat(40));
  expect(button('Retry automatic update')).toBeUndefined();
 }finally{act(()=>root.unmount());db.close();}
});


test('project navigation opens its active repository instead of the first project and never substitutes an unrelated project', async () => {
  const onOpenProject = jest.fn();
  const projects = [
    {id:'first', name:'First project', repos:[{id:'first-source',owner:'example',repo:'first',branch:'main'}]},
    {id:'target', name:'Target project', repos:[{id:'other',owner:'example',repo:'other',branch:'main'}, {id:'active',owner:'example',repo:'active',branch:'main'}]},
    {id:'empty', name:'Empty project', repos:[]},
  ];
  const host=document.createElement('div'), root=createRoot(host);
  try {
    await act(async()=>{root.render(<AssuranceDashboard projects={projects} initialProjectId="target" initialRepoId="active" onOpenProject={onOpenProject}/>);await new Promise(resolve=>setTimeout(resolve,60));});
    expect(host.textContent).toContain('Target project · example/active');
    expect(host.textContent).not.toContain('First project · example/first');
    const menu = host.querySelector('[aria-label="Continuous assurance project actions"]').closest('details');
    for (const [label, view] of [['Architecture', 'architecture'], ['Table', 'table']]) {
      menu.setAttribute('open', '');
      act(() => [...menu.querySelectorAll('button')].find(button => button.textContent === label).click());
      expect(onOpenProject).toHaveBeenLastCalledWith({projectId:'target', repoId:'active', view});
      expect(menu.hasAttribute('open')).toBe(false);
    }

    await act(async()=>{root.render(<AssuranceDashboard key="empty" projects={projects} initialProjectId="empty"/>);});
    expect(host.textContent).toContain('Choose an architecture source');
    expect(host.textContent).not.toContain('First project · example/first');
  } finally {act(()=>root.unmount());}
});

test('Activities follows scoped progress, opens the monitored project and records a stop',async()=>{
  const project={id:'activity',name:'Example',repos:[{id:'source',owner:'example',repo:'control',branch:'main',commitSha:'a'.repeat(40)}]};
  const onOpenProject=jest.fn();
  assessRepository.mockResolvedValue({targetSha:'b'.repeat(40),baselineSha:'a'.repeat(40),outstanding:[]});
  const run=jest.spyOn(require('./automaticArchitectureUpdate'),'runAutomaticArchitectureUpdate')
    .mockImplementationOnce(({onProgress,signal})=>new Promise(resolve=>{
      onProgress({status:'running',phase:'Preparing scoped analysis'});
      onProgress({status:'running',phase:'Analyzing changed source',path:'src/control.js',completed:2,total:5,totalChunks:3,completedChunks:1});
      signal.addEventListener('abort',()=>resolve());
    }));
  const host=document.createElement('div'),root=createRoot(host);
  const click=name=>act(()=>[...host.querySelectorAll('button')].find(item=>item.textContent===name).click());
  const dropdown=()=>document.querySelector('#activities-dropdown');
  try{
    act(()=>root.render(<AssuranceDashboard projects={[project]} onOpenProject={onOpenProject}/>));
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,60));});
    act(()=>host.querySelector('[aria-label="Automatic architecture updates"]').click());
    click('Activities');
    click('Check for changes');
    expect(dropdown().textContent).toContain('Checking repository changes');
    for(let i=0;i<50 && !run.mock.calls.length;i++)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
    expect(dropdown().textContent).toContain('src/control.js');
    expect(dropdown().textContent).toContain('2 / 5 files · 1 / 3 chunks saved');
    expect(dropdown().querySelector('[role=progressbar]').getAttribute('aria-valuenow')).toBe('40');
    act(()=>[...dropdown().querySelectorAll('button')].find(item=>item.textContent==='Example · Continuous Assurance').click());
    expect(onOpenProject).toHaveBeenCalledWith(expect.objectContaining({workspace:'continuous-assurance',id:'activity',repoId:'source'}));
    click('Activities');
    click('Stop automatic update');
    for(let i=0;i<50 && !dropdown().textContent.includes('canceled');i++)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
    expect(dropdown().textContent).toContain('canceled');
    expect(dropdown().querySelector('[role=progressbar]')).toBeNull();
  }finally{act(()=>root.unmount());run.mockRestore();}
});

test('a running check survives leaving the workspace and viewing another source, then finishes in the background',async()=>{
  const project={id:'background',name:'Example',repos:[{id:'source',owner:'example',repo:'control',branch:'main',commitSha:'a'.repeat(40)}]};
  const other={id:'alternative',name:'Other',repos:[{id:'other',owner:'example',repo:'other',branch:'main'}]};
  const projects=[project,other],onSourceUpdated=jest.fn();
  const revision={sequence:1,commitSha:'b'.repeat(40)};
  assessRepository.mockResolvedValue({targetSha:revision.commitSha,baselineSha:project.repos[0].commitSha,outstanding:[]});
  let finish;
  const run=jest.spyOn(require('./automaticArchitectureUpdate'),'runAutomaticArchitectureUpdate')
    .mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const host=document.createElement('div'),root=createRoot(host);
  const render=(visible,target=project)=>act(()=>root.render(<AssuranceDashboard projects={projects} visible={visible}
    initialProjectId={target.id} initialRepoId={target.repos[0].id} initialBranch={target===project?'release':'main'}
    onSourceUpdated={onSourceUpdated}/>));
  const click=name=>act(()=>[...host.querySelectorAll('button')].find(item=>item.textContent===name).click());
  const waitFor=async predicate=>{
    for(let i=0;i<100 && !predicate();i++)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
    expect(Boolean(predicate())).toBe(true);
  };
  try{
    render(true);
    await waitFor(()=>host.textContent.includes('Check for changes'));
    act(()=>host.querySelector('[aria-label="Automatic architecture updates"]').click());
    click('Check for changes');
    await waitFor(()=>finish);
    const {signal,onProgress}=run.mock.calls[0][0];
    render(false);
    expect(host.querySelector('.assurance')).toBeNull();
    expect(signal.aborted).toBe(false);
    act(()=>onProgress({status:'running',phase:'Analyzing changed source',path:'src/control.js',completed:3,total:5,plan:{baselineSha:project.repos[0].commitSha,targetSha:revision.commitSha}}));
    click('Activities');
    expect(document.querySelector('#activities-dropdown').textContent).toContain('3 / 5 files');
    render(true,other);
    expect(host.textContent).toContain('Other · example/other');
    expect(host.textContent).not.toContain('src/control.js');
    render(true);
    expect(host.textContent).toContain('3 / 5 files');
    expect(host.textContent).toContain('src/control.js');
    expect(signal.aborted).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    render(false);
    await act(async()=>finish({revision,files:5}));
    await waitFor(()=>onSourceUpdated.mock.calls.length);
    expect(onSourceUpdated).toHaveBeenCalledWith(expect.objectContaining({projectId:project.id,repo:expect.objectContaining({branch:'release'}),revision}));
    expect(document.querySelector('#activities-dropdown').textContent).toContain('Architecture baseline updated');
  }finally{act(()=>root.unmount());run.mockRestore();}
});

test('nightly monitoring uses the selected repository review mode once when due',async()=>{
  const project={id:'nightly',name:'Example',repos:[{id:'r',owner:'example',repo:'source',branch:'main',commitSha:'a'.repeat(40)}]};
  const key='xhandle:continuous-assurance:schedule:'+JSON.stringify([project.id,'r','main']);
  const dueKey=key+':next:nightly',modeKey=key+':architecture-updates';
  const due=new Date();
  due.setHours(24,0,0,0);
  localStorage.setItem(key,JSON.stringify({enabled:true,frequency:'nightly'}));
  localStorage.setItem(modeKey,'automatic');
  localStorage.setItem(dueKey,String(due.getTime()));
  const clock=jest.spyOn(Date,'now').mockReturnValue(due.getTime()-1000);
  const intervals=jest.spyOn(window,'setInterval');
  const run=jest.spyOn(require('./automaticArchitectureUpdate'),'runAutomaticArchitectureUpdate')
    .mockRejectedValue(Error('synthetic stop'));
  assessRepository.mockResolvedValue({targetSha:'b'.repeat(40),baselineSha:'a'.repeat(40),
    outstanding:[{kind:'modified',path:'src/changed.js'}],sinceLastCheck:null});
  const host=document.createElement('div'),root=createRoot(host);
  const wait=async predicate=>{
    for(let i=0;i<100;i++){
      await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
      if(predicate())return;
    }
    throw Error('Dashboard did not settle');
  };
  try{
    act(()=>root.render(<AssuranceDashboard projects={[project]}/>));
    const checkbox=()=>host.querySelector('.as-update-policy input');
    await wait(()=>checkbox()&&!checkbox().disabled);
    const tick=intervals.mock.calls.find(([,ms])=>ms===30000)[0];
    act(()=>checkbox().click());
    act(()=>tick());
    expect(run).not.toHaveBeenCalled();
    clock.mockReturnValue(due.getTime());
    act(()=>tick());
    await wait(()=>host.textContent.includes('synthetic stop')&&!checkbox().disabled);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({repositoryMode:true}));
    expect(Number(localStorage.getItem(dueKey))).toBeGreaterThan(due.getTime());
    act(()=>tick());
    expect(run).toHaveBeenCalledTimes(1);
  }finally{
    act(()=>root.unmount());
    run.mockRestore();intervals.mockRestore();clock.mockRestore();
    for(const item of [key,modeKey,dueKey])localStorage.removeItem(item);
  }
});

test('an enrolled end-to-end source checks for changes with the workspace hidden',async()=>{
  const project={id:'enrolled-example',name:'Example',repos:[{
    id:'r',owner:'example',repo:'source',branch:'main',commitSha:'a'.repeat(40),
  }]};
  const repo=project.repos[0];
  const {codeArchitectureRowsKey,writeCbaRowsToIndexedDB}=require('../code-architecture-assurance/codeArchitectureStorage');
  const scope=codeArchitectureRowsKey(project.id,repo.id);
  expect(await writeCbaRowsToIndexedDB(scope,[{from:'Sampler',action:'Send data',to:'Monitor'}])).toBe(true);
  await enableCompletedRunAssurance({project,repo,plan:{id:'fixture',options:{software:true},completed:{}}});
  const source=assuranceSourceId(project,repo);
  const key=assurancePreferenceKey(source),dueKey=key+':next:nightly';
  localStorage.setItem(dueKey,String(Date.now()-1000));
  assessRepository.mockClear();
  assessRepository.mockResolvedValue({targetSha:repo.commitSha,baselineSha:repo.commitSha,outstanding:[],sinceLastCheck:[]});
  const run=jest.spyOn(require('./automaticArchitectureUpdate'),'runAutomaticArchitectureUpdate')
    .mockResolvedValue({files:0,revision:{sequence:0,commitSha:repo.commitSha}});
  const host=document.createElement('div'),root=createRoot(host);
  try{
    act(()=>root.render(<AssuranceDashboard projects={[project]} visible={false} assuranceRuntime={{}}/>));
    for(let count=0;count<100 && !run.mock.calls.length;count++){
      await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
    }
    expect(assessRepository).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({scope}));
    expect(host.querySelector('.assurance')).toBeNull();
    expect(Number(localStorage.getItem(dueKey))).toBeGreaterThan(Date.now());
  }finally{
    act(()=>root.unmount());
    run.mockRestore();
    for(const item of [key,key+':architecture-updates',dueKey,'xhandle:continuous-assurance:workflow:'+source])localStorage.removeItem(item);
  }
});

test('repair continues while the dashboard is hidden and reports completion without requiring file counts',async()=>{
  const project={id:'repair',name:'Example',repos:[{id:'source',owner:'example',repo:'control',branch:'main',commitSha:'a'.repeat(40)}]};
  const onSourceUpdated=jest.fn(),host=document.createElement('div'),root=createRoot(host);
  const checkpoint=jest.spyOn(require('./sourceCheckpoints'),'originalSourceCheckpoint').mockResolvedValue({rowCount:4});
  let finish;
  const run=jest.spyOn(require('./savedRepositoryUpdate'),'repairArchitecture').mockImplementationOnce(
    ()=>new Promise(resolve=>{finish=resolve;}));
  const render=visible=>act(()=>root.render(<AssuranceDashboard projects={[project]} visible={visible}
    onOpenProject={jest.fn()} onSourceUpdated={onSourceUpdated}/>));
  const wait=async test=>{
    for(let i=0;i<80&&!test();i++)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
    expect(Boolean(test())).toBe(true);
  };
  try{
    render(true);
    const button=()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Repair architecture');
    await wait(()=>button()&&!button().disabled);
    act(()=>button().click());
    await wait(()=>finish);
    render(false);
    const {signal,onProgress}=run.mock.calls[0][0];
    expect(signal.aborted).toBe(false);
    act(()=>onProgress({phase:'Checking functional inputs',path:'sample'}));
    render(true);
    expect(host.textContent).toContain('Checking functional inputs');
    await act(async()=>finish({revision:{sequence:2,commitSha:project.repos[0].commitSha},
      functional:{active:4,processed:1},counts:{new:1,modified:0,removed:0,impacted:0}}));
    expect(host.textContent).toContain('Architecture repaired at the saved baseline');
    expect(onSourceUpdated).toHaveBeenCalledTimes(1);
  }finally{act(()=>root.unmount());run.mockRestore();checkpoint.mockRestore();}
});

test('assurance areas retain source and software tab and open the scoped downstream workspaces',async()=>{
  const settle=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,45));});
  const project={id:'area-project',name:'Sample',repos:[{id:'area-source',owner:'example',repo:'source',branch:'main'}]};
  const host=document.createElement('div'),root=createRoot(host),onOpenProject=jest.fn();
  const click=async label=>{
    const button=[...host.querySelectorAll('button')].find(item=>item.textContent===label);
    expect(button).toBeDefined();
    await act(async()=>{button.click();});
    await settle();
  };
  try{
    act(()=>root.render(<AssuranceDashboard projects={[project]} onOpenProject={onOpenProject}/>));
    await settle();
    await click('History');
    for(const [area,action,view] of [['Safety Analysis','Open STPA','safety'],['Design Artifacts','Open Design Management','design']]){
      await click(area);
      expect(host.textContent).not.toContain('Check for changes');
      await click(action);
      expect(onOpenProject).toHaveBeenLastCalledWith(expect.objectContaining({projectId:project.id,repoId:'area-source',view}));
    }
    await click('Software Architecture');
    expect(host.querySelector('[aria-label="Continuous Assurance views"] [aria-pressed="true"]').textContent).toBe('History');
  }finally{act(()=>root.unmount());}
});
