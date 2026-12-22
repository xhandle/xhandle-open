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
  if(progress?.repositoryProgress&&progress.status==='review-required'){
    return <div className="as-progress-details">{progress.completed} of {progress.total} files accounted for · {progress.deferredFiles?.length} unresolved · Architecture unchanged</div>;
  }
  if(progress?.repositoryProgress){
    const {verified,restored,retries,failures,failed,lastIssue,active,queued,capacityMessage,target}=progress.repositoryProgress;
    return <div className="as-progress-details">
      <span>{progress.repositoryProgress.screened||0} screened out · {verified} analyzed · {progress.repositoryProgress.pendingReview||0} pending review · {restored} sections reused · {retries} retries · {failed} sections needing attention</span>
      {failures&&<span>Failed requests · {failures.truncated} truncated · {failures.timeout} timed out · {failures.validation} validation · {failures.transport} transport</span>}
      <span>{active-queued} in flight · {queued} waiting for capacity · target {target} output tokens</span>
      {capacityMessage&&<p>{capacityMessage}</p>}
      {lastIssue&&<p>Most recent issue — {lastIssue}</p>}
    </div>;
  }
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
  if(progress?.status==='running' && progress.plan && Number.isFinite(progress.total)){
    return `Net architecture update · ${progress.completed || 0} / ${progress.total} files`;
  }
  return progress?.phase || 'Automatic update';
}

export function UpdateRevisionDetails({progress}){
  const plan=progress?.plan;
  if(!plan)return null;
  return <div className="as-update-revisions">
    <strong>Baseline {plan.baselineSha.slice(0,8)} → target {plan.targetSha.slice(0,8)}</strong>
    {plan.previousTarget && <span> · Superseded {plan.previousTarget.slice(0,8)} retained in History</span>}
    <dl>{[['added','New in Git'],['modified','Modified in Git'],['deleted','Deleted in Git'],['renamed','Renamed in Git'],['excludedTests','Tests excluded'],['excludedNonProduction','Development / generated files excluded'],['additional','Additional callers'],
      ['resumed','Previously reviewed'],['reused','Reused analyses']].map(([key,label])=>
      <div key={key}><dt>{label}</dt><dd>{plan[key] ?? 0}</dd></div>)}</dl>
    {plan.lookahead && <span>Lookahead · {plan.lookahead.pending} pending · {plan.lookahead.reused} reused · {plan.lookahead.discarded} discarded</span>}
    {progress.impactReason && <span>Dependency review triggered by {progress.impactReason}</span>}
  </div>;
}
