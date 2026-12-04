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
  const [rows,setRows]=useState([]),[approved,setApproved]=useState({}),[error,setError]=useState(''),[page,setPage]=useState(0);
  const prefix=scope+':assurance:review:'+generation+':';
  useEffect(()=>{
    let active=true;
    (async()=>{
      const items=await affectedArtifacts(projectId,repoId);
      const db=await openCbaIndexedDB();
      try{
        const confirmed=await Promise.all(items.map(item=>rawRecord(db,STORE,prefix+item.key)));
        if(active){setRows(items);setApproved(Object.fromEntries(items.map((item,i)=>[item.key,!!confirmed[i]])));}
      }finally{db.close();}
    })().catch(e=>active&&setError(e.message));
    return ()=>{active=false;};
  },[projectId,repoId,prefix]);
  async function confirm(key){
    try{const db=await openCbaIndexedDB();try{await putRawRecord(db,STORE,prefix+key,{at:Date.now()});}finally{db.close();}
      setApproved(prev=>({...prev,[key]:true}));}catch(e){setError(e.message);}
  }
  return <section className="rounded border p-3"><h3 className="font-semibold">Downstream review · v{generation}</h3>
    <p>Saved hazard analyses and design items referencing this source.</p>
    {error&&<p role="alert">{error}</p>}
    {rows.slice(page*25,(page+1)*25).map(row=><div className="flex items-center justify-between gap-2 border-t py-1" key={row.key}>
      {row.label}<button disabled={approved[row.key]} onClick={()=>confirm(row.key)}>{approved[row.key]?'Reviewed':'Mark reviewed'}</button></div>)}
    {rows.length>25&&<div><button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button> <button disabled={(page+1)*25>=rows.length} onClick={()=>setPage(page+1)}>Next</button></div>}
    {!rows.length&&!error&&<p>No linked items listed.</p>}
  </section>;
}
