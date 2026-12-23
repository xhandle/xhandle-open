import {useEffect,useMemo,useState} from 'react';
import {diagramTargets,safetyCollector} from './diagramSafety';
import requestHazardRows from '../features/code-architecture-hazard-analysis/requestHazardRows';

const empty=new Map();
export default function useDiagramSafety(rows,sourceId,summary,run,buildTargets=diagramTargets){
  const enabled=Boolean(run || summary?.length);
  const targets=useMemo(()=>enabled?buildTargets(rows,sourceId):[],[rows,sourceId,enabled,buildTargets]);
  const local=useMemo(()=>{
    if(run || !summary?.length)return empty;
    const collector=safetyCollector(targets),consume=collector.consume(summary[0]);
    for(let i=1;i<summary.length;i++)consume(summary[i]);
    return collector.matched;
  },[summary,targets,run]);
  const [remote,setRemote]=useState(null);
  useEffect(()=>{
    if(!run || !targets.length)return;
    const controller=new AbortController();
    requestHazardRows(run,{operation:'diagramSafety',targets,signal:controller.signal}).then(ids=>{
      if(!controller.signal.aborted)setRemote({targets,run,ids:new Map(ids)});
    }).catch(()=>{
      if(!controller.signal.aborted)setRemote({targets,run,ids:empty,error:true});
    });
    return ()=>controller.abort();
  },[run,targets]);
  if(!run || !targets.length)return {ids:local};
  return remote?.targets===targets && remote.run===run ? remote : {ids:empty,loading:true};
}
