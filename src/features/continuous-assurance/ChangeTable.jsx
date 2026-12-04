import {fileReviewStatuses} from './incrementalSource';
import React, {useEffect, useRef,useState} from 'react';
import {QUICK_SEARCH_COLLECT, filterSearchEntries, isSearchVisible} from '../../components/quickSearchUtils';

export default function ChangeTable({observation, openDatabase, rows, page, setPage, onReview,scope,busy=false}) {
  const table = useRef(null);
  const [status,setStatus]=useState(new Map()),[error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    setStatus(new Map());setError('');
    if(rows.length && observation)fileReviewStatuses(scope,observation,rows,controller.signal)
      .then(states=>{if(!controller.signal.aborted)setStatus(states);})
      .catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[scope,observation,rows]);
  const count = observation?.total;
  useEffect(() => {
    if (!count) return;
    let active = true;
    function collect(event) {
      if (!isSearchVisible(table.current)) return;
      event.detail.providers?.push(async (query, signal) => {
        if (!query.trim()) return [];
        const matches = [];
        const db = await openDatabase();
        try {
          for (let index = 0; index < Math.ceil(count / 50); index++) {
            if (!active || signal?.aborted) return [];
            const changes = await db.get('changes', [observation.id, index]);
            for (const change of changes || []) {
              const entry = {
                id: 'assurance:'+observation.id+':'+change.path,
                kind: 'Changed file', label: change.path,
                text: [change.kind, change.previousPath].filter(Boolean).join(' '),
                activate: () => {
                  if (!active) return;
                  setPage(index);
                  table.current?.focus();
                }
              };
              if (filterSearchEntries([entry], query).length) matches.push(entry);
              if (matches.length === 100) return matches;
            }
          }
          return active && !signal?.aborted ? matches : [];
        } finally { db.close(); }
      });
    }
    window.addEventListener(QUICK_SEARCH_COLLECT, collect);
    return () => {active = false; window.removeEventListener(QUICK_SEARCH_COLLECT, collect);};
  }, [count, observation, openDatabase, setPage]);

  if (count == null) return <p>Check a known baseline to inspect file changes.</p>;
  return <section ref={table} tabIndex={-1} aria-label="Repository changes" className="space-y-3">
    <div className="flex items-center gap-3">
      <p>{count.toLocaleString()} outstanding file changes</p>
      <button disabled={!page} onClick={() => setPage(page-1)}>Previous</button>
      <button disabled={(page+1)*50 >= count} onClick={() => setPage(page+1)}>Next</button>
      {count > 0 && <span>{page*50+1}–{Math.min(count,(page+1)*50)}</span>}
    </div>
    {error && <p role="alert">{error}</p>}
    <table className="w-full text-left text-sm"><thead><tr><th>Change</th><th>File</th><th>Previous path</th><th>Analysis</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.path} className="border-t"><td className="py-2">{row.kind}</td><td>{row.path}</td><td>{row.previousPath}</td><td>{observation.baselineSha && observation.origin!=='runner' ? <button disabled={busy || status.get(row.path)==='Merged'} onClick={()=>onReview(row)}>{status.get(row.path) || 'Review file update'}</button> : <span>Check an original commit baseline to review this file.</span>}</td></tr>)}</tbody>
    </table>
  </section>;
}
