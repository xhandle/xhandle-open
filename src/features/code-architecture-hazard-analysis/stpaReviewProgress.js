const stages={preparing:'Preparing validation',analyzing:'Analyzing',correcting:'Correcting',verifying:'Verifying',reconciling:'Reconciling',saving:'Saving',waiting:'Waiting',complete:'Complete'};
const duration=milliseconds=>{const seconds=Math.max(0,Math.floor(milliseconds/1000));return seconds<60?`${seconds}s`:`${Math.floor(seconds/60)}m ${seconds%60}s`;};
export function stpaReviewProgress(value={},rowCount=0,now=Date.now()){
 const metrics=value.metrics||{},phase=value.status==='complete'?'saving':value.status==='pending'?'waiting':metrics.reviewPhase||'preparing';
 const label=stages[phase]||'Validating';
 const counts=[];
 if(Number.isFinite(metrics.analysisCalls))counts.push(`${metrics.analysisCalls} data operations`);
 if(Number.isFinite(metrics.changedRecords))counts.push(`${metrics.changedRecords} assessment updates saved`);
 if(metrics.genericFallbackInitial>0&&Number.isInteger(metrics.genericFallbackRemaining))counts.push(`${metrics.genericFallbackRemaining} fallback assessments remaining`);
 const timing=[];
 if(Number.isFinite(metrics.elapsedMs))timing.push(`Elapsed ${duration(metrics.elapsedMs)}`);
 if(Number.isFinite(metrics.lastActivityAt))timing.push(`Last recorded activity ${duration(now-metrics.lastActivityAt)} ago`);
 else timing.push('Waiting for the first recorded activity');
 return {phase:'claude-code-review',step:0,total:0,indeterminate:true,statusLabel:label,
  message:`${label}: complete STPA dataset (${rowCount.toLocaleString()} assessments).${counts.length?' '+counts.join(' · ')+'.':''}`,
  progressLabel:timing.join(' · ')};
}
export function codeHazardActivityDetail(progress){
 return {indeterminate:Boolean(progress?.indeterminate),statusLabel:progress?.statusLabel,progressLabel:progress?.progressLabel};
}
