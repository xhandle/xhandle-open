import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import ScopeAwareHazardPanel from './ScopeAwareHazardPanel';
import useProjectHazardScope from './useProjectHazardScope';
import {SCENARIO_STPA} from './codeArchitectureHazardTypes';

global.IS_REACT_ACT_ENVIRONMENT=true;
const project={id:'project',repos:[{id:'one'},{id:'two'}]};
const rows=[{from:'Monitor',action:'Publish status',to:'Display',architecture:{csci:'Reporting'}}];
const loadCatalog=async(owner,source)=>({id:source.id,groups:[{key:'status',count:1,label:'Status'}]});

it.each(['start','saved entire','cancel','change scenario','change project','change scope','storage error'])('one click prepares the entire project safely — %s',async mode=>{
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
    scope=useProjectHazardScope({project,enabled:true,loadSource,loadCatalog,deferEntire:true,
      savedSelection:mode==='saved entire'?{mode:'entire',selected:[]}:null});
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
    if(mode==='change scope')act(()=>scope.change('selected',[]));
    if(mode==='cancel')act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Cancel start').click());
    if(mode==='change scenario')await act(async()=>root.render(<Probe context="other"/>));
    if(mode==='change project')await act(async()=>root.render(<Probe projectId="other"/>));
    await act(async()=>release());await settle();
    const started=mode==='start'||mode==='saved entire';
    expect(run).toHaveBeenCalledTimes(started?1:0);
    if(started){
      expect(run).toHaveBeenCalledWith(SCENARIO_STPA,2);
      expect(loadSource.mock.calls.map(call=>call[1].id)).toEqual(['one','two']);
    }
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

it('restores setup from the catalog and hands complete evidence and scenario settings to one run',async()=>{
  const host=document.createElement('div'),root=createRoot(host);
  const contexts=Array.from({length:13},(_,i)=>({id:'context-'+i,name:'Condition '+i}));
  const organization='Test profile';
  const run=jest.fn();
  const loadSource=jest.fn(async(_,source)=>({
    id:source.id,label:source.id,repoMeta:{repoId:source.id,analysisContext:{text:'Evidence '+source.id}},
    rows:rows.map(row=>({...row,codeEvidence:{files:[{filePath:source.id+'.c'}]}}))
  }));
  function Probe(){
    const scope=useProjectHazardScope({project,enabled:true,loadSource,loadCatalog,deferEntire:true,
      savedSelection:{mode:'entire',selected:[]}});
    return <ScopeAwareHazardPanel projectId={project.id} hazardScope={scope} savedCatalog={{runs:[]}}
      cbaRows={scope.rows} analysisBlocked={scope.blocked} operationalContexts={contexts}
      selectedOperationalContextId="all" organizationContext={organization} method={SCENARIO_STPA}
      onRunAnalysis={method=>run(method,scope.rows,scope.context,scope.analyzedSources)}/>;
  }
  try {
    await act(async()=>root.render(<Probe/>));
    const button=()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Run hazard analysis');
    for(let i=0;i<50&&(!button()||button().disabled);i++)await act(async()=>new Promise(r=>setTimeout(r,5)));
    expect(loadSource).not.toHaveBeenCalled();
    expect(host.querySelector('table')).toBeNull();
    await act(async()=>button().click());
    for(let i=0;i<50&&!run.mock.calls.length;i++)await act(async()=>new Promise(r=>setTimeout(r,5)));
    expect(run).toHaveBeenCalledTimes(1);
    const [method,loaded,context,sources]=run.mock.calls[0];
    expect(method).toBe(SCENARIO_STPA);
    expect(loaded.map(row=>row.codeEvidence.files[0].filePath)).toEqual(['one.c','two.c']);
    expect(context.analysisContext.text).toContain('Evidence one');
    expect(context.analysisContext.text).toContain('Evidence two');
    expect(sources.map(source=>source.id)).toEqual(['one','two']);
  } finally { act(()=>root.unmount()); }
});
