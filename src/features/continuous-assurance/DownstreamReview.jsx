import React,{useEffect,useState} from 'react';
import {openHazardSchema} from '../code-architecture-hazard-analysis/hazardSchema';
import {readHazardTransaction} from '../code-architecture-hazard-analysis/readHazardTransaction';
import {readArtifactStorage} from '../design-management/artifacts/artifactRepository';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {rawRecord,putRawRecord} from '../code-architecture-storage/chunkedRecord';

export async function affectedArtifacts(projectId,repoId){
  const db=await openHazardSchema();
  let runs;
  try{runs=await readHazardTransaction(db,'runMetadata',store=>store.index('projectId').getAll(String(projectId)),{});}
  finally{db.close();}
  const sourceMatches=s=>s.workspaceType==='code-architecture' && s.projectId===projectId && s.repoId===repoId;
  const result=runs.filter(run=>run.repoId===repoId || run.analysisScope?.sources?.some(s=>(s.id||s)===repoId))
    .map(run=>({key:'hazard:'+run.id+':'+run.updatedAt,label:(run.hazardMethod || 'Hazard')+' analysis · '+run.id}));
  await readArtifactStorage(async store=>{
    let cursor=await store.transaction('metadata').store.openCursor();
    while(cursor){
      const item=cursor.value;
      if(!item.deleted && item.config?.architectureSources?.some(sourceMatches))result.push({
        key:'artifact:'+item.id+':'+item.revision,label:item.title||item.id
      });
      cursor=await cursor.continue();
    }
  });
  return result;
}

export default function DownstreamReview({projectId,repoId,scope,generation}){
  const [rows,setRows]=useState(null),[error,setError]=useState(''),[page,setPage]=useState(0);
  const [saving,setSaving]=useState(false);
  const prefix=scope+':assurance:review:'+generation+':';
  useEffect(()=>{
    let active=true;
    setPage(0);setRows(null);setError('');
    affectedArtifacts(projectId,repoId).then(items=>{if(active)setRows(items);})
      .catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[projectId,repoId,prefix]);
  return <section className="rounded border p-3"><h3 className="font-semibold">Downstream review · v{generation}</h3>
    <p>Saved hazard analyses and design items referencing this source.</p>
    {error&&<p role="alert">{error}</p>}
    {!rows&&!error&&<p>Loading linked items…</p>}
    {rows && <ApprovalPage key={prefix+page} prefix={prefix} rows={rows} page={page} onSaving={setSaving}/>}
    {rows?.length>25&&<div><button disabled={saving || !page} onClick={()=>setPage(page-1)}>Previous</button> <button disabled={saving || (page+1)*25>=rows.length} onClick={()=>setPage(page+1)}>Next</button></div>}
    {rows?.length===0&&!error&&<p>No linked items listed.</p>}
  </section>;
}

export function ApprovalPage({prefix,rows,page,onSaving}){
  const [approved,setApproved]=useState(null),[error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    const items=rows.slice(page*25,(page+1)*25);
    if(!items.length)return;
    (async()=>{
      const db=await openCbaIndexedDB();
      try{
        const confirmed=await Promise.all(items.map(item=>rawRecord(db,STORE,prefix+item.key)));
        if(active)setApproved(Object.fromEntries(items.map((item,i)=>[item.key,!!confirmed[i]])));
      }finally{db.close();}
    })().catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[rows,page,prefix]);
  const [saving,setSaving]=useState(null);
  async function confirm(key){
    setError('');setSaving(key);onSaving?.(true);
    try{const db=await openCbaIndexedDB();try{await putRawRecord(db,STORE,prefix+key,{at:Date.now()});}finally{db.close();}
      setApproved(prev=>({...prev,[key]:true}));}catch(e){setError(e.message);}
    finally{setSaving(null);onSaving?.(false);}
  }
  return <>
    {error&&<p role="alert">{error}</p>}
    {rows.slice(page*25,(page+1)*25).map(row=><div className="flex items-center justify-between gap-2 border-t py-1" key={row.key}>
      {row.label}<button disabled={saving!==null || !approved || approved[row.key]} onClick={()=>confirm(row.key)}>{saving===row.key?'Saving…':!approved?(error?'Unavailable':'Loading…'):approved[row.key]?'Reviewed':'Mark reviewed'}</button></div>)}
  </>;
}
