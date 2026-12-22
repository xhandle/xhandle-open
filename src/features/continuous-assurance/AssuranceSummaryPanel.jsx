import React,{useEffect,useRef,useState} from 'react';
import {PanelLeftClose,PanelLeftOpen} from 'lucide-react';
import {loadAssuranceSummary,assuranceSummaryText} from './assuranceSummary';

export default function AssuranceSummary({scope,source,openObservations,projectId,repoId,versionId,generation}) {
  const [report,setReport]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    let active=true;setLoading(true);setError('');setReport(null);
    loadAssuranceSummary({scope,source,openObservations,projectId,repoId,versionId,signal:controller.signal}).then(value=>{if(active)setReport(value);})
      .catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;controller.abort();};
  },[scope,source,openObservations,projectId,repoId,versionId,generation,refresh]);
  function download(){
    const url=URL.createObjectURL(new Blob([assuranceSummaryText(report)],{type:'text/markdown;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download='assurance-summary-v'+report.sequence+'.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const content=<section className="as-card as-document" aria-label="Assurance summary report">
    <header><h3>Assurance summary</h3><div>
    <button disabled={loading} onClick={()=>setRefresh(value=>value+1)}>Refresh report</button> {report&&<button onClick={download}>Download summary</button>}</div></header>
    {loading&&<p role="status">Reading saved review evidence…</p>}
    {error&&<p role="alert">{error}</p>}
    {!loading&&!error&&!report&&<p>No automatic update reviews have been saved for this source yet.</p>}
    {report&&<>
      <p className="as-document-meta">{report.complete?'Completed update':'Partial update'} · Version {report.sequence} · {report.baselineSha?.slice(0,12)} → {report.targetSha?.slice(0,12)}</p>
      {versionId&&<small>Saved update · Safety links reflect the assessments available when this document was opened.</small>}
      {report.sections.map(section=><section key={section.title}>
        <h4 data-reader-heading="" tabIndex={-1}>{section.title}</h4>
        {section.paragraphs.map((item,index)=><div key={index} className={item.safety?'as-significant':item.attention?'as-attention':undefined}>
          {item.safety&&<strong>Safety significant</strong>}
          {item.attention&&<strong>Safety review</strong>}
          {item.subject&&<strong>{item.subject} · {item.count} {item.count===1?'relationship':'relationships'}</strong>}
          <p>{item.text}</p>
          {item.paths&&<details><summary>Files awaiting assessment</summary><ul>{item.paths.map(path=><li key={path}>{path}</li>)}</ul></details>}
          {item.path&&<small>{item.path}</small>}
        </div>)}
      </section>)}
      <small>Counts reflect cumulative review operations, not a net count of unique relationships.</small>
      <details><summary data-reader-heading="">Supporting evidence</summary>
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
      </details>
    </>}
  </section>;
  return versionId?<ReaderLayout report={report}>{content}</ReaderLayout>:content;
}

function ReaderLayout({report,children}){
  const body=useRef(null),jumpPosition=useRef(null);
  useEffect(()=>{
    jumpPosition.current=null;
    body.current.scrollTop=0;
    setActive(0);
  },[report]);
  const [expanded,setExpanded]=useState(()=>window.innerWidth>=720);
  const [active,setActive]=useState(0);
  const titles=report?[...report.sections.map(section=>section.title),'Supporting evidence']:[];
  function jump(index){
    const pane=body.current;
    const heading=pane.querySelectorAll('[data-reader-heading]')[index];
    if(heading.tagName==='SUMMARY')heading.parentElement.open=true;
    pane.scrollTop+=heading.getBoundingClientRect().top-pane.getBoundingClientRect().top-20;
    // At the bottom, several headings may share the same clamped scroll position.
    jumpPosition.current=pane.scrollTop;
    heading.focus({preventScroll:true});
    setActive(index);
  }
  function trackSection(event){
    const pane=event.currentTarget;
    if(pane.scrollTop===jumpPosition.current)return;
    jumpPosition.current=null;
    const top=pane.getBoundingClientRect().top+24;
    let current=0;
    pane.querySelectorAll('[data-reader-heading]').forEach((heading,index)=>{
      if(heading.getBoundingClientRect().top<=top)current=index;
    });
    setActive(current);
  }
  const Toggle=expanded?PanelLeftClose:PanelLeftOpen;
  return <div className="as-reader-layout">
    <nav className="as-contents" aria-label="Table of contents">
      <button aria-expanded={expanded} aria-controls="as-contents-list"
        aria-label={expanded?'Collapse table of contents':'Expand table of contents'}
        onClick={()=>setExpanded(value=>!value)}>
        <Toggle size={18} aria-hidden="true"/>{expanded&&'Table of contents'}
      </button>
      <div id="as-contents-list" hidden={!expanded}>
        {titles.map((title,index)=><button key={title} aria-current={index===active?'location':undefined}
          onClick={()=>jump(index)}>{title}</button>)}
      </div>
    </nav>
    <div ref={body} className="as-reader-body" tabIndex={0} role="region" aria-label="Document" onScroll={trackSection}>
      {children}
    </div>
  </div>;
}
