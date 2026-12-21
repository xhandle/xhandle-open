import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import useProjectHazardScope from './useProjectHazardScope';
import ProjectHazardScopeControl from './ProjectHazardScopeControl';
global.IS_REACT_ACT_ENVIRONMENT = true;
const project={id:'project',repos:[{id:'one'},{id:'two'}]};
const rows=[{from:'Estimate',action:'Publish estimate',to:'Plan',architecture:{subsystem:'Control',csci:'Planning'}}];
const revision=[];
it('defaults to every source, changes to a selected CSCI, and rejects old data when the project changes',async()=>{
 let scope;
 const loadSource=jest.fn(async (owner,source)=>({id:source.id,label:source.id,rows,repoMeta:{repoId:source.id}}));
 function Harness({value=project}) {scope=useProjectHazardScope({project:value,enabled:true,loadSource,revision});return <ProjectHazardScopeControl scope={scope}/>;}
 const host=document.createElement('div');const root=createRoot(host);
 try {
  await act(async()=>{root.render(<Harness/>);});
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  expect(loadSource.mock.calls.map(call=>call[1].id)).toEqual(['one','two']);
  expect(scope.mode).toBe('entire');expect(scope.rows).toHaveLength(2);expect(scope.blocked).toBe(false);
  act(()=>scope.change('single',[]));expect(scope.blocked).toBe(true);
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  act(()=>host.querySelector('button').click());
  expect(document.querySelectorAll('input[type=radio]')).toHaveLength(2);
  act(()=>document.querySelector('input[type=radio]').click());
  expect(scope.blocked).toBe(true);
  act(()=>[...document.querySelectorAll('button')].find(button=>button.textContent==='Apply scope').click());
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  expect(scope.rows).toHaveLength(1);expect(scope.blocked).toBe(false);
  const oldId=scope.id;
  const next={id:'other',repos:[]};
  act(()=>root.render(<Harness value={next}/>));
  expect(scope.rows).toHaveLength(0);expect(scope.mode).toBe('entire');expect(scope.id).not.toBe(oldId);
 } finally {act(()=>root.unmount());}
});
it('bounds the CSCI picker and locks selection while a run is active',()=>{
 const host=document.createElement('div');const root=createRoot(host);const change=jest.fn();
 const scope={mode:'selected',selected:[],groups:Array.from({length:1000},(_,index)=>({key:String(index),label:`CSCI ${index}`,sourceLabel:'Source',count:1})),sources:[],change,reload:jest.fn()};
 try {
  act(()=>root.render(<ProjectHazardScopeControl scope={scope} disabled/>));
  expect(host.querySelectorAll('input')).toHaveLength(0);
  expect(host.querySelector('fieldset').disabled).toBe(true);
 } finally {act(()=>root.unmount());}
});
it('allows a healthy CSCI when another saved source requires reprocessing',async()=>{
 let scope;
 const loadSource=async (owner,source)=>({id:source.id,label:source.id,rows,repoMeta:{repoId:source.id},error:source.id==='two' ? 'Update source two' : ''});
 function Harness(){scope=useProjectHazardScope({project,enabled:true,loadSource,revision});return null;}
 const root=createRoot(document.createElement('div'));
 try {
  await act(async()=>{root.render(<Harness/>);});
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  expect(scope.blocked).toBe(true);expect(scope.error).toBe('Update source two');
  act(()=>scope.change('single',[scope.groups.find(group=>group.sourceId==='one').key]));
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  expect(scope.rows).toHaveLength(1);expect(scope.error).toBe('');expect(scope.blocked).toBe(false);
 } finally {act(()=>root.unmount());}
});
it('starts safely with no active code architecture project',()=>{
 let scope;
 function Harness(){scope=useProjectHazardScope({project:null,enabled:false,loadSource:jest.fn(),revision});return null;}
 const root=createRoot(document.createElement('div'));
 try{act(()=>root.render(<Harness/>));expect(scope.mode).toBe('entire');expect(scope.rows).toEqual([]);expect(scope.blocked).toBe(true);}
 finally{act(()=>root.unmount());}
});

it('releases inactive models and reloads only selected sources after catalog discovery',async()=>{
 let scope;const loadSource=jest.fn(async(owner,source)=>({id:source.id,label:source.id,rows,repoMeta:{}}));
 function Probe({enabled}){scope=useProjectHazardScope({project,enabled,loadSource,revision});return null;}
 const root=createRoot(document.createElement('div'));
 const settle=async()=>{for(let i=0;i<40&&scope.loading;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5));});};
 try{
  await act(async()=>{root.render(<Probe enabled/>);});await settle();expect(scope.rows).toHaveLength(2);
  const key=scope.groups.find(group=>group.sourceId==='one').key;loadSource.mockClear();
  act(()=>scope.change('single',[key]));await settle();
  expect(loadSource.mock.calls.map(call=>call[1].id)).toEqual(['one']);expect(scope.rows).toHaveLength(1);
  expect(scope.groups.some(group=>group.sourceId==='two')).toBe(true);
  act(()=>root.render(<Probe enabled={false}/>));expect(scope.rows).toEqual([]);expect(scope.groups).toEqual([]);expect(scope.context).toEqual({});
  await act(async()=>{root.render(<Probe enabled/>);});await settle();expect(scope.rows).toHaveLength(1);
 }finally{act(()=>root.unmount());}
});
it('refreshes catalog entries and selected-source errors instead of reusing stale validation',async()=>{
 let scope,broken=false,changed=false;
 const loadSource=jest.fn(async(owner,source)=>({id:source.id,label:source.id,rows:changed?[{...rows[0],architecture:{csci:'Replacement'}}]:rows,repoMeta:{},error:broken&&source.id==='one'?'Reprocess selected source':''}));
 function Probe(){scope=useProjectHazardScope({project,enabled:true,loadSource,revision});return null;}
 const root=createRoot(document.createElement('div'));
 const settle=async()=>{for(let i=0;i<40&&scope.loading;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5));});};
 try{
  await act(async()=>{root.render(<Probe/>);});await settle();
  const key=scope.groups.find(group=>group.sourceId==='one').key;broken=true;
  act(()=>scope.change('single',[key]));await settle();expect(scope.error).toBe('Reprocess selected source');expect(scope.blocked).toBe(true);
  loadSource.mockClear();broken=false;changed=true;
  act(()=>scope.reload());await settle();
  expect(loadSource.mock.calls.map(call=>call[1].id)).toEqual(['one','two']);
  expect(scope.groups.every(group=>group.label.includes('Replacement'))).toBe(true);expect(scope.invalid).toBe(true);
 }finally{act(()=>root.unmount());}
});
it('waits for active architecture hydration instead of starting a duplicate project read',async()=>{
 let scope;const loadSource=jest.fn(async(owner,source)=>({id:source.id,label:source.id,rows,repoMeta:{}}));
 function Probe({sourceReady}){scope=useProjectHazardScope({project,enabled:true,sourceReady,loadSource,revision});return null;}
 const root=createRoot(document.createElement('div'));
 try{
  await act(async()=>{root.render(<Probe sourceReady={false}/>);});
  expect(loadSource).not.toHaveBeenCalled();expect(scope.loading).toBe(true);expect(scope.blocked).toBe(true);
  await act(async()=>{root.render(<Probe sourceReady/>);});
  for(let i=0;i<40&&scope.loading;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5));});
  expect(loadSource).toHaveBeenCalledTimes(2);expect(scope.rows).toHaveLength(2);expect(scope.blocked).toBe(false);
 }finally{act(()=>root.unmount());}
});
it('native diagnostic counters retire scoped row ownership on leaving the view',async()=>{
 const {diagnosticResourceSnapshot}=require('../../lib/diagnosticResources');window.xhandleDesktop={recordDiagnostic:jest.fn()};let scope;
 const loadSource=async(owner,source)=>({id:source.id,label:source.id,rows,repoMeta:{}});
 function Probe({enabled}){scope=useProjectHazardScope({project,enabled,revision,loadSource});return null;}
 const root=createRoot(document.createElement('div'));
 try{
  await act(async()=>{root.render(<Probe enabled/>);});
  for(let i=0;i<40&&scope.loading;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5));});
  expect(diagnosticResourceSnapshot().counts.retainedRows).toBe(2);
  act(()=>root.render(<Probe enabled={false}/>));expect(diagnosticResourceSnapshot().counts.retainedRows).toBe(0);
 }finally{act(()=>root.unmount());delete window.xhandleDesktop;}
});

it('indexed catalog discovery does not load rows until a scope is applied',async()=>{
 let scope;
 const key=JSON.stringify(['one',JSON.stringify(['Control','Planning'])]);
 const loadCatalog=jest.fn(async(owner,source)=>({id:source.id,label:source.id,sourceRows:10000,groups:[{key:JSON.stringify(['Control','Planning']),label:'Control / Planning',count:1}]}));
 const loadSource=jest.fn(async(owner,source,signal,options)=>({id:source.id,label:source.id,rows,repoMeta:{},options}));
 function Probe(){scope=useProjectHazardScope({project,enabled:true,loadCatalog,loadSource,revision});return null;}
 const root=createRoot(document.createElement('div'));
 const settle=async()=>{for(let i=0;i<40&&scope.loading;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5));});};
 try{
  await act(async()=>root.render(<Probe/>));await settle();
  expect(scope.groups).toHaveLength(2);expect(scope.mode).toBe('entire');expect(scope.awaitingSelection).toBe(true);expect(scope.rows).toEqual([]);expect(loadSource).not.toHaveBeenCalled();expect(scope.blocked).toBe(true);
  act(()=>scope.change('single',[key]));await settle();
  expect(loadSource).toHaveBeenCalledTimes(1);expect(loadSource.mock.calls[0][1].id).toBe('one');expect(loadSource.mock.calls[0][3].selectedKeys).toEqual(new Set([key]));
  expect(scope.rows).toHaveLength(1);expect(scope.blocked).toBe(false);expect(scope.analyzedSources[0].rowCount).toBe(1);
  act(()=>scope.change('entire'));await settle();expect(scope.rows).toHaveLength(2);
 }finally{act(()=>root.unmount());}
});

it('keeps the existing Entire project run identity while deferring its architecture bodies',async()=>{
 let scope;const loadCatalog=async(owner,source)=>({id:source.id,label:source.id,groups:[{key:'scope',label:'CSCI',count:1}]});
 const loadSource=jest.fn(async(owner,source)=>({id:source.id,label:source.id,rows,repoMeta:{}}));
 function Probe(){scope=useProjectHazardScope({project,enabled:true,loadCatalog,loadSource,revision});return null;}
 const root=createRoot(document.createElement('div'));const settle=async()=>{for(let i=0;i<40&&scope.loading;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5));});};
 try{
  await act(async()=>root.render(<Probe/>));await settle();const id=scope.id;
  expect(id).toBe('project-hazard:all');expect(scope.awaitingSelection).toBe(true);expect(loadSource).not.toHaveBeenCalled();
  act(()=>scope.change('entire'));await settle();expect(scope.id).toBe(id);expect(scope.awaitingSelection).toBe(false);expect(scope.rows).toHaveLength(2);expect(loadSource).toHaveBeenCalledTimes(2);
 }finally{act(()=>root.unmount());}
});

it('restores saved CSCI scope before source hydration and blocks missing saved CSCIs',async()=>{
 let scope;const loadSource=jest.fn(async(owner,source)=>({id:source.id,label:source.id,rows,repoMeta:{}}));
 const sourceKey=JSON.stringify(['one','scope']);
 const loadCatalog=async(owner,source)=>({id:source.id,label:source.id,groups:[{key:'scope',label:'Control',count:1}]});
 function Probe({saved}){scope=useProjectHazardScope({project,enabled:true,loadSource,loadCatalog,revision,savedSelection:saved});return null;}
 const root=createRoot(document.createElement('div'));
 try{
  await act(async()=>root.render(<Probe saved={{mode:'selected',selected:[sourceKey]}}/>));
  expect(scope.awaitingSelection).toBe(false);expect(scope.selected).toEqual([sourceKey]);expect(loadSource.mock.calls.map(call=>call[1].id)).toEqual(['one']);
  await act(async()=>root.render(<Probe saved={{mode:'selected',selected:['missing']}}/>));
  expect(scope.blocked).toBe(true);expect(scope.selected).toEqual(['missing']);
 }finally{act(()=>root.unmount());}
});

it('shows the catalog while a restored selected scope is still hydrating',async()=>{
 let scope,finish;
 const csciKey=JSON.stringify(['Control','Planning']);
 const sourceKey=JSON.stringify(['one',csciKey]);
 const loadCatalog=async(owner,source)=>({id:source.id,label:source.id,sourceRows:128000,groups:[{key:csciKey,label:'Control / Planning',count:400}]});
 const loadSource=jest.fn((owner,source)=>new Promise(resolve=>{finish=()=>resolve({id:source.id,label:source.id,rows,repoMeta:{}});}));
 function Probe(){scope=useProjectHazardScope({project,enabled:true,loadSource,loadCatalog,revision,savedSelection:{mode:'selected',selected:[sourceKey]}});return null;}
 const root=createRoot(document.createElement('div'));
 try{
  await act(async()=>root.render(<Probe/>));
  expect(loadSource).toHaveBeenCalledTimes(1);
  expect(scope.groups).toHaveLength(2);expect(scope.sources).toHaveLength(2);
  expect(scope.selected).toEqual([sourceKey]);expect(scope.rows).toEqual([]);
  expect(scope.loading).toBe(true);expect(scope.blocked).toBe(true);
  await act(async()=>finish());
  for(let i=0;i<40&&scope.loading;i++)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,5));});
  expect(scope.loading).toBe(false);expect(scope.rows).toHaveLength(1);
 }finally{act(()=>root.unmount());}
});

it('discovers selectable CSCIs for a restored Current source run without loading the entire project',async()=>{
 let scope;
 const loadCatalog=jest.fn(async(owner,source)=>({id:source.id,label:source.id,sourceRows:120000,groups:[{key:'synthetic-csci',label:'Synthetic CSCI',count:120000}]}));
 const loadSource=jest.fn();
 function Probe(){scope=useProjectHazardScope({project,enabled:true,sourceReady:true,loadCatalog,loadSource,revision,savedSelection:{mode:'legacy',selected:[]}});return null;}
 const root=createRoot(document.createElement('div'));
 try{
  await act(async()=>root.render(<Probe/>));
  for(let i=0;i<40&&!scope.groups.length;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5));});
  expect(scope.mode).toBe('legacy');expect(loadSource).not.toHaveBeenCalled();
  expect(scope.groups).toHaveLength(2);expect(scope.sources).toHaveLength(2);
 }finally{act(()=>root.unmount());}
});

it('ends a stalled catalog read and allows retry without publishing the abandoned result',async()=>{
 jest.useFakeTimers();
 let scope,resolveOld,oldSignal;
 const loadCatalog=jest.fn((owner,source,signal)=>{oldSignal=signal;return new Promise(resolve=>{resolveOld=resolve;});});
 const loadSource=jest.fn();
 const single={id:'timeout-project',repos:[{id:'source'}]};
 function Probe(){scope=useProjectHazardScope({project:single,enabled:true,loadCatalog,loadSource,revision});return null;}
 const root=createRoot(document.createElement('div'));
 try{
  await act(async()=>root.render(<Probe/>));
  await act(async()=>jest.advanceTimersByTime(300000));
  expect(oldSignal.aborted).toBe(true);expect(scope.loading).toBe(false);
  expect(scope.error).toMatch(/Refresh sources/);expect(scope.blocked).toBe(true);
  loadCatalog.mockResolvedValue({id:'source',label:'Source',groups:[{key:'new',label:'Recovered',count:1}]});
  await act(async()=>scope.reload());
  expect(scope.loading).toBe(false);expect(scope.error).toBe('');expect(scope.groups[0].label).toBe('Recovered');
  await act(async()=>resolveOld({id:'source',groups:[{key:'old',label:'Abandoned',count:1}]}));
  expect(scope.groups[0].label).toBe('Recovered');expect(loadSource).not.toHaveBeenCalled();
 }finally{act(()=>root.unmount());jest.useRealTimers();}
});

it('offers retry when the active architecture owner never releases its rows',async()=>{
 jest.useFakeTimers();let scope;
 const loadCatalog=jest.fn(async(owner,source)=>({id:source.id,label:source.id,groups:[]}));
 function Probe({ready}){scope=useProjectHazardScope({project,enabled:true,sourceReady:ready,loadCatalog,loadSource:jest.fn(),revision});return null;}
 const root=createRoot(document.createElement('div'));
 try{
  await act(async()=>root.render(<Probe ready={false}/>));
  await act(async()=>jest.advanceTimersByTime(60000));
  expect(scope.loading).toBe(false);expect(scope.error).toMatch(/architecture saving took too long/);
  expect(scope.blocked).toBe(true);expect(loadCatalog).not.toHaveBeenCalled();
  await act(async()=>scope.reload());expect(scope.loading).toBe(true);expect(scope.error).toBe('');
  await act(async()=>root.render(<Probe ready/>));
  expect(scope.loading).toBe(false);expect(scope.error).toBe('');expect(loadCatalog).toHaveBeenCalledTimes(2);
 }finally{act(()=>root.unmount());jest.useRealTimers();}
});

it('allows slow legacy startup and advancing discovery beyond one minute without saved selections',async()=>{
 jest.useFakeTimers();let scope,progress,finish,signal;
 const single={id:'large-synthetic',repos:[{id:'source'}]};
 const loadCatalog=jest.fn((owner,source,abort,{onProgress})=>{signal=abort;progress=onProgress;return new Promise(resolve=>{finish=resolve;});});
 const loadSource=jest.fn();
 function Probe(){scope=useProjectHazardScope({project:single,enabled:true,loadCatalog,loadSource,revision,savedSelection:{mode:'selected',selected:[]}});return null;}
 const root=createRoot(document.createElement('div'));
 try{
  await act(async()=>root.render(<Probe/>));
  await act(async()=>jest.advanceTimersByTime(240000));
  expect(signal.aborted).toBe(false);
  for(let i=1;i<=10;i++)await act(async()=>{progress(i*15000);jest.advanceTimersByTime(45000);});
  expect(signal.aborted).toBe(false);expect(scope.loadingMessage).toContain('150,000');
  await act(async()=>finish({id:'source',sourceRows:150000,groups:Array.from({length:640},(_,i)=>({key:String(i),label:`Synthetic ${i}`,count:400}))}));
  expect(scope.groups).toHaveLength(640);expect(scope.selected).toEqual([]);expect(loadSource).not.toHaveBeenCalled();
  expect(scope.loading).toBe(false);expect(scope.invalid).toBe(true);
  await act(async()=>{progress(160000);jest.advanceTimersByTime(300000);});
  expect(signal.aborted).toBe(false);expect(scope.error).toBe('');
 }finally{act(()=>root.unmount());jest.useRealTimers();}
});

it('times out idle scans even when duplicate or invalid progress callbacks continue',async()=>{
 jest.useFakeTimers();let scope,progress,signal;
 const single={id:'stalled-synthetic',repos:[{id:'source'}]};
 const loadCatalog=(owner,source,abort,{onProgress})=>{signal=abort;progress=onProgress;return new Promise(()=>{});};
 function Probe(){scope=useProjectHazardScope({project:single,enabled:true,loadCatalog,loadSource:jest.fn(),revision});return null;}
 const root=createRoot(document.createElement('div'));
 try{
  await act(async()=>root.render(<Probe/>));
  await act(async()=>{progress(128);jest.advanceTimersByTime(45000);progress(128);progress(64);progress(NaN);});
  await act(async()=>jest.advanceTimersByTime(15000));
  expect(signal.aborted).toBe(true);expect(scope.error).toContain('stopped making progress');expect(scope.loading).toBe(false);
 }finally{act(()=>root.unmount());jest.useRealTimers();}
});

it('scopes measured row loading to the current source and discards late events',async()=>{
 let scope;
 const reports=[];
 const loadCatalog=async(_,source)=>({...source,groups:[],sourceRows:10});
 const loadSource=(_,source,signal,{onRows})=>new Promise(resolve=>{
   reports.push({onRows,finish:()=>resolve({...source,label:source.id,rows,repoMeta:{repoId:source.id}})});
 });
 function Probe({enabled}){scope=useProjectHazardScope({project,enabled,loadCatalog,loadSource,revision,savedSelection:{mode:'entire'}});return null;}
 const root=createRoot(document.createElement('div'));
 try {
   await act(async()=>root.render(<Probe enabled/>));
   expect(scope.loadingPercent).toBeUndefined();
   await act(async()=>{reports[0].onRows(5,10);reports[0].onRows(2,10);});
   expect(scope.loadingPercent).toBe(50);
   expect(scope.loadingMessage).toContain('Source 1 of 2');
   await act(async()=>{reports[0].finish();await new Promise(resolve=>setTimeout(resolve,30));});
   await act(async()=>{reports[1].onRows(1,10);reports[0].onRows(10,10);});
   expect(scope.loadingPercent).toBe(10);
   expect(scope.loadingMessage).toContain('Source 2 of 2');
   await act(async()=>root.render(<Probe enabled={false}/>));
   await act(async()=>reports[1].onRows(10,10));
   expect(scope.loadingPercent).toBeUndefined();
 } finally {act(()=>root.unmount());}
});

it('clears source progress on failure and ignores late batches from the rejected load',async()=>{
 let scope,late;
 const loadCatalog=async(_,source)=>({...source,groups:[],sourceRows:10});
 const loadSource=async(_,source,signal,{onRows})=>{
   late=onRows;
   onRows(3,10);
   throw Error('Synthetic load failure');
 };
 function Probe(){scope=useProjectHazardScope({project,enabled:true,loadCatalog,loadSource,revision,savedSelection:{mode:'entire'}});return null;}
 const root=createRoot(document.createElement('div'));
 try {
   await act(async()=>root.render(<Probe/>));
   await act(async()=>late(9,10));
   expect(scope.error).toBe('Synthetic load failure');
   expect(scope.loadingMessage).not.toContain('90%');
   expect(scope.loadingPercent).toBeUndefined();
 } finally {act(()=>root.unmount());}
});
