import {useEffect,useRef,useState} from 'react';
import createWorker from './createHazardDraftWorker';
import {assertDraftScope,draftInputBudget,draftTransferPages,draftReceiver,DRAFT_OUTPUT_BYTES} from './hazardDraftTransfer';

// Retain only the current input revision across tab switches. A stale worker can
// never publish into another project, method, or context.
export default function useHazardDraft(enabled,input){
 const cache=useRef(null);
 const [state,setState]=useState(null),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
  if(cache.current?.input!==input)cache.current=null;
  if(!enabled || cache.current)return undefined;
  let worker,closed=false,pages;
  const receiver=draftReceiver(DRAFT_OUTPUT_BYTES);
  const fail=error=>{if(closed)return;closed=true;worker?.terminate();setState({input,status:'error',error:error.message});};
  const sendNext=async()=>{try{const page=await pages.next();if(!closed)worker.postMessage(page.done?{type:'input-end'}:{type:'input-page',tokens:page.value});}catch(error){fail(error);}};
  setState({input,status:'loading',progress:0});
  try{
   assertDraftScope(input);
   pages=draftTransferPages(input,draftInputBudget(input));
   worker=createWorker();
   worker.onmessage=({data})=>{
    if(closed)return;
    if(data.type==='input-ready'){sendNext();return;}
    if(data.type==='output-page'){try{receiver.add(data.tokens);worker.postMessage({type:'output-ready'});}catch(error){fail(error);}return;}
    if(data.type==='output-end'){try{data={run:receiver.finish()};}catch(error){fail(error);return;}}
    if(data.type==='progress'){
     if(Number.isFinite(data.progress))setState(previous=>({input,status:'loading',progress:Math.max(previous?.input===input?previous.progress||0:0,Math.min(99,Math.max(0,data.progress)))}));
     return;
    }
    closed=true;
    if(data.error)setState({input,status:'error',error:data.error});
    else{cache.current={input,run:data.run};setState({input,status:'ready',run:data.run});}
    worker.terminate();
   };
   worker.onerror=event=>{
    // This failure is surfaced by the panel's retryable error state. Cancel the
    // default global error report too, including late errors from retired work,
    // so a failed script download does not also open the development overlay.
    event.preventDefault?.();
    if(closed)return;
    closed=true;
    setState({input,status:'error',error:event.message || 'Unable to prepare hazard table. Reload xHandle and retry.'});
    worker.terminate();
   };
   worker.postMessage({type:'input-start'});
  }catch(error){closed=true;worker?.terminate();setState({input,status:'error',error:error.message});}
  return ()=>{closed=true;worker?.terminate();};
 },[enabled,input,attempt]);
 const result=cache.current?.input===input?cache.current:state?.input===input?state:null;
 return {progress:result?.run?100:result?.progress||0,run:enabled?result?.run || null:null,loading:enabled&&!result?.run&&result?.status!=='error',error:enabled?result?.error:null,retry:()=>setAttempt(n=>n+1)};
}
