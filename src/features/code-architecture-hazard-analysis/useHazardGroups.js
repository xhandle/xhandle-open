import {sha256} from 'hash.js';
import {cachedHazardGroups} from './hazardWorkingSetCache';
import {useEffect,useRef,useState} from 'react';
import {PAGED_HAZARD} from './hazardRowIndex';
import requestHazardRows from './requestHazardRows';
import {hazardGroupIndex} from './hazardGroupIndex';
import createHazardGroupWorker from './createHazardGroupWorker';

export function buildRegister(index,{groups,method,warning}){
  const {terms,findings}=index;
  const register=groups.map((ids,id)=>{
    const rows=new Set();
    for(const i of ids){
      terms[i].group=id;
      for(const row of terms[i].rows)rows.add(row);
    }
    const counts=new Map();
    for(const row of rows){
      const scenario=findings[row].scenario;
      counts.set(scenario,(counts.get(scenario)||0)+1);
    }
    const lead=ids.reduce((a,b)=>terms[a].rows.length>=terms[b].rows.length?a:b);
    return {id,ids,counts,title:terms[lead].text,rows:[...rows]};
  });
  register.sort((a,b)=>b.counts.size-a.counts.size||b.rows.length-a.rows.length||a.title.localeCompare(b.title));
  return {...index,register,method,warning,identity:Symbol()};
}

export default function useHazardGroups(enabled,run,sheet){
  const [state,setState]=useState(null),[attempt,retry]=useState(0);
  const descriptor=run?.[PAGED_HAZARD];
  const savedKey=descriptor?.revision!=null?JSON.stringify([run.projectId,run.repoId,run.id,
    descriptor.kind,descriptor.revision,descriptor.generation,descriptor.total]):null;
  const source=enabled?(savedKey||sheet):null;
  const bypass=useRef(false);
  useEffect(()=>{
    if(!source){setState(null);return;}
    const controller=new AbortController();
    const {signal}=controller;
    let worker;
    const update=value=>{if(!signal.aborted)setState({source,...value});};
    const fail=error=>{worker?.terminate();update({error:error.message||'Could not prepare groups.'});};
    async function prepare(){
      update({progress:'Checking saved hazard groups…'});
      let index,revision=savedKey;
      if(!descriptor){
        const builder=hazardGroupIndex(sheet[0]);
        for(let i=1;i<sheet.length;i++)builder.add(sheet[i]);
        index=builder.finish();
        revision=JSON.stringify([run.projectId,run.repoId,run.id,sha256().update(JSON.stringify(index)).digest('hex')]);
      }
      // Invalidate the projection if the tokenizer, model or thresholds change.
      const key=revision && 'minilm-tfidf-v2:'+revision;
      const persist=Boolean(key && run.id && !run.finalSavePending);
      const force=bypass.current;
      bypass.current=false;
      if(persist && !force){
        const cached=await cachedHazardGroups(run.id,key,signal).catch(()=>null);
        if(signal.aborted)return;
        if(cached){
          if(descriptor)await requestHazardRows(run,{operation:'validate',signal});
          try{
            const data=buildRegister(cached.index,cached.result);
            update({data,reused:true});
            return;
          }catch{ /* Ignore an unreadable projection and rebuild from the saved summary. */ }
        }
      }
      update({progress:'Reading hazard descriptions…'});
      if(descriptor){
        index=await requestHazardRows(run,{operation:'hazardGroups',signal:controller.signal,
          onProgress:({completed,total})=>update({progress:'Reading hazards · '+Math.floor(100*completed/total)+'%'})});
      }
      if(controller.signal.aborted)return;
      update({progress:'Comparing descriptions locally…'});
      worker=createHazardGroupWorker();
      worker.onerror=fail;
      worker.onmessage=async({data})=>{
        if(data.error){fail(new Error(data.error));return;}
        if(!data.result){update({progress:'Comparing hazards · '+Math.floor(100*data.done/data.total)+'%'});return;}
        worker.terminate();
        try{
          if(descriptor)await requestHazardRows(run,{operation:'validate',signal});
          if(signal.aborted)return;
          let unsaved=false;
          if(persist){
            try{await cachedHazardGroups(run.id,key,signal,{index,result:data.result});}
            catch{unsaved=true;}
          }
          update({data:buildRegister(index,data.result),unsaved});
        }catch(error){fail(error);}
      };
      worker.postMessage(index.terms.map(({key})=>({key})));
    }
    const timer=setTimeout(()=>prepare().catch(fail),100);
    return ()=>{clearTimeout(timer);controller.abort();worker?.terminate();};
    // The saved descriptor or immutable summary owns the data, independent of viewport filters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[source,attempt]);
  return {...(source && state?.source===source?state:{}),retry:()=>{bypass.current=true;retry(x=>x+1);}};
}
