import {PAGED_HAZARD} from './hazardRowIndex';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import useSavedHazardSelection,{selectionFromHazardRun} from './useSavedHazardSelection';
jest.mock('./codeArchitectureHazardStore',()=>({getLatestCodeArchitectureHazardRun:jest.fn()}));
global.IS_REACT_ACT_ENVIRONMENT=true;
beforeEach(()=>localStorage.clear());
const run={analysisScope:{mode:'selected',csciKeys:['source-a/control','source-b/planning']},selectedOperationalContextId:'scenario-one'};
function mount(readRun,prepareFirstPage){let value;const root=createRoot(document.createElement('div'));function Probe({id}){value=useSavedHazardSelection(id,{readRun,prepareFirstPage});return null;}return {render:async(id)=>{await act(async()=>root.render(<Probe id={id}/>));},get:()=>value,close:()=>act(()=>root.unmount())};}
test('restores existing partial run selections using a paged read and prefers its pending attempt',async()=>{
 const read=jest.fn(async()=>({analysisScope:{mode:'entire'},pendingAttempt:run})),probe=mount(read);
 try{await probe.render('a');expect(probe.get().ready).toBe(true);expect(probe.get().selection).toEqual({version:1,mode:'selected',selected:run.analysisScope.csciKeys,contextId:'scenario-one'});expect(read.mock.calls[0][1]).toMatchObject({paged:true});}finally{probe.close();}
});
test('retains exact CSCI and scenario choices across remount and isolates projects',async()=>{
 const read=jest.fn(async()=>run);let probe=mount(read);
 await probe.render('a');act(()=>probe.get().setScope('single',['source-a/control']));act(()=>probe.get().setContext('scenario-two'));probe.close();
 probe=mount(read);
 try{await probe.render('a');expect(read).toHaveBeenCalledTimes(2);expect(probe.get().selection).toMatchObject({mode:'single',selected:['source-a/control'],contextId:'scenario-two'});await probe.render('b');expect(probe.get().contextId).toBe('scenario-one');await probe.render('a');expect(probe.get().contextId).toBe('scenario-two');}finally{probe.close();}
});
test('late discovery from another project cannot replace current selections',async()=>{
 let resolve;const read=jest.fn(id=>id.projectId==='a'?new Promise(r=>{resolve=r;}):Promise.resolve(run));const probe=mount(read);
 try{await probe.render('a');expect(probe.get().ready).toBe(false);await probe.render('b');await act(async()=>resolve({analysisScope:{mode:'entire'},selectedOperationalContextId:'wrong'}));expect(probe.get().contextId).toBe('scenario-one');}finally{probe.close();}
});
test('storage failure is visible and does not silently replace the chosen scenario',async()=>{
 const probe=mount(async()=>run);await probe.render('a');const fail=jest.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('quota');});
 try{act(()=>probe.get().setContext('scenario-two'));expect(probe.get().contextId).toBe('scenario-two');expect(probe.get().error).toMatch(/Could not save/);}finally{fail.mockRestore();probe.close();}
});
test('legacy unscoped runs remain legacy rather than expanding to the entire project',()=>{expect(selectionFromHazardRun({selectedOperationalContextId:'one'})).toMatchObject({mode:'legacy',contextId:'one'});});

test('an incomplete saved run takes precedence over later picker preferences',async()=>{
 localStorage.setItem('xhandle.hazardSelection.v1:a',JSON.stringify({version:1,mode:'entire',selected:[],contextId:'all'}));
 const probe=mount(async()=>({...run,runState:'incomplete'}));
 try{await probe.render('a');expect(probe.get().selection).toMatchObject({mode:'selected',selected:run.analysisScope.csciKeys,contextId:'scenario-one'});}finally{probe.close();}
});

test('restores the entire selected scenario set and original content for All contexts',async()=>{
 const contexts=[{id:'one',scenario:'Takeoff',mode:'Automatic',conditions:'Clear',assumptions:''},{id:'two',scenario:'Landing',mode:'Manual',conditions:'Rain',assumptions:''}];
 const probe=mount(async()=>({...run,runState:'incomplete',selectedOperationalContextId:'all',operationalContexts:contexts}));
 try{await probe.render('a');expect(probe.get().contextId).toBe('all');expect(probe.get().selection.contexts).toEqual(contexts);act(()=>probe.get().setScope('single',['source-a/control']));expect(probe.get().selection.contexts).toEqual(contexts);}finally{probe.close();}
});

test('keeps scenarios chosen for a saved run out of the project preferences',()=>{
 expect(selectionFromHazardRun({scenarioSelectionScope:'run',operationalContexts:[{id:'one',scenario:'Synthetic case',mode:'Automatic'}]}))
  .toEqual({version:1,mode:'legacy',selected:[],contextId:'all'});
});

test('selecting scenarios for a new project does not implicitly select the entire architecture',async()=>{
 const probe=mount(async()=>null);
 try{await probe.render('new');act(()=>probe.get().setContext('one'));expect(probe.get().selection.mode).toBe('unselected');}finally{probe.close();}
});

test('diagnostics distinguish absent selections, missing saved keys, and restoration read errors',async()=>{
 const recordDiagnostic=jest.fn();window.xhandleDesktop={recordDiagnostic};
 let probe=mount(async()=>null);
 try{
  await probe.render('synthetic-private-project');
  expect(recordDiagnostic.mock.calls.some(([event])=>event.operation==='hazard.selection.absent')).toBe(true);
  probe.close();probe=mount(async()=>({runState:'incomplete',analysisScope:{mode:'selected',csciKeys:[]}}));await probe.render('synthetic-private-project');
  expect(recordDiagnostic.mock.calls.some(([event])=>event.error?.[0]?.code==='HAZARD_SELECTION_KEYS_MISSING')).toBe(true);
  probe.close();probe=mount(async()=>{throw Error('synthetic-private-provider-payload');});await probe.render('synthetic-private-project');
  expect(recordDiagnostic.mock.calls.some(([event])=>event.error?.[0]?.code==='HAZARD_SELECTION_READ_FAILED')).toBe(true);
  expect(JSON.stringify(recordDiagnostic.mock.calls)).not.toContain('synthetic-private');
 }finally{probe.close();delete window.xhandleDesktop;}
});

test('early access waits for the saved viewport and cannot transfer across projects',async()=>{
 let finish;
 const saved={...run,[PAGED_HAZARD]:{generation:'source'}};
 const prepare=jest.fn(()=>new Promise(resolve=>{finish=resolve;}));
 const probe=mount(async({projectId})=>projectId==='one'?saved:null,prepare);
 try {
  await probe.render('one');
  expect(probe.get().ready).toBe(true);
  expect(probe.get().firstPageReady).toBe(false);
  await act(async()=>finish(true));
  expect(probe.get().firstPageReady).toBe(true);
  await probe.render('two');
  expect(prepare.mock.calls[0][1].aborted).toBe(true);
  expect(probe.get().firstPageReady).toBe(false);
  expect(probe.get().preview).toBeNull();
 } finally {probe.close();}
});
