import 'fake-indexeddb/auto';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import AssuranceDashboard from './AssuranceDashboard';
import {assessRepository} from './repositoryAssessment';

jest.mock('./repositoryAssessment',()=>({assessRepository:jest.fn()}));
global.IS_REACT_ACT_ENVIRONMENT=true;
global.structuredClone=value=>require("v8").deserialize(require("v8").serialize(value));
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
    act(()=>button('History').click());expect(host.textContent).toContain('75 outstanding changes');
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
