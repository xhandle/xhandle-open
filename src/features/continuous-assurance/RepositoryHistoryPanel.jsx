import React,{useEffect,useState} from 'react';
import {History,ChevronLeft,ChevronRight} from 'lucide-react';
import {CHANGE_HISTORY_UPDATED,historyKey,readChangeHistory,readCommitChanges} from './repositoryChangeHistory';
import {manualReviewQueue} from './manualReviewQueue';
import {originalSourceCheckpoint,protectSourceCheckpoint} from './sourceCheckpoints';
import {confirmEmptyCommit} from './sourceVersions';
import {fileReviewStatuses} from './incrementalSource';
import CodeDiffViewer from './CodeDiffViewer';
import FileUpdateReview from './FileUpdateReview';

export default function RepositoryHistoryPanel({scope,repo,onMerged}) {
  const [offset,setOffset]=useState(0),[result,setResult]=useState(null),[error,setError]=useState('');
  const [audit,setAudit]=useState(null),[before,setBefore]=useState(Infinity),[revision,setRevision]=useState(0);
  const [selection,setSelection]=useState(null),[page,setPage]=useState(0),[files,setFiles]=useState([]),[file,setFile]=useState(null);
  const [statuses,setStatuses]=useState(new Map()),[busy,setBusy]=useState(false);
  const key=historyKey(scope,repo);
  useEffect(()=>{
    let active=true,running=false,again=false;
    const refresh=async()=>{
      if(running){again=true;return;}running=true;
      try{
        const [queue,history]=await Promise.all([manualReviewQueue(scope,repo,{offset}),readChangeHistory(scope,repo,before)]);
        if(active){setResult(queue);setAudit(history);setError('');}
      }catch(e){if(active)setError(e.message);}
      finally{running=false;if(active&&again){again=false;refresh();}}
    };
    const update=e=>{if(e.detail?.key===key)refresh();};
    refresh();window.addEventListener(CHANGE_HISTORY_UPDATED,update);
    return()=>{active=false;window.removeEventListener(CHANGE_HISTORY_UPDATED,update);};
  },[scope,key,offset,before,revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const selected=selection || result?.commits[0];
  const parent=selected?.comparisons.find(item=>item.parentSha===selected.parents[0]);
  const observation=selected&&result?{source:key,generation:result.generation,baselineSha:selected.parents[0],targetSha:selected.sha,total:parent?.total || 0}:null;
  const eligible=selected?.sha===result?.next?.sha && !result?.root?.capturePending && !result?.root?.lastError;
  const identity=JSON.stringify([selected?.sha,result?.generation,page]);
  useEffect(()=>{
    let active=true;setFiles([]);setStatuses(new Map());setFile(null);
    if(selected)readCommitChanges(scope,repo,selected.sha,selected.parents[0],page).then(async rows=>{
      const states=await fileReviewStatuses(scope,observation,rows);
      if(active){setFiles(rows);setStatuses(states);}
    }).catch(e=>{if(active)setError(e.message);});
    return()=>{active=false;};
  },[scope,key,identity]); // eslint-disable-line react-hooks/exhaustive-deps
  async function protect(){if(!await originalSourceCheckpoint(scope))await protectSourceCheckpoint(scope,{baselineSha:result.baselineSha});}
  async function merged(){setFile(null);setSelection(null);setPage(0);setOffset(0);setRevision(n=>n+1);await onMerged?.();}
  async function review(change){
    if(!eligible){setFile({change,manual:false});return;}
    setBusy(true);setError('');
    try{await protect();setFile({change,manual:true});}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function empty(){setBusy(true);setError('');try{await protect();await confirmEmptyCommit(scope,repo,observation);await merged();}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <section className="as-repository-history" aria-label="Repository change journal">
    <header><History size={17}/><h3>Change review</h3><span>{result?.total || 0} pending commits</span><small>Oldest first</small></header>
    {(error || result?.error)&&<p role="alert">{error || result.error}</p>}
    {result?.root?.capturePending&&<p role="status">Capturing history · Manual merging resumes when capture completes.</p>}
    {result?.root?.lastError&&<p role="alert">{result.root.lastError}</p>}
    {!result?.root&&<p>Check for changes to prepare the ordered review queue.</p>}
    {result?.root&&result.total===0&&!result.error&&<p className="as-journal-empty">No pending commits. The architecture is caught up to the captured revision.</p>}
    {(!!result?.total || selection)&&<div className="as-journal-workspace">
      <div className="as-journal-queue"><ol>{result.commits.map((commit,index)=><li key={commit.sha}>
        <button aria-pressed={selected?.sha===commit.sha} onClick={()=>{setSelection(commit);setPage(0);}}>
          <span className="as-journal-number">{offset+index+1}</span><span><strong>{commit.message.split('\n')[0] || 'Repository commit'}</strong>
          <small>{commit.sha.slice(0,8)} · {commit.sha===result.next.sha?'Ready to review':'Waiting for earlier commits'}</small></span>
        </button></li>)}</ol>
        {result.total>10&&<nav aria-label="Commit pages"><button disabled={!offset} onClick={()=>{setSelection(null);setOffset(Math.max(0,offset-10));}}>Previous</button><span>{offset+1}–{Math.min(offset+10,result.total)}</span><button disabled={offset+10>=result.total} onClick={()=>{setSelection(null);setOffset(offset+10);}}>Next</button></nav>}
      </div>
      {selected&&<section className="as-journal-review" aria-label="Commit file changes">
        <header><strong>{selected.sha.slice(0,8)}</strong><small>{parent?.total || 0} changed file{parent?.total===1?'':'s'}</small><span>{eligible?'Next to merge':'Preview only'}</span></header>
        {!eligible&&<p className="as-journal-hint">Complete the oldest pending commit before merging this update.</p>}
        <table><thead><tr><th>Change</th><th>File</th><th>Review</th></tr></thead><tbody>{files.map(change=><tr key={change.path}><td>{change.kind}</td><td>{change.previousPath&&change.previousPath+' → '}{change.path}</td><td><button disabled={busy || statuses.get(change.path)==='Merged'} onClick={()=>review(change)}>{statuses.get(change.path)==='Merged'?'Merged':eligible?'Review & merge':'View code diff'}</button></td></tr>)}</tbody></table>
        {parent?.pages>1&&<nav><button disabled={!page} onClick={()=>setPage(page-1)}><ChevronLeft size={14}/>Previous files</button><span>{page+1} / {parent.pages}</span><button disabled={page+1>=parent.pages} onClick={()=>setPage(page+1)}>Next files<ChevronRight size={14}/></button></nav>}
        {parent?.total===0&&<button disabled={!eligible || busy} onClick={empty}>Confirm commit has no file changes</button>}
      </section>}
    </div>}
    {file&&<section className="as-journal-file"><header><strong>{file.change.path}</strong><button onClick={()=>setFile(null)}>Close review</button></header>
      {file.manual?<FileUpdateReview key={identity+file.change.path} scope={scope} repo={repo} observation={observation} change={file.change} onMerged={merged}/>:
        <CodeDiffViewer repo={repo} observation={observation} change={file.change}/>}
    </section>}
    <details className="as-journal-audit"><summary>Activity & captured history{audit?.root?' · '+audit.root.entries+' events':''}</summary>
      {audit?.root&&<small>{audit.root.anchorSha.slice(0,8)} → {audit.root.cursor.slice(0,8)} · {audit.root.gaps || 0} recorded capture gaps</small>}
      <ol>{audit?.entries.map(entry=><li key={entry.index}><span>{entry.type==='commit'?<button onClick={()=>{setSelection(entry);setPage(0);}}>{entry.message.split('\n')[0] || entry.sha.slice(0,8)}</button>:entry.type.replaceAll('-',' ')}</span>
        <small>{entry.sha?.slice(0,8)} {new Date(entry.type==='analysis-started'?entry.startedAt:entry.finishedAt || entry.recordedAt).toLocaleString()}</small></li>)}</ol>
      {audit?.entries.length>0&&<nav><button disabled={!Number.isFinite(before)} onClick={()=>setBefore(Infinity)}>Latest events</button><button disabled={audit.entries.at(-1).index===0} onClick={()=>setBefore(audit.entries.at(-1).index)}>Older events</button></nav>}
    </details>
  </section>;
}
