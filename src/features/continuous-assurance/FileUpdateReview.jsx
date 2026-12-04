import React, {useEffect,useState} from 'react';
import CodeDiffViewer from './CodeDiffViewer';
import {loadProposal,proposalKey,stageSourceChange,supportsScopedFile} from './incrementalSource';
import {mergeReviewedSource} from './sourceVersions';

export default function FileUpdateReview({scope,repo,observation,change,onMerged}) {
  const key = proposalKey(scope,observation,change);
  const [proposal,setProposal]=useState(null), [page,setPage]=useState(0), [rows,setRows]=useState([]);
  const [error,setError]=useState(''), [busy,setBusy]=useState(false);
  const [provider,setProvider]=useState(false),[progress,setProgress]=useState('');
  const manual=!supportsScopedFile(change.path);
  const [reason,setReason]=useState(''),[reviewReason,confirmReason]=useState('');
  const needsProvider=!manual && !change.path.endsWith('.py') && change.kind!=='deleted';
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let active=true;
    const controller=new AbortController();
    setBusy(true); setError(''); setRows([]);
    (async()=>{
      const saved=await loadProposal(key);
      if (!saved && ((needsProvider && !provider) || (manual && !reviewReason))) return;
      const next=saved && !attempt ? saved : await stageSourceChange({scope,repo,observation,change,provider,reviewReason,signal:controller.signal,onProgress:info=>active&&setProgress(info.message || 'Analyzing file…')});
      if(active){setProposal(next);setPage(0);}
    })().catch(e=>active&&setError(e.message)).finally(()=>active&&setBusy(false));
    return ()=>{active=false;controller.abort();};
  },[attempt,key,scope,repo,observation,change,provider,needsProvider,manual,reviewReason]);
  useEffect(()=>{
    let active=true;
    setRows([]);
    if(proposal?.pages)loadProposal(proposal.pagesKey+page).then(result=>{
      if(!result)throw Error('The review page is missing. Rebuild the proposal.');
      if(active)setRows(result);
    }).catch(e=>active&&setError(e.message));
    return ()=>{active=false;};
  },[proposal,page]);
  async function merge(){
    setBusy(true);
    try {await mergeReviewedSource(scope,key,proposal.id); await onMerged();}
    catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <><CodeDiffViewer repo={repo} observation={observation} change={change}/><section className="space-y-2 rounded border p-3"><h3 className="font-semibold">Proposed relationships</h3>
    <p>Target revision · {observation.targetSha.slice(0,12)}</p>
    {manual && !proposal && !busy && <div><label>Architecture impact assessment <input className="rounded border p-1" value={reason} onChange={e=>setReason(e.target.value)}/></label> <button disabled={!reason.trim()} onClick={()=>confirmReason(reason.trim())}>Stage no-change assessment</button></div>}
    {proposal?.reviewReason&&<p>{proposal.reviewReason}</p>}
    {!busy && !proposal && needsProvider && !provider && <button onClick={()=>setProvider(true)}>Analyze file with configured AI provider</button>}
    {busy && <p role="status">{progress||'Preparing architecture update…'}</p>}
    {error && <p role="alert">{error}</p>}
    {proposal && <><p>{proposal.counts.added} added · {proposal.counts.modified} modified · {proposal.counts.retired} retired</p>
      {proposal.impactAssessment&&<p>File impact assessment · {proposal.impactAssessment.reason}</p>}
      {proposal.impact?.impacted>0 && <p>{proposal.impact.impacted} impacted relationships reference this file.</p>}
      {proposal.symbolChanges&&<p>Functions · {proposal.symbolChanges.added} added · {proposal.symbolChanges.modified} modified · {proposal.symbolChanges.removed} removed</p>}
      {proposal.unmanaged>0 && <p>{proposal.unmanaged} relationships require separate review because they lack matching syntax evidence.</p>}
      <table className="w-full text-left text-sm"><thead><tr><th>Change</th><th>From</th><th>To</th><th>Source lines</th></tr></thead>
        <tbody>{rows.map(row=><tr key={row.traceId}><td>{row.kind}</td><td>{row.from}</td><td>{row.to}</td><td>{row.evidence.join(', ')}</td></tr>)}</tbody></table>
      {proposal.pages>1 && <div><button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button> {page+1} / {proposal.pages} <button disabled={page+1>=proposal.pages} onClick={()=>setPage(page+1)}>Next</button></div>}
      <button className="as-primary rounded bg-blue-600 px-3 py-1 text-white disabled:opacity-50" disabled={busy||!!error||(proposal.pages>0 && !rows.length)||(!proposal.pages && proposal.unmanaged>0)} onClick={merge}>{proposal.pages?'Approve and merge file update':'Confirm file review'}</button></>}
    {error && <button disabled={busy} onClick={()=>{setProposal(null);setAttempt(n=>n+1);}}>Rebuild proposal</button>}
  </section></>;
}
