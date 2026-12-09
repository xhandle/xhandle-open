import React,{useEffect,useState} from 'react';
import {loadAssuranceSummary,assuranceSummaryText} from './assuranceSummary';

export default function AssuranceSummary({scope,source,openObservations,generation}) {
  const [report,setReport]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0);
  useEffect(()=>{
    let active=true;setLoading(true);setError('');setReport(null);
    loadAssuranceSummary({scope,source,openObservations}).then(value=>{if(active)setReport(value);})
      .catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[scope,source,openObservations,generation,refresh]);
  function download(){
    const url=URL.createObjectURL(new Blob([assuranceSummaryText(report)],{type:'text/markdown;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download='assurance-summary.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <section className="as-card space-y-4" aria-label="Assurance summary report">
    <header><h3>Assurance summary</h3><p>What changed, why files were reviewed, and what remains outstanding.</p></header>
    <button disabled={loading} onClick={()=>setRefresh(value=>value+1)}>Refresh report</button>
    {loading&&<p role="status">Reading saved review evidence…</p>}
    {error&&<p role="alert">{error}</p>}
    {!loading&&!error&&!report&&<p>No automatic update reviews have been saved for this source yet.</p>}
    {report&&<>
      <p><strong>{report.complete?'Completed update':'Partial update'}</strong> · As of version {report.sequence}</p>
      <p>Baseline {report.baselineSha?.slice(0,12)} → target {report.targetSha?.slice(0,12)}</p>
      {report.text.map((text,index)=><p key={index}>{text}</p>)}
      <button onClick={download}>Download summary</button>
      <details><summary>Diff assessment criteria</summary>
        <p>Modified source is checked for changes to responsibilities, behavior, interfaces, dependencies, data and control flow, state, error handling, and resource lifecycle. Equivalent syntax can retain existing analysis; meaningful changes or uncertainty require analysis. New files must match the baseline file types. Dependency changes can require caller review even when the caller itself is unchanged.</p>
      </details>
      <h4>File decisions and architecture changes</h4>
      {report.entries.map(file=><details key={file.path}>
        <summary>{file.path} · {file.decision}</summary>
        <p>{file.kind==='dependency'?'Not in the saved repository diff; reviewed as a connected source.':`Repository change: ${file.kind}.`}</p>
        <p>{file.reason}</p>
        <p>{file.narrative}</p>
        {file.review&&<p>Merged in version {file.review.id}.</p>}
        {!!file.review?.examples?.length&&<><p>Examples from the saved relationship changes:</p><ul>{file.review.examples.map((item,index)=><li key={index}>{item.kind}: {item.from} → {item.to}{item.traceId?` · ${item.traceId}`:''}</li>)}</ul></>}
      </details>)}
    </>}
  </section>;
}
