import React, { useId, useState } from 'react';
import { Activity, ArrowUpRight, Clock3, Files, GitCommitHorizontal, GitCompareArrows, Layers } from 'lucide-react';

const number = value => value == null ? '—' : value.toLocaleString();
const date = value => new Date(value).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

function Metric({ icon: Icon, label, value, note }) {
  return <div className="as-metric">
    <div><Icon size={16} aria-hidden="true"/>{label}</div>
    <strong>{value}</strong>
    <small>{note}</small>
  </div>;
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

function DriftTrend({ history, latest, generation }) {
  if (!latest?.baselineSha) return null;
  const points = history.filter(check => check.baselineSha === latest.baselineSha &&
    (check.generation || 0) === generation && check.total != null).slice(0, 30).reverse();
  if (points.length < 2) return null;
  const first = points[0], last = points.at(-1);
  const maximum = Math.max(1, ...points.map(check => check.total));
  const coords = points.map(check => {
    const x = 2 + 196 * (check.at - first.at) / Math.max(1, last.at - first.at);
    return [x, 33 - 30 * check.total / maximum].join(',');
  }).join(' ');
  return <div className="as-trend"><small>Outstanding files over time</small>
    <svg viewBox="0 0 200 36" preserveAspectRatio="none" role="img" aria-label={`Outstanding files from ${first.total} to ${last.total}`}>
      <polyline fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" points={coords}/>
    </svg></div>;
}

export default function DriftOverview({ latest, history, checkpoint, generation, sha, setSha, busy, check, openTab }) {
  const inputId = useId();
  const [editing, setEditing] = useState(false);
  const known = latest?.total != null;
  const valid = /^[a-f0-9]{40}$/i.test(sha.trim());
  const coverage = latest?.coverage;
  function compare(event) {
    event.preventDefault();
    if (busy || !valid) return;
    check();
  }
  return <>
    <div className="as-metrics">
      <Metric icon={Layers} label="Source version" value={`v${generation}`}
        note={checkpoint ? `${number(checkpoint.rowCount)} checkpoint relationships` : 'Original architecture'}/>
      <Metric icon={Files} label="Outstanding files" value={number(latest?.total)}
        note={coverage ? `${number(coverage.verifiedFiles)} of ${number(coverage.savedFiles)} saved files checked` : known ? 'Since the baseline' : 'Awaiting comparison'}/>
      <Metric icon={Activity} label="New changes" value={number(latest?.newCount)} note="Since the previous check"/>
    </div>
    <div className="as-grid">
      <section className="as-card">
        <header><GitCompareArrows size={17}/><h3>Repository drift</h3>
          {known && <button className="as-link" onClick={() => openTab('Changes')}>View changes <ArrowUpRight size={14}/></button>}
        </header>
        {known ? <DriftDistribution observation={latest}/> : <div className="as-setup">
          <GitCommitHorizontal size={28}/>
          <h4>{valid ? 'Compare your architecture baseline' : 'Set the architecture baseline'}</h4>
          <p>Use the commit from the original analysis to see which files have changed.</p>
        </div>}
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
        <header><Clock3 size={17}/><h3>Recent checks</h3>
          <button className="as-link" onClick={() => openTab('History')}>View history <ArrowUpRight size={14}/></button></header>
        {history.length ? <ol className="as-events">{history.slice(0, 3).map(record =>
          <li key={record.id}><i/><div>
            <b>{record.total == null ? 'Repository head recorded' : `${number(record.total)} outstanding file${record.total === 1 ? '' : 's'}`}</b>
            <small>{date(record.at)} · <code>{record.targetSha.slice(0, 8)}</code></small>
          </div></li>)}</ol> : <div className="as-setup">
          <Clock3 size={25}/><h4>No checks yet</h4><p>Check the repository to record its current revision.</p>
        </div>}
        <DriftTrend history={history} latest={latest} generation={generation}/>
      </section>
    </div>
  </>;
}
