import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import ScopeAwareHazardPanel from './ScopeAwareHazardPanel';
import useProjectHazardScope from './useProjectHazardScope';
import {SCENARIO_STPA} from './codeArchitectureHazardTypes';

global.IS_REACT_ACT_ENVIRONMENT=true;
const project={id:'project',repos:[{id:'one'},{id:'two'}]};
const rows=[{from:'Monitor',action:'Publish status',to:'Display',architecture:{csci:'Reporting'}}];
const loadCatalog=async(owner,source)=>({id:source.id,groups:[{key:'status',count:1,label:'Status'}]});

it.each(['start','cancel','change scenario','change project','storage error'])('one click prepares the entire project safely — %s',async mode=>{
  const host=document.createElement('div'),root=createRoot(host);
  const run=jest.fn();
  let scope,release;
  const gate=new Promise(resolve=>{release=resolve;});
  const loadSource=jest.fn(async(_,source)=>{
    await gate;
    if(mode==='storage error')throw Error('Unable to open architecture');
    return {id:source.id,rows,repoMeta:{repoId:source.id}};
  });
  function Probe({context='all',projectId=project.id}){
    scope=useProjectHazardScope({project,enabled:true,loadSource,loadCatalog});
    const onRunAnalysis=method=>run(method,scope.rows.length);
    return <ScopeAwareHazardPanel projectId={projectId} selectedOperationalContextId={context}
      onRunAnalysis={onRunAnalysis} hazardScope={scope} analysisBlocked={scope.blocked}
      cbaRows={scope.rows} savedCatalog={{runs:[]}} method={SCENARIO_STPA}/>;
  }
  const settle=async()=>{for(let i=0;i<50&&scope.loading;i++)await act(async()=>new Promise(r=>setTimeout(r,5)));};
  try{
    await act(async()=>root.render(<Probe/>));await settle();
    expect(loadSource).not.toHaveBeenCalled();
    const button=[...host.querySelectorAll('button')].find(b=>b.textContent==='Run hazard analysis');
    expect(button.textContent).toBe('Run hazard analysis');
    expect(button.disabled).toBe(false);
    await act(async()=>{button.click();button.click();});
    expect(button.disabled).toBe(true);
    expect(run).not.toHaveBeenCalled();
    if(mode==='cancel')act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Cancel start').click());
    if(mode==='change scenario')await act(async()=>root.render(<Probe context="other"/>));
    if(mode==='change project')await act(async()=>root.render(<Probe projectId="other"/>));
    await act(async()=>release());await settle();
    expect(run).toHaveBeenCalledTimes(mode==='start'?1:0);
    if(mode==='start')expect(run).toHaveBeenCalledWith(SCENARIO_STPA,2);
  }finally{act(()=>root.unmount());}
});

it.each(['ready','failed'])('shows scope discovery before Run becomes available and clears it when %s',async outcome=>{
  const host=document.createElement('div'),root=createRoot(host);
  const run=jest.fn();
  let release,fail,report;
  const gate=new Promise((resolve,reject)=>{release=resolve;fail=reject;});
  const discover=async(owner,source,signal,{onProgress})=>{
    report=onProgress;
    await gate;
    return loadCatalog(owner,source);
  };
  function Probe(){
    const scope=useProjectHazardScope({project,enabled:true,loadCatalog:discover,loadSource:jest.fn()});
    return <ScopeAwareHazardPanel projectId={project.id} hazardScope={scope} savedCatalog={{runs:[]}}
      cbaRows={scope.rows} method={SCENARIO_STPA} onRunAnalysis={run} analysisBlocked={scope.blocked}/>;
  }
  const button=()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Run hazard analysis');
  try {
    await act(async()=>root.render(<Probe/>));
    const mark=host.querySelector('[role="status"] .xhandle-working-mark img');
    expect(mark.getAttribute('src')).toBe('/x_Logo.PNG');
    expect(host.textContent).toContain('Preparing hazard analysis');
    expect(host.textContent).not.toMatch(/No eligible interfaces|No current Functional model|0 included|Eligibility checked when you run/);
    expect(button().disabled).toBe(true);
    act(()=>report(320));
    expect(host.textContent).toContain('320 architecture rows scanned');
    await act(async()=>{if(outcome==='ready')release();else fail(Error('Cannot read source'));});
    expect(host.querySelector('.xhandle-working-mark')).toBeNull();
    expect(button().disabled).toBe(outcome!=='ready');
    expect(run).not.toHaveBeenCalled();
  } finally {act(()=>root.unmount());}
});
