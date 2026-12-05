import 'fake-indexeddb/auto';
import {IDBFactory} from 'fake-indexeddb';
import {serialize,deserialize} from 'v8';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import Panel from './SafetyRemediationPanel';
import {safetyRemediationStore} from './safetyRemediationStore';
import {generatePatchProposal} from './safetyRemediationAi';
global.IS_REACT_ACT_ENVIRONMENT=true;
jest.mock('./BoundedSafetyRemediationPanel',()=>props=><button onClick={()=>props.onOpenFindingWorkflow({id:'synthetic-workflow'})}>Open saved workflow</button>);
jest.mock('./safetyRemediationAi',()=>({generatePatchProposal:jest.fn()}));
jest.mock('./safetyRemediationSourceContext',()=>({buildSourceSnippetsForPatch:async()=>[{filePath:'synthetic.js',content:'synthetic source'}]}));
jest.mock('./SafetyFindingDetail',()=>props=>props.finding?<div data-testid="workflow"><span>{props.finding.id}</span><button onClick={()=>props.onGeneratePatch(props.finding)}>Create test patch</button><button onClick={()=>props.onVerificationRunSaved({id:'synthetic-verification',status:'passed',results:[]})}>Save test verification</button></div>:null);
async function waitFor(predicate){for(let i=0;i<100&&!predicate();i++)await act(async()=>new Promise(resolve=>setTimeout(resolve,10)));expect(predicate()).toBeTruthy();}
test('opening a paged workflow enables the real patch and verification handlers and persists their results',async()=>{
 global.indexedDB=new IDBFactory();global.structuredClone=value=>deserialize(serialize(value));localStorage.clear();
 await safetyRemediationStore.ensureFinding({id:'synthetic-workflow',projectId:'synthetic-project',repoId:'synthetic-repo',title:'Synthetic finding',description:'Synthetic evidence',reviewStatus:'unreviewed',affectedCodeRefs:[],pagedFindingSource:{runId:'synthetic-run',ordinal:0,hazardRunId:'synthetic-hazard'}});
 generatePatchProposal.mockResolvedValue({id:'synthetic-patch',safetyFindingId:'synthetic-workflow',unifiedDiff:'synthetic diff'});
 const host=document.createElement('div');document.body.appendChild(host);const root=createRoot(host);
 try{
  await act(async()=>root.render(<Panel projectId="synthetic-project" repoMeta={{repoId:'synthetic-repo'}} selectedElement={{id:'synthetic-element'}} codeArchitectureHazardAnalysis={{id:'synthetic-hazard',__xhandlePagedHazard:{kind:'ordinal'}}}/>));
  await act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Open saved workflow').click());
  await waitFor(()=>Boolean(host.querySelector('[data-testid="workflow"]')));
  await act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Create test patch').click());
  await waitFor(()=>generatePatchProposal.mock.calls.length===1);
  await waitFor(()=>!host.textContent.includes('Collecting source context'));
  let state;
  for(let i=0;i<100;i++){await act(async()=>{state=await safetyRemediationStore.loadAll();});if(state.safetyFindings[0].proposedPatchId)break;await act(async()=>new Promise(resolve=>setTimeout(resolve,10)));}
  expect(state.safetyFindings[0].proposedPatchId).toBe('synthetic-patch');
  await act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Save test verification').click());
  for(let i=0;i<100;i++){await act(async()=>{state=await safetyRemediationStore.loadAll();});if(state.verificationRuns.length)break;await act(async()=>new Promise(resolve=>setTimeout(resolve,10)));}
  expect(state.verificationRuns[0]).toMatchObject({id:'synthetic-verification',safetyFindingId:'synthetic-workflow',patchProposalId:'synthetic-patch'});
 }finally{act(()=>root.unmount());host.remove();}
});
