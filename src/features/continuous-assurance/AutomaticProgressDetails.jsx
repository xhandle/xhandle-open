import React,{useEffect,useState} from 'react';

export function mergeAutomaticProgress(previous,next){
  if(next.status!=='running' || previous?.path!==next.path)return next;
  // Preserve saved chunk counters through consolidation/saving messages, but
  // never carry them to another file or another run.
  const saved=Object.fromEntries(['currentChunk','totalChunks','completedChunks','savedSections','retryCount','retryReason','lastSavedAt'].filter(key=>previous[key]!==undefined).map(key=>[key,previous[key]]));
  return {...saved,...next};
}
export default function AutomaticProgressDetails({progress}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{setNow(Date.now());if(progress?.status!=='running')return undefined;
    const timer=setInterval(()=>setNow(Date.now()),5000);return ()=>clearInterval(timer);
  },[progress?.status]);
  if(!progress?.totalChunks)return null;
  const age=progress.lastSavedAt?Math.max(0,Math.floor((now-progress.lastSavedAt)/1000)):null;
  const elapsed=age===null?'Awaiting first saved section':age<60?`${age}s ago`:`${Math.floor(age/60)}m ${age%60}s ago`;
  return <div className="as-progress-details">
    <span><b>{progress.completedChunks || 0} / {progress.totalChunks}</b> chunks saved</span>
    {progress.savedSections>0&&<span>{progress.savedSections} smaller sections saved</span>}
    <span>Last saved progress: {elapsed}</span>
    {progress.retryCount>0&&<details><summary>Retries / splits: {progress.retryCount}</summary><p>{progress.retryReason}</p></details>}
  </div>;
}

export function automaticProgressHeading(progress){
  if(progress?.status==='running' && ['recovery','latest'].includes(progress.updateStage)){
    const label=progress.updateStage==='recovery'?'Recovering previous update':'Updating latest checked revision';
    return Number.isFinite(progress.total)?`${label}: ${progress.completed || 0} / ${progress.total} files`:label;
  }
  return progress?.phase || 'Automatic update';
}
export function UpdateRevisionDetails({progress}){
  if(progress?.status!=='running' || !progress.updateTargetSha)return null;
  return <small className="as-update-revisions">{progress.updateStage==='recovery'
    ? `Recovery target ${progress.updateTargetSha.slice(0,8)} · Latest checked revision ${progress.latestTargetSha?.slice(0,8)} follows after recovery`
    : `Target ${progress.updateTargetSha.slice(0,8)} · Recovery complete`}</small>;
}
