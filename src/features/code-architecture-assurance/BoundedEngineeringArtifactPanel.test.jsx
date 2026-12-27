import {resolveSoftwareHazardSource} from './softwareHazardSource';
import { DERIVE_BY_KIND } from './artifactAI';
import {saveArtifactRowsAsync} from './artifactUtils';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import BoundedEngineeringArtifactPanel from './BoundedEngineeringArtifactPanel';
import {openBoundedArtifactStore} from './boundedSoftwareRequirements';
global.IS_REACT_ACT_ENVIRONMENT=true;
jest.mock('./artifactAI',()=>({DERIVE_BY_KIND:{'software-requirements':jest.fn()}}));
const deriveSoftwareRequirements = DERIVE_BY_KIND['software-requirements'];
jest.mock('./artifactUtils',()=>({...jest.requireActual('./artifactUtils'),saveArtifactRowsAsync:jest.fn(async()=>{})}));
jest.mock('./EngineeringArtifactTable',()=>({rows,toolbarControls})=><div data-testid="table">{toolbarControls}{rows.map(row=><span key={row.id}>{row.id}</span>)}</div>);
jest.mock('./softwareHazardSource',()=>({resolveSoftwareHazardSource:jest.fn(async()=>null)}));
jest.mock('./boundedSoftwareRequirements',()=>({openBoundedArtifactStore:jest.fn(),notifyBoundedArtifact:jest.fn()}));
beforeEach(()=>{resolveSoftwareHazardSource.mockResolvedValue(null);saveArtifactRowsAsync.mockResolvedValue();});
const saved={id:'synthetic-run',committed:300,revision:0,metadata:{kind:'software-requirements',projectId:'synthetic-project',repoId:'synthetic-repo',hazardRunId:'synthetic-hazard'}};
test('a pending page never exposes stale requirement choices or saves to the previous page',async()=>{
 let resolvePage;const query={count:300};
 const page=(offset)=>({rows:[{id:'AR-'+(offset+1),cells:{id:'SWR-'+(offset+1),requirementText:'Initial requirement'}}],rowIndices:[offset]});
 const store={close:jest.fn(),prepareQuery:jest.fn(async()=>query),queryPage:jest.fn(async(_query,offset)=>offset===0?page(0):new Promise(resolve=>{resolvePage=()=>resolve(page(offset));})),editCells:jest.fn(async()=>({...saved,revision:1}))};openBoundedArtifactStore.mockResolvedValue(store);
 const host=document.createElement('div');document.body.appendChild(host);const root=createRoot(host);
 try{
  await act(async()=>root.render(<BoundedEngineeringArtifactPanel saved={saved} kind="software-requirements" cbaRows={[]} repo={{id:'synthetic-repo'}}/>));
  expect(host.querySelector('h2')).toBeNull();
  expect(host.querySelector('[data-testid="table"] [aria-label="Search all saved requirements"]')).not.toBeNull();
  const select=()=>host.querySelector('[aria-label="Requirement to edit"]');expect([...select().options].map(option=>option.value)).toEqual(['','SWR-1']);
  await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Next requirements page').click());
  expect([...select().options].map(option=>option.value)).toEqual(['']);expect(host.textContent).not.toContain('SWR-1');expect(store.editCells).not.toHaveBeenCalled();
  await act(async()=>resolvePage());expect([...select().options].map(option=>option.value)).toEqual(['','SWR-257']);
  act(()=>{select().value='SWR-257';select().dispatchEvent(new Event('change',{bubbles:true}));});
  await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Save requirement edit').click());
  expect(store.editCells).toHaveBeenCalledWith('synthetic-run',256,{requirementText:'Initial requirement'},{expectedRevision:0});
 }finally{act(()=>root.unmount());host.remove();}
});


test('switching to an ordinary HARA source uses the existing software derivation and save path',async()=>{
 const hazard={id:'synthetic-hara',hazardMethod:'HARA'};resolveSoftwareHazardSource.mockResolvedValue(hazard);
 const ordinary=[{id:'SWR-001',requirementText:'Synthetic ordinary requirement'}];deriveSoftwareRequirements.mockResolvedValue(ordinary);
 openBoundedArtifactStore.mockResolvedValue({close:jest.fn(),prepareQuery:async()=>({count:0}),queryPage:async()=>({rows:[],rowIndices:[]})});
 const host=document.createElement('div');document.body.appendChild(host);const root=createRoot(host);
 try{
  await act(async()=>root.render(<BoundedEngineeringArtifactPanel saved={saved} kind="software-requirements" cbaRows={[]} repo={{id:'synthetic-repo'}}/>));
  await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Derive current requirements').click());
  expect(deriveSoftwareRequirements).toHaveBeenCalledWith(expect.objectContaining({hazardAnalysis:hazard,
   onProgress:expect.objectContaining({requestCheckpoint:expect.any(Function)})}));
  expect(saveArtifactRowsAsync).toHaveBeenCalledWith('software-requirements','synthetic-project','synthetic-repo',ordinary);
 }finally{act(()=>root.unmount());host.remove();}
});
