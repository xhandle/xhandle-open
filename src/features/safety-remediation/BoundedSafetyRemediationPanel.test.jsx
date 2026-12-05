import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import Panel from './BoundedSafetyRemediationPanel';
import {openBoundedFindingStore} from './boundedSafetyFindings';
import {openPagedFindingWorkflow} from './openPagedFindingWorkflow';
global.IS_REACT_ACT_ENVIRONMENT=true;
jest.mock('./boundedSafetyFindings',()=>({openBoundedFindingStore:jest.fn(),findingScope:()=> 'synthetic-scope',findingEditableFields:['description']}));
jest.mock('./openPagedFindingWorkflow',()=>({openPagedFindingWorkflow:jest.fn()}));
jest.mock('../code-architecture-hazard-analysis/useOrdinalHazardFreshness',()=>()=>({checking:false,stale:false}));
jest.mock('./SafetyFindingList',()=>({findings,onSelect})=><div>{findings.map(row=><button key={row.id} onClick={()=>onSelect(row)}>{row.title}</button>)}</div>);
jest.mock('./SafetyFindingDetail',()=>()=>null);
test('selected paged finding opens the patch workflow using its actual saved ordinal',async()=>{
 const run={id:'synthetic-run',state:'complete',committed:600,metadata:{hazardRunId:'synthetic-hazard',hazardRevision:'v1'}};
 const row={cells:{id:'FND-300',title:'Synthetic saved finding',description:'Evidence'}};
 openBoundedFindingStore.mockResolvedValue({authoritative:async()=>run,prepareQuery:async()=>({count:1}),queryPage:async()=>({rows:[row],rowIndices:[299]}),close:()=>{}});
 const workflow={id:'synthetic-workflow'},onOpenFindingWorkflow=jest.fn();openPagedFindingWorkflow.mockResolvedValue(workflow);
 const host=document.createElement('div');document.body.appendChild(host);const root=createRoot(host);
 try{
  await act(async()=>root.render(<Panel projectId="synthetic-project" repoMeta={{repoId:'synthetic-repo'}} selectedElement={{id:'synthetic-element'}} codeArchitectureHazardAnalysis={{id:'synthetic-hazard',runState:'complete',__xhandlePagedHazard:{revision:'v1'}}} onOpenFindingWorkflow={onOpenFindingWorkflow}/>));
  await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Synthetic saved finding').click());
  await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Open patch and verification workflow').click());
  expect(openPagedFindingWorkflow).toHaveBeenCalledWith(run,299);expect(onOpenFindingWorkflow).toHaveBeenCalledWith(workflow);
 }finally{act(()=>root.unmount());host.remove();}
});
