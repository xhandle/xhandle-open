import {loadProposal} from './incrementalSource';
import RelationshipComparison from './RelationshipComparison.js';
import React, {useEffect, useState} from 'react';
import {listSourceVersions, previewSourceVersion, restoreSourceVersion} from './sourceVersions';

export default function SourceVersionHistory({scope, onRestored}) {
  const [versions, setVersions] = useState([]);
  const [comparison, setComparison] = useState(null);
  const [reference, setReference] = useState(null);
  const [pages, setPages] = useState([Infinity]);
  const [operationPage,setOperationPage]=useState(0),[operations,setOperations]=useState([]);
  const version=comparison?.target?.summary;
  useEffect(()=>{
    let active=true;
    setOperations([]);
    if(version?.pagesKey && version.pages>0)loadProposal(version.pagesKey+operationPage)
      .then(items=>{if(!items)throw Error('Version change details are missing.');if(active)setOperations(items);})
      .catch(e=>active&&setError(e.message));
    return ()=>{active=false;};
  },[version,operationPage]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const before = pages[pages.length - 1];

  useEffect(() => {
    let active = true;
    listSourceVersions(scope, before).then(items => {
      if (active) setVersions(items);
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [scope, before, pages]);

  async function compare(id) {
    setBusy(true);
    setComparison(null);
    setError('');
    try {
      setOperationPage(0);
      setComparison(await previewSourceVersion(scope, id, reference?.id));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function restore() {
    setBusy(true);
    setError('');
    try {
      await restoreSourceVersion(scope, comparison);
      setPages([Infinity]);
      await onRestored(comparison.target.metadata?.assuranceBaselineSha || comparison.target.metadata?.commitSha || comparison.target.summary?.commitSha || '');
    } catch (e) { setError(e.message); }
    finally { setComparison(null); setBusy(false); }
  }

  const changes = ['rows','run','metadata'].filter(name => comparison?.[name+'Changed']);
  return <section aria-label="Source version history" className="space-y-3">
    {reference && <p>Comparing against version {reference.id}. <button onClick={() => {setReference(null); setComparison(null);}}>Use current source</button></p>}
    {versions.map(v => <button key={v.id} disabled={busy} className="block rounded border px-3 py-2" onClick={() => compare(v.id)}>
      {v.kind} · v{v.id}{v.kind==='Merged' && ' · '+v.file}{v.automatic && ' · Automatic'} · {new Date(v.createdAt).toLocaleString()} · Compare
    </button>)}
    {pages.length > 1 && <button onClick={() => setPages(pages.slice(0,-1))}>Newer versions</button>}
    {versions.at(-1)?.id > 0 && <button onClick={() => setPages([...pages, versions.at(-1).id])}>Older versions</button>}
    {error && <p role="alert">{error}</p>}
    {comparison && <div className="rounded border p-3 space-y-2"><h3>Compare source architecture</h3>
      <p>{reference ? 'Version '+reference.id : 'Current source'} ({comparison.currentCount} relationships) → version {comparison.id} ({comparison.targetCount} relationships).</p>
      <p>Changed records: {changes.join(', ') || 'None'}</p>
      {comparison.rowsChanged && <RelationshipComparison comparison={comparison}/>}
      {version?.automatic && typeof version.automatic === 'object' && <div><h4>Automatic architecture update</h4>
        <p>{version.automatic.files} files assessed · {version.automatic.counts.new} new · {version.automatic.counts.modified} modified · {version.automatic.counts.impacted} impacted · {version.automatic.counts.removed} removed relationships.</p>
        <p>{version.automatic.counts.unchangedFiles} files left the architecture unchanged.</p>
      </div>}
      {version?.pagesKey && <div><p>{version.file} · {version.targetSha.slice(0,12)}</p>
        {operations.map(item=><p key={item.traceId}>{item.kind} · {item.from} → {item.to} · {item.traceId}</p>)}
        {version.pages>1&&<><button disabled={!operationPage} onClick={()=>setOperationPage(operationPage-1)}>Previous changes</button> <button disabled={operationPage+1>=version.pages} onClick={()=>setOperationPage(operationPage+1)}>More changes</button></>}
      </div>}
      <button disabled={busy} onClick={() => {setReference({id:comparison.id}); setComparison(null);}}>Compare another version against this one</button>
      {!reference && <p>Restoring saves the current source as a new history entry. Review downstream engineering artifacts after restoring. Automatic merging pauses when you restore a version.</p>}
      <button disabled={busy} onClick={() => setComparison(null)}>Cancel</button>
      {!reference && <button className="ml-3 rounded border px-2" disabled={busy || !changes.length} onClick={restore}>Confirm source restoration</button>}
    </div>}
  </section>;
}
