import React, {useEffect, useMemo, useState} from 'react';
import {ArrowUpRight, ChevronLeft, ChevronRight, Code2, RefreshCw} from 'lucide-react';
import {readGitHubSnapshotFile} from '../code-architecture-context/codeSourceAcquisition';
import {codeDiffContext, loadCodeDiffSources} from './codeDiff';
import createCodeDiffWorker from './createCodeDiffWorker';

const PAGE_SIZE = 200;
const githubFile = (repo, revision, path) => 'https://github.com/' +
  [repo.owner,repo.repo,'blob',revision,...path.split('/')].map(encodeURIComponent).join('/');

function CodeText({line}) {
  if (!line) return null;
  return <><code>{line.text || ' '}</code>{line.noNewline && <small>No newline at end of file</small>}</>;
}

export default function CodeDiffViewer({repo,observation,change}) {
  const [state,setState] = useState(null), [attempt,setAttempt] = useState(0);
  const [view,setView] = useState('split'), [fullFile,setFullFile] = useState(false), [page,setPage] = useState(0);
  const identity = JSON.stringify([repo.owner,repo.repo,observation.baselineSha,observation.targetSha,change.kind,change.path,change.previousPath,attempt]);
  useEffect(() => {
    let active = true, worker, timer;
    const abort = new AbortController();
    setState({identity,status:'loading'});
    setPage(0);
    loadCodeDiffSources({repo,observation,change,signal:abort.signal,readFile:readGitHubSnapshotFile}).then(input => {
      if (!active) return;
      worker = createCodeDiffWorker();
      const finish = value => {
        clearTimeout(timer);
        worker.terminate();
        if (active) setState({identity,...value});
      };
      worker.onmessage = ({data}) => finish(data.error ? {status:'error',error:data.error} : {status:'ready',result:data.result});
      worker.onerror = event => finish({status:'error',error:event.message || 'Unable to compare these revisions.'});
      timer = setTimeout(() => finish({status:'error',error:'The code comparison took too long. Open the pinned revisions on GitHub to review this file.'}),15000);
      worker.postMessage(input);
    }).catch(error => {
      worker?.terminate(); clearTimeout(timer);
      if (active) setState({identity,status:'error',error:error.message});
    });
    return () => {active = false; abort.abort(); worker?.terminate(); clearTimeout(timer);};
  }, [identity]); // eslint-disable-line react-hooks/exhaustive-deps
  const result = state?.identity === identity && state.status === 'ready' ? state.result : null;
  const rows = useMemo(() => result ? codeDiffContext(view === 'split' ? result.split : result.unified,fullFile) : [],[result,view,fullFile]);
  const pages = Math.max(1,Math.ceil(rows.length / PAGE_SIZE)), current = Math.min(page,pages - 1);
  const visible = rows.slice(current * PAGE_SIZE,(current + 1) * PAGE_SIZE);
  const previousPath = change.previousPath || change.path;
  return <section className="as-code-diff" aria-label="Code diff">
    <header><div><Code2 size={17}/><h3>Code changes</h3></div>
      {result && <span className="as-diff-count"><b>+{result.added}</b><em>−{result.removed}</em> lines</span>}
      <div role="group" aria-label="Code diff layout">
        <button aria-pressed={view === 'split'} onClick={() => {setView('split');setPage(0);}}>Side by side</button>
        <button aria-pressed={view === 'unified'} onClick={() => {setView('unified');setPage(0);}}>Unified</button>
      </div>
    </header>
    <div className="as-diff-revisions">
      <div><span>Original · {change.kind === 'added' ? 'File added' : observation.baselineSha?.slice(0,12)}</span>
        {change.kind !== 'added' && <a href={githubFile(repo,observation.baselineSha,previousPath)} target="_blank" rel="noreferrer">{previousPath}<ArrowUpRight size={13}/></a>}</div>
      <div><span>Checked revision · {change.kind === 'deleted' ? 'File deleted' : observation.targetSha.slice(0,12)}</span>
        {change.kind !== 'deleted' && <a href={githubFile(repo,observation.targetSha,change.path)} target="_blank" rel="noreferrer">{change.path}<ArrowUpRight size={13}/></a>}</div>
    </div>
    {(!state || state.identity !== identity || state.status === 'loading') && <p role="status" className="as-diff-message">Loading code from the pinned revisions…</p>}
    {state?.identity === identity && state.status === 'error' && <div className="as-diff-message"><p role="alert">{state.error}</p>
      <button onClick={() => setAttempt(attempt + 1)}><RefreshCw size={14}/>Retry code diff</button></div>}
    {result && <>
      <div className="as-diff-toolbar"><label><input type="checkbox" checked={fullFile} onChange={event => {setFullFile(event.target.checked);setPage(0);}}/>Show unchanged code</label>
        <span>{result.identical ? 'No text changes between these revisions.' : result.lineEndingsChanged ? 'Line endings differ between these revisions.' : 'Added and removed lines are marked + and −.'}</span></div>
      <div className="as-diff-scroll" tabIndex={0} role="region" aria-label="Code comparison lines">
        <table className={'as-diff-table as-diff-' + view}>
          <caption className="sr-only">Code at the original analysis commit compared with the checked commit</caption>
          <thead className="sr-only">{view === 'split' ? <tr><th>Original line</th><th>Original code</th><th>Checked line</th><th>Checked code</th></tr> :
            <tr><th>Original line</th><th>Checked line</th><th>Change</th><th>Code</th></tr>}</thead>
          <tbody>{visible.map((row,index) => row.kind === 'gap' ? <tr key={index} className="as-diff-gap"><td colSpan={4}>{row.count.toLocaleString()} unchanged lines</td></tr> :
            view === 'split' ? <tr key={index}>
              <td className={'as-diff-number ' + (row.kind === 'changed' ? 'as-diff-removed' : '')}>{row.before?.line}</td>
              <td className={row.kind === 'changed' ? row.before ? 'as-diff-removed' : 'as-diff-empty' : ''}><span className="as-diff-sign">{row.kind === 'changed' && row.before ? '−' : ' '}</span><CodeText line={row.before}/></td>
              <td className={'as-diff-number ' + (row.kind === 'changed' ? 'as-diff-added' : '')}>{row.after?.line}</td>
              <td className={row.kind === 'changed' ? row.after ? 'as-diff-added' : 'as-diff-empty' : ''}><span className="as-diff-sign">{row.kind === 'changed' && row.after ? '+' : ' '}</span><CodeText line={row.after}/></td>
            </tr> : <tr key={index} className={'as-diff-' + row.kind}>
              <td className="as-diff-number">{row.oldLine}</td><td className="as-diff-number">{row.newLine}</td>
              <td className="as-diff-marker">{row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : ' '}</td><td><CodeText line={row}/></td>
            </tr>)}</tbody>
        </table>
      </div>
      {pages > 1 && <nav className="as-diff-pages" aria-label="Code diff pages">
        <button disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft size={14}/>Previous lines</button>
        <span>{current * PAGE_SIZE + 1}–{Math.min(rows.length,(current + 1) * PAGE_SIZE)} of {rows.length.toLocaleString()} rows</span>
        <button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Next lines<ChevronRight size={14}/></button>
      </nav>}
    </>}
  </section>;
}
