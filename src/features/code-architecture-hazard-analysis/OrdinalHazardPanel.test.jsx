import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import OrdinalHazardPanel from './OrdinalHazardPanel';
import {openBoundedHazardStore} from './boundedHazardStore';
import {ordinalRunDescriptor} from './boundedHazardRunAdapter';
global.IS_REACT_ACT_ENVIRONMENT=true;
jest.mock('./CodeArchitectureHazardSummaryTable',()=>()=>null);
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
