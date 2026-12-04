import React,{useEffect,useState} from 'react';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {iterateRecordArray,rawRecord} from '../code-architecture-storage/chunkedRecord';

export default function ScopeAssessment({storageScope,observation,openObservations}){
  const [state,setState]=useState(null);
  const [requested,setRequested]=useState(false);
  useEffect(()=>{
    if(!requested || !observation?.total)return;
    const abort=new AbortController();
    async function scan(){
      const observations=await openObservations();
      const paths=new Set(),context=new Set();
      try{
        for(let page=0;page<Math.ceil(observation.total/50);page++){
          if(abort.signal.aborted)return;
          const changes=await observations.get('changes',[observation.id,page]);
          if(!changes)throw Error('A change page is unavailable. Repeat the repository check.');
          for(const change of changes){paths.add(change.path);if(change.previousPath)paths.add(change.previousPath);}
        }
      }finally{observations.close();}
      const db=await openCbaIndexedDB();
      try{
        const rows=await rawRecord(db,STORE,storageScope);
        if(!rows)throw Error('The source has no saved architecture.');
        let affected=0;
        const csci=new Set(),csc=new Set(),csu=new Set();
        for await(const batch of iterateRecordArray(db,STORE,rows,{signal:abort.signal})){
          for(const row of batch){
            const files=[row.fromFile,row.toFile].filter(Boolean);
            if(!files.some(path=>paths.has(path)))continue;
            affected++;
            for(const side of ['from','to']){
              const allocation=row[side+'Architecture'] || row.architecture;
              if(!allocation?.csci)continue;
              const parent=[allocation.subsystem,allocation.csci];
              csci.add(JSON.stringify(parent));
              if(allocation.csc)csc.add(JSON.stringify([...parent,allocation.csc]));
              if(allocation.csu)csu.add(JSON.stringify([...parent,allocation.csc,allocation.csu]));
            }
            for(const path of files)if(!paths.has(path))context.add(path);
          }
        }
        if(!abort.signal.aborted)setState({affected,context:context.size,csci:csci.size,csc:csc.size,csu:csu.size});
      }finally{db.close();}
    }
    setState(null);
    scan().catch(e=>{if(!abort.signal.aborted)setState({error:e.message});});
    return ()=>abort.abort();
  },[requested,observation,openObservations,storageScope]);
  if(!observation?.total)return <p>Check a known baseline for outstanding changes to scope an update.</p>;
  return <section className="space-y-3"><h3 className="font-semibold">Incremental analysis scope</h3>
    <p>{observation.total} changed files · Target commit {observation.targetSha.slice(0,12)}</p>
    <button className="rounded border px-3 py-2" onClick={()=>setRequested(!requested)}>{requested?'Close scope':'Inspect affected architecture'}</button>
    {requested&&(state?.error?<p role="alert">{state.error}</p>:state?<p>{state.affected} relationships reference a changed endpoint file. {state.context} additional endpoint files provide context. Affected allocations include {state.csci} CSCIs, {state.csc} CSCs and {state.csu} CSUs.</p>:<p role="status">Checking saved relationships…</p>)}
  </section>;
}
