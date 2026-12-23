import React,{useEffect,useState} from 'react';
import {openHazardSchema} from '../code-architecture-hazard-analysis/hazardSchema';
import {readHazardTransaction} from '../code-architecture-hazard-analysis/readHazardTransaction';
import {readArtifactStorage} from '../design-management/artifacts/artifactRepository';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {rawRecord,putRawRecord} from '../code-architecture-storage/chunkedRecord';

export async function affectedArtifacts(projectId,repoId,area){
  const db=await openHazardSchema();
  let runs;
  try{runs=await readHazardTransaction(db,'runMetadata',store=>store.index('projectId').getAll(String(projectId)),{});}
  finally{db.close();}
  const linked=runs.filter(run=>run.repoId===repoId || run.analysisScope?.sources?.some(s=>(s?.id||s)===repoId));
  const safety=linked.filter(run=>/stpa/i.test(run.hazardMethod));
  const analyses=(area?safety:linked).map(run=>({
    id:run.id,analysisScope:run.analysisScope,
    key:'hazard:'+run.id+':'+run.updatedAt, inputRevision:run.storageRevision,
    label:(run.hazardMethod || 'Hazard')+' analysis · '+run.id
  }));
  if(area==='safety')return analyses;
  const safetyRevision=JSON.stringify(safety.map(run=>[run.id,run.updatedAt,run.storageRevision]).sort());
  const result=area?[]:analyses;
  await readArtifactStorage(async store=>{
    let cursor=await store.transaction('metadata').store.openCursor();
    while(cursor){
      const item=cursor.value, config=item.config||{};
      const inputs=config.csciScope?[config.csciScope]:config.architectureSources||[];
      const direct=inputs.some(s=>s?.workspaceType==='code-architecture' && s.projectId===projectId && s.repoId===repoId);
      const owners=config.ownerProjects||[{id:config.projectId,workspaceType:config.workspaceType}];
      const projectSafety=['hazard-tracking-list','safety-requirements'].includes(config.templateId)
        && owners.some(owner=>owner.workspaceType==='code-architecture'&&owner.id===projectId);
      if(!item.deleted && (direct||projectSafety))result.push({
        id:item.id,key:'artifact:'+item.id+':'+item.revision, inputRevision:safety.length?safetyRevision:undefined,
        label:item.title||item.id
      });
      cursor=await cursor.continue();
    }
  });
  return result;
}

export default function DownstreamReview({projectId,repoId,scope,generation,area,onOpen}){
  const [rows,setRows]=useState(null),[error,setError]=useState(''),[page,setPage]=useState(0);
  const [saving,setSaving]=useState(false);
  const prefix=scope+':assurance:review:'+generation+':';
  useEffect(()=>{
    let active=true;
    setPage(0);setRows(null);setError('');
    affectedArtifacts(projectId,repoId,area).then(items=>{if(active)setRows(items);})
      .catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[projectId,repoId,prefix,area]);
  const safety=area==='safety';
  return <section className="as-linked as-card">
    {area?<header>
      <div><h3>{safety?'Linked STPA analyses':'Linked design artifacts'}</h3>
      <p>{safety?'Review STPA after software architecture changes.':'Review design after software architecture or linked STPA changes.'} Architecture v{generation}</p></div>
      {onOpen&&<button type="button" className="as-secondary" onClick={()=>onOpen()}>{safety?'Open STPA':'Open Design Management'}</button>}
    </header>:<><h3 className="font-semibold">Downstream review · v{generation}</h3>
    <p>Saved hazard analyses and design items referencing this source.</p></>}
    {error&&<p role="alert">{error}</p>}
    {!rows&&!error&&<p>Loading linked items…</p>}
    {rows && <ApprovalPage key={prefix+page} prefix={prefix} rows={rows} page={page} onSaving={setSaving} onOpen={onOpen}/>}
    {rows?.length>25&&<div><button disabled={saving || !page} onClick={()=>setPage(page-1)}>Previous</button> <button disabled={saving || (page+1)*25>=rows.length} onClick={()=>setPage(page+1)}>Next</button></div>}
    {rows?.length===0&&!error&&<p>No linked items for this repository.</p>}
  </section>;
}

export function ApprovalPage({prefix,rows,page,onSaving,onOpen}){
  const [approved,setApproved]=useState(null),[error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    const items=rows.slice(page*25,(page+1)*25);
    if(!items.length)return;
    (async()=>{
      const db=await openCbaIndexedDB();
      try{
        const confirmed=await Promise.all(items.map(item=>rawRecord(db,STORE,prefix+item.key)));
        if(active)setApproved(Object.fromEntries(items.map((item,i)=>[item.key,!!confirmed[i] && confirmed[i].inputRevision===item.inputRevision])));
      }finally{db.close();}
    })().catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[rows,page,prefix]);
  const [saving,setSaving]=useState(null);
  async function confirm({key,inputRevision}){
    setError('');setSaving(key);onSaving?.(true);
    try{const db=await openCbaIndexedDB();try{await putRawRecord(db,STORE,prefix+key,{at:Date.now(),inputRevision});}finally{db.close();}
      setApproved(prev=>({...prev,[key]:true}));}catch(e){setError(e.message);}
    finally{setSaving(null);onSaving?.(false);}
  }
  return <>
    {error&&<p role="alert">{error}</p>}
    {rows.slice(page*25,(page+1)*25).map(row=><div className="flex items-center justify-between gap-2 border-t py-1" key={row.key}>
      {onOpen?<button className="as-link" type="button" onClick={()=>onOpen(row)}>{row.label}</button>:row.label}
      <button className="as-secondary" type="button"  disabled={saving!==null || !approved || approved[row.key]} onClick={()=>confirm(row)}>{saving===row.key?'Saving…':!approved?(error?'Unavailable':'Loading…'):approved[row.key]?'Reviewed':'Mark reviewed'}</button></div>)}
  </>;
}
