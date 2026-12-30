import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import OrdinalHazardPanel from './OrdinalHazardPanel';
import useSavedHazardSelection from './useSavedHazardSelection';
import useProjectHazardScope from './useProjectHazardScope';
import {prepareProjectHazardSources} from './projectHazardScope';
import {openBoundedHazardStore} from './boundedHazardStore';
import {ordinalRunDescriptor} from './boundedHazardRunAdapter';
global.IS_REACT_ACT_ENVIRONMENT=true;
jest.mock('./CodeArchitectureHazardSummaryTable',()=>()=> <div data-testid="saved-table"/>);
jest.mock('./useOrdinalHazardFreshness',()=>()=>({checking:false,stale:false}));
jest.mock('./boundedHazardStore',()=>({openBoundedHazardStore:jest.fn()}));
const manifest={id:'synthetic-run',scope:'synthetic-scope',committed:300,total:300,revision:0,state:'complete',metadata:{projectId:'synthetic-project',repoId:'synthetic-repo',headers:['ID','Safety Constraint']}};
test('paging hides previous rows until the requested page arrives and edits its global ordinal',async()=>{
 let resolvePage;const query={count:300,headers:manifest.metadata.headers};
 const page=offset=>({rows:[{id:`HA-${offset+1}`,cells:{ID:`HA-${offset+1}`,'Safety Constraint':'Synthetic constraint'}}],rowIndices:[offset],headers:query.headers});
 const store={close:jest.fn(),prepareQuery:jest.fn(async()=>query),queryPage:jest.fn(async(_query,offset)=>offset===0?page(0):new Promise(resolve=>{resolvePage=()=>resolve(page(offset));})),editCells:jest.fn(async()=>({...manifest,revision:1}))};openBoundedHazardStore.mockResolvedValue(store);
 const host=document.createElement('div');document.body.appendChild(host);const root=createRoot(host);
 try{
  await act(async()=>root.render(<OrdinalHazardPanel latestRun={ordinalRunDescriptor(manifest)}/>));
  await act(async()=>new Promise(resolve=>setTimeout(resolve,180)));
  const select=()=>host.querySelector('[aria-label="Assessment to edit"]');expect([...select().options].map(option=>option.value)).toEqual(['','0']);
  await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Next page').click());
  expect([...select().options].map(option=>option.value)).toEqual(['']);
  await act(async()=>resolvePage());expect([...select().options].map(option=>option.value)).toEqual(['','256']);
  act(()=>{select().value='256';select().dispatchEvent(new Event('change',{bubbles:true}));});
  await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Save analyst edit').click());
  expect(store.editCells).toHaveBeenCalledWith('synthetic-run',256,{'Safety Constraint':'Synthetic constraint'},{expectedRevision:0});
 }finally{act(()=>root.unmount());host.remove();}
});


test('Continue unlocks after saved CSCI and scenarios restore without manually selecting a scope',async()=>{
 const project={id:'resume-project',repos:[{id:'source'}]};
 const source={id:'source',label:'Source',rows:[{from:'Sense',action:'Send',to:'Control',architecture:{subsystem:'Control',csci:'Controller'}}],repoMeta:{}};
 const model=await prepareProjectHazardSources([source]);const key=model.groups[0].key;
 const contexts=[{id:'one',scenario:'Normal operation',mode:'Automatic',conditions:'',assumptions:''},{id:'two',scenario:'Recovery',mode:'Manual',conditions:'',assumptions:''}];
 const saved=ordinalRunDescriptor({...manifest,state:'incomplete',committed:12,total:84,metadata:{...manifest.metadata,projectId:project.id,analysisScope:{mode:'selected',csciKeys:[key]},operationalContexts:contexts,selectedOperationalContextId:'all'}});
 let resolve;const readRun=()=>new Promise(r=>{resolve=r;});const loadSource=async()=>source;
 const loadCatalog=async()=>({id:'source',label:'Source',groups:model.groups.map(group=>({...group,key:JSON.parse(group.key)[1]}))});
 const onRun=jest.fn();let selection,scope;
 function Probe(){selection=useSavedHazardSelection(project.id,{readRun});scope=useProjectHazardScope({project,enabled:true,sourceReady:selection.ready,loadSource,loadCatalog,savedSelection:selection.selection});return <OrdinalHazardPanel latestRun={saved} analysisBlocked={!selection.ready || scope.blocked} operationalContexts={selection.selection?.contexts || []} onRunAnalysis={onRun}/>;}
 const store={close:jest.fn(),prepareQuery:jest.fn(async()=>({count:12,headers:['ID']})),queryPage:jest.fn(async()=>({headers:['ID'],rows:[],rowIndices:[]}))};openBoundedHazardStore.mockResolvedValue(store);
 const host=document.createElement('div'),root=createRoot(host);const button=()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Continue hazard analysis');
 try{
  await act(async()=>root.render(<Probe/>));expect(button().disabled).toBe(true);
  await act(async()=>resolve(saved));
  for(let i=0;i<40 && scope.loading;i++)await act(async()=>new Promise(r=>setTimeout(r,5)));
  expect(scope.selected).toEqual([key]);expect(selection.selection.contexts).toEqual(contexts);expect(scope.rows).toHaveLength(1);expect(button().disabled).toBe(false);
  act(()=>button().click());expect(onRun).toHaveBeenCalledTimes(1);
 }finally{act(()=>root.unmount());}
});


test('paged results keep working analysis actions inside the collapsible Tools sidebar',async()=>{
 const store={close:jest.fn(),prepareQuery:jest.fn(async()=>({count:0,headers:[]})),queryPage:jest.fn(async()=>({headers:[],rows:[],rowIndices:[]}))};openBoundedHazardStore.mockResolvedValue(store);
 const callbacks={onRunAnalysis:jest.fn(),onCancelAnalysis:jest.fn(),onManageOperationalContexts:jest.fn(),onToolbarCollapsedChange:jest.fn(),onSelectedOperationalContextChange:jest.fn()};
 const host=document.createElement('div'),root=createRoot(host);const run=ordinalRunDescriptor({...manifest,state:'incomplete'});
 const render=extra=>act(async()=>root.render(<OrdinalHazardPanel latestRun={run} method="STPA-Textbook" {...callbacks} {...extra}/>));
 const find=label=>[...host.querySelectorAll('aside button')].find(b=>b.textContent===label || b.getAttribute('aria-label')===label);
 try{
  await render({});expect(host.querySelector('aside').textContent).toContain('Tools');expect(host.querySelector('aside select[aria-label="Operational context"]')).not.toBeNull();
  act(()=>find('Continue hazard analysis').click());expect(callbacks.onRunAnalysis).toHaveBeenLastCalledWith('STPA-Textbook');
  expect([...host.querySelector('[aria-label="Hazard method"]').options].map(o=>[o.value,o.text])).toEqual([['STPA-Scenario','STPA']]);
  act(()=>find('Run hazard analysis').click());expect(callbacks.onRunAnalysis).toHaveBeenLastCalledWith('STPA-Scenario');
  act(()=>find('Project scenario catalog').click());expect(callbacks.onManageOperationalContexts).toHaveBeenCalledTimes(1);
  act(()=>find('Hide Code Architecture Hazard Analysis tools').click());expect(callbacks.onToolbarCollapsedChange).toHaveBeenLastCalledWith(true);
  await render({toolbarCollapsed:true});expect(find('Continue hazard analysis')).not.toBeNull();act(()=>find('Show Code Architecture Hazard Analysis tools').click());expect(callbacks.onToolbarCollapsedChange).toHaveBeenLastCalledWith(false);
  await render({isRunning:true});expect(find('Continue hazard analysis').disabled).toBe(true);expect(host.querySelector('select[aria-label="Operational context"]').disabled).toBe(true);act(()=>find('Stop analysis').click());expect(callbacks.onCancelAnalysis).toHaveBeenCalledTimes(1);
 }finally{act(()=>root.unmount());}
});

test('diagram safety scan includes later result pages and returns only traced node identifiers',async()=>{
 const request=(await import('./requestOrdinalHazardRows')).default;
 const data={...manifest,metadata:{...manifest.metadata,headers:['Trace ID','Safety Classification']}};
 const store={close:jest.fn(),manifest:async()=>data,readPage:jest.fn(async(id,start,count)=>
  Array.from({length:count},(_,i)=>({cells:{'Trace ID':'relationship','Safety Classification':start+i===299?'Safety — Related':'Mission/Reliability'}})))};
 openBoundedHazardStore.mockResolvedValue(store);
 const targets=[{traces:['relationship'],ref:'12',ends:[{id:'target',label:'receiver'}]}];
 expect(await request(ordinalRunDescriptor(data),{operation:'diagramSafety',targets})).toEqual([['target','Safety Related']]);
 expect(store.readPage.mock.calls.map(([,start,count])=>[start,count])).toEqual([[0,256],[256,44]]);
 expect(store.close).toHaveBeenCalledTimes(1);
});
