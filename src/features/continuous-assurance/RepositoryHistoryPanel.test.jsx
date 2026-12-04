import 'fake-indexeddb/auto';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import RepositoryHistoryPanel from './RepositoryHistoryPanel';
import {captureRepositoryHistory,beginAnalysisHistory} from './repositoryChangeHistory';
jest.mock('./FileUpdateReview',()=>props=><div>Manual diff {props.observation.baselineSha} → {props.observation.targetSha} {props.change.path}</div>);
jest.mock('./CodeDiffViewer',()=>props=><div>Diff {props.observation.baselineSha} → {props.observation.targetSha} {props.change.path}</div>);
global.IS_REACT_ACT_ENVIRONMENT=true;
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
test('journal opens per-commit files and pins code review to that parent and revision',async()=>{
 const repo={owner:'example',repo:'synthetic',branch:'main'},scope='history-panel';
 const {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE:STORE}=require('../code-architecture-assurance/codeArchitectureStorage');
 const {putRawRecord}=require('../code-architecture-storage/chunkedRecord');
 const db=await openCbaIndexedDB();await putRawRecord(db,STORE,scope,[]);await putRawRecord(db,STORE,scope+':metadata',{commitSha:'a'.repeat(40)});db.close();
 const session=await beginAnalysisHistory({scope,repo,baselineSha:'a'.repeat(40),startedAt:1000,captureHistory:async()=>null});
 await session.finish('completed');
 await captureRepositoryHistory({scope,repo,baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40),monitoring:true,
  json:async()=>({status:'ahead',total_commits:1,commits:[{sha:'b'.repeat(40),parents:[{sha:'a'.repeat(40)}],commit:{message:'Add a transient file'}}]}),
  tree:async(o,r,t,sha)=>sha==='a'.repeat(40)?[]:[{path:'temporary.py',sha:'c'.repeat(40)}]});
 const host=document.createElement('div'),root=createRoot(host);
 const settle=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,30));});
 const click=text=>act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent===text).click());
 try{
  act(()=>root.render(<RepositoryHistoryPanel scope={scope} repo={repo}/>));await settle();
  expect(host.textContent).toContain('monitoring started');expect(host.textContent).toContain(new Date(1000).toLocaleString());expect(host.textContent).toContain('Add a transient file');
  await settle();expect(host.textContent).toContain('temporary.py');
  click('Review & merge');await settle();expect(host.textContent).toContain('Manual diff '+'a'.repeat(40)+' → '+'b'.repeat(40)+' temporary.py');
 }finally{act(()=>root.unmount());}
});

test('later commits allow inspection while only the oldest offers merging and activity stays collapsed',async()=>{
 const repo={owner:'example',repo:'compact',branch:'main'},scope='history-panel-order';
 const {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE:STORE}=require('../code-architecture-assurance/codeArchitectureStorage');
 const {putRawRecord}=require('../code-architecture-storage/chunkedRecord');
 const db=await openCbaIndexedDB();await putRawRecord(db,STORE,scope,[]);await putRawRecord(db,STORE,scope+':metadata',{commitSha:'a'.repeat(40)});db.close();
 await captureRepositoryHistory({scope,repo,baselineSha:'a'.repeat(40),targetSha:'c'.repeat(40),
  json:async()=>({status:'ahead',total_commits:2,commits:['b','c'].map((letter,i)=>({sha:letter.repeat(40),parents:[{sha:['a','b'][i].repeat(40)}],commit:{message:i?'Later change':'Earliest change'}}))}),
  tree:async(o,r,t,sha)=>sha==='a'.repeat(40)?[]:[{path:'temporary.py',sha:sha[0]}]});
 const host=document.createElement('div'),root=createRoot(host),settle=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,50));});
 try{
  act(()=>root.render(<RepositoryHistoryPanel scope={scope} repo={repo}/>));await settle();await settle();
  expect(host.querySelector('.as-journal-audit').open).toBe(false);
  expect(host.textContent).toContain('Review & merge');
  act(()=>host.querySelectorAll('.as-journal-queue button')[1].click());await settle();await settle();
  expect(host.textContent).toContain('Preview only');expect(host.textContent).not.toContain('Review & merge');expect(host.textContent).toContain('View code diff');
  act(()=>host.querySelectorAll('.as-journal-queue button')[0].click());await settle();await settle();
  expect(host.textContent).toContain('Next to merge');expect(host.textContent).toContain('Review & merge');
 }finally{act(()=>root.unmount());}
});
