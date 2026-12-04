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
  act(()=>host.querySelector('button').click());
  expect(document.querySelectorAll('input[type=radio]')).toHaveLength(2);
  act(()=>document.querySelector('input[type=radio]').click());
  expect(scope.blocked).toBe(true);
  act(()=>[...document.querySelectorAll('button')].find(button=>button.textContent==='Apply scope').click());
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
