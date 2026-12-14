import React, { useEffect, useId, useState } from 'react';
import { Activity, ArrowUpRight, Clock3, Files, GitCommitHorizontal, GitCompareArrows, Layers } from 'lucide-react';

const number = value => value == null ? '—' : value.toLocaleString();
const date = value => new Date(value).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

function Metric({ icon: Icon, label, value, note, onClick }) {
  return <button type="button" className="as-metric" onClick={onClick}>
    <div><Icon size={16} aria-hidden="true"/>{label}</div>
    <strong>{value}</strong>
    <small>{note}</small>
    <ArrowUpRight className="as-metric-arrow" size={15} aria-hidden="true"/>
  </button>;
}

function DriftDistribution({ observation }) {
  if (!observation.counts) {
    return <div className="as-setup"><h4>{number(observation.total)} outstanding files</h4>
      <p>This check predates the breakdown by change type.</p></div>;
  }
  const counts = Object.entries(observation.counts);
  let end = 0;
  const segments = counts.filter(([, value]) => value > 0).map(([kind, value]) => {
    const start = end;
    end += 100 * value / observation.total;
    return `var(--as-${kind}) ${start}% ${end}%`;
  });
  const style = segments.length ? { background: `conic-gradient(${segments.join(',')})` } : {};
  return <div className="as-distribution">
    <div className="as-ring" style={style}><b>{number(observation.total)}</b></div>
    <dl>{counts.map(([kind, value]) => <div key={kind}>
      <dt><i style={{ background: `var(--as-${kind})` }}/>{kind}</dt><dd>{number(value)}</dd>
    </div>)}</dl>
  </div>;
}

export function ReviewProgressTrend({points=[],running=false,chunks=false,total}) {
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    setNow(Date.now());
    if(!running)return undefined;
    const timer=setInterval(()=>setNow(Date.now()),5000);
    return ()=>clearInterval(timer);
  },[running]);
  if(!points.length)return <div className="as-trend"><small>Review progress will appear when an automatic update starts.</small></div>;
  const first=points[0],last=points.at(-1),end=Math.max(last.at,now),duration=Math.max(1,end-first.at);
  const maximum=Math.max(1,last.reviews);
  const x=at=>2+296*(at-first.at)/duration,y=reviews=>54-50*reviews/maximum;
  // Steps represent completed reviews; a flat segment means no review finished.
  const path=points.slice(1).reduce((d,point)=>d+` H ${x(point.at)} V ${y(point.reviews)}`,`M 2 ${y(first.reviews)}`)+` H ${x(end)}`;
  const elapsed=Math.floor(duration/1000),time=elapsed<60?`${elapsed}s`:`${Math.floor(elapsed/60)}m ${elapsed%60}s`;
  return <div className="as-trend as-review-trend">
    <div className="as-trend-labels"><small>{chunks?'Current file · chunks saved':'File reviews this run'}</small><small>{last.reviews}{chunks?` / ${total} saved`:' finished'}</small></div>
    <svg viewBox="0 0 300 58" preserveAspectRatio="none" role="img" aria-label={chunks?`${last.reviews} of ${total} chunks saved. Observed over ${time}.`:`${last.reviews} file reviews finished over ${time}. Rechecks count as reviews.`}>
      <path d={path} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
    </svg>
    <div className="as-trend-labels"><small>{chunks?'Observed start':'Start'} · {first.reviews}</small><small>{time} elapsed{running?' · running':''}</small></div>
  </div>;
}

export default function DriftOverview({ latest, history, checkpoint, generation, sha, setSha, busy, check, openTab, reviewProgress=[], reviewRunning=false, chunkProgress=null, updateProgress=null }) {
  const inputId = useId();
  const [editing, setEditing] = useState(false);
  const known = latest?.total != null;
  const valid = /^[a-f0-9]{40}$/i.test(sha.trim());
  const coverage = latest?.coverage;
  const matchingPlan = updateProgress?.plan?.baselineSha === latest?.baselineSha && updateProgress?.plan?.targetSha === latest?.targetSha;
  const scopedTotal = latest?.total === 0 ? 0 : matchingPlan && Number.isSafeInteger(updateProgress?.total) && updateProgress.total >= 0 ? updateProgress.total : null;
  const accounted = scopedTotal == null ? 0 : Math.min(scopedTotal, Math.max(0, updateProgress?.completed || 0));
  const scopeNote = scopedTotal == null ? 'Scope not yet determined' : `${number(accounted)} accounted for · ${number(scopedTotal - accounted)} remaining`;

  function compare(event) {
    event.preventDefault();
    if (busy || !valid) return;
    check();
  }
  return <>
    <div className="as-metrics">
      <Metric icon={Layers} label="Source version" value={`v${generation}`} onClick={()=>openTab('History')}
        note={checkpoint ? `${number(checkpoint.rowCount)} checkpoint relationships` : 'Original architecture'}/>
      <Metric icon={Files} label="Files to account for" value={number(scopedTotal)} onClick={()=>openTab('Changes')}
        note={scopeNote}/>
      <Metric icon={Activity} label="New changes" value={number(latest?.newCount)} onClick={()=>openTab('Changes')} note="Since the previous check"/>
    </div>
    <div className="as-grid">
      <section className="as-card">
        <header><GitCompareArrows size={17}/><h3><button type="button" className="as-card-target" onClick={()=>openTab('Changes')}>Drift resolution <ArrowUpRight size={14} aria-hidden="true"/></button></h3>
        </header>
        {scopedTotal != null ? <div className="as-distribution"><div className="as-ring"><b>{number(scopedTotal)}</b></div><dl><div><dt>Accounted for</dt><dd>{number(accounted)}</dd></div><div><dt>Remaining</dt><dd>{number(scopedTotal - accounted)}</dd></div></dl></div> : known ? <div className="as-setup"><h4>Determining update scope</h4><p>The file count will appear when the update plan is ready.</p></div> : <div className="as-setup">
          <GitCommitHorizontal size={28}/>
          <h4>{valid ? 'Compare your architecture baseline' : 'Set the architecture baseline'}</h4>
          <p>Use the commit from the original analysis to see which files have changed.</p>
        </div>}
        {known && <details><summary>Repository comparison · {number(latest.total)} changed files</summary><DriftDistribution observation={latest}/>{coverage && <small>{number(coverage.verifiedFiles)} of {number(coverage.savedFiles)} saved files checked</small>}</details>}
        {(!known || editing) ? <form className="as-form" onSubmit={compare}>
          <label htmlFor={inputId}>Original analysis commit</label>
          <div><input id={inputId} placeholder="40-character commit SHA" autoComplete="off" spellCheck={false}
            value={sha} disabled={busy} onChange={event => setSha(event.target.value)}/>
            <button disabled={busy || !valid}>Compare</button></div>
        </form> : <div className="as-baseline">
          <GitCommitHorizontal size={16}/>{latest.baselineSha?.slice(0, 12) || 'Saved file fingerprints'}
          <button onClick={() => setEditing(true)}>Edit baseline</button>
        </div>}
      </section>
      <section className="as-card">
        <header><Clock3 size={17}/><h3><button type="button" className="as-card-target" onClick={()=>openTab('History')}>Recent checks <ArrowUpRight size={14} aria-hidden="true"/></button></h3></header>
        {history.length ? <ol className="as-events">{history.slice(0, 3).map(record =>
          <li key={record.id}><i/><div>
            <b>{record.total == null ? 'Repository head recorded' : `${number(record.total)} outstanding file${record.total === 1 ? '' : 's'}`}</b>
            <small>{date(record.at)} · <code>{record.targetSha.slice(0, 8)}</code></small>
          </div></li>)}</ol> : <div className="as-setup">
          <Clock3 size={25}/><h4>No checks yet</h4><p>Check the repository to record its current revision.</p>
        </div>}
        <ReviewProgressTrend points={chunkProgress?.points || reviewProgress} running={reviewRunning} chunks={!!chunkProgress} total={chunkProgress?.total}/>
      </section>
    </div>
  </>;
}
