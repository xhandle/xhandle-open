import React,{useEffect,useRef,useState} from 'react';
import {compareRelationships} from './compareVersionRows';

export default function RelationshipComparison({comparison}){
  const work=useRef(null);
  const [rows,setRows]=useState(null),[busy,setBusy]=useState(false),[done,setDone]=useState(false),[error,setError]=useState('');
  useEffect(()=>()=>{if(work.current){work.current.controller.abort();work.current.iterator.return().catch(()=>{});work.current=null;}},[]);
  async function next(){
    if(!work.current){
      const controller=new AbortController();
      work.current={controller,iterator:compareRelationships(comparison,controller.signal)};
    }
    const {iterator,controller}=work.current;
    setBusy(true);
    try {
      const page=[];
      while(page.length<50){
        const entry=await iterator.next();
        if(controller.signal.aborted)return;
        if(entry.done){setDone(true);break;}
        page.push(entry.value);
      }
      setRows(page);
    }catch(e){if(!controller.signal.aborted){setError(e.message);setDone(true);}}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  return <div>
    {!done&&<button disabled={busy} onClick={next}>{busy?'Comparing relationships…':rows?'Next differences':'Inspect relationship differences'}</button>}
    {error&&<p role="alert">{error}</p>}
    {rows?.map(row=><p key={row.id}><strong>{row.kind}</strong> · {row.id} · {row.before===row.after?row.after:[row.before,row.after].filter(Boolean).join(' → ')}</p>)}
    {done&&!error&&<p>Comparison complete.</p>}
  </div>;
}
