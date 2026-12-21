import {useEntireProjectStart} from './HazardAnalysisStart';
import React, {useEffect, useMemo, useState} from 'react';
import CodeArchitectureHazardPanel from './SavedHazardPanelLoader';
import {getCodeArchitectureHazardRunById} from './codeArchitectureHazardStore';
import {matchingScopeHazards, savedHazardMethod, savedHazardStatus, savedScopeLabel} from './savedScopeHazards';

// Related runs are read-only and keep their original ownership. Never publish a
// broader/subset run into the current scope's generation, edit or clear handlers.
export default function ScopeAwareHazardPanel({savedCatalog, hazardScope, projectId, ...props}) {
  const selection = JSON.stringify([projectId, hazardScope.id]);
  const [choice, setChoice] = useState(null);
  const [loaded, setLoaded] = useState({});
  const runs = useMemo(() => matchingScopeHazards(savedCatalog.runs, hazardScope), [savedCatalog.runs, hazardScope]);
  const explicit = choice?.selection === selection ? choice.id : undefined;
  const analysisStart = useEntireProjectStart({...props, hazardScope, projectId});
  const canBrowse = !analysisStart.pending && !props.isRunning && !props.isResetting && (!hazardScope.awaitingSelection || hazardScope.deferredEntire) && hazardScope.mode !== 'legacy';
  const selectedId = canBrowse ? explicit ?? (props.restoration?.status === 'empty' ? runs[0]?.id : '') : '';
  const metadata = runs.find(run => run.id === selectedId);
  const related = metadata && metadata.id !== props.latestRun?.id;
  useEffect(() => {
    if (!related) return undefined;
    const controller = new AbortController();
    setLoaded({selection, id:selectedId, loading:true});
    getCodeArchitectureHazardRunById(selectedId, {paged:true, workingSet:true, signal:controller.signal}).then(run => {
      if (!controller.signal.aborted) setLoaded({selection, id:selectedId, run, error:run ? '' : 'This saved analysis is no longer available.'});
    }).catch(error => {if (!controller.signal.aborted) setLoaded({selection, id:selectedId, error:error.message});});
    return () => controller.abort();
  }, [selection, selectedId, related, metadata?.updatedAt]);
  const current = loaded.selection === selection && loaded.id === selectedId ? loaded : {};
  return <div className="flex h-full min-h-0 flex-col">
    {canBrowse && <div className="flex shrink-0 flex-wrap items-center gap-2 border-b p-2 text-sm">
      <label>Saved analyses <select aria-label="Saved analyses for selected CSCIs" value={metadata?.id || ''} onChange={event=>setChoice({selection,id:event.target.value})}>
        <option value="">Current selection</option>
        {runs.map(run=><option key={run.id} value={run.id}>{savedHazardMethod(run)} · {savedHazardStatus(run)} · {savedScopeLabel(run, hazardScope.groups)}</option>)}
      </select></label>
      {savedCatalog.loading && <span role="status">Checking saved analyses…</span>}
      {savedCatalog.error && <span role="alert">Could not check saved analyses. <button onClick={savedCatalog.retry}>Retry</button></span>}
      {related && <><span>Showing the full saved scope: {savedScopeLabel(metadata, hazardScope.groups)}.</span><button onClick={()=>setChoice({selection,id:''})}>Back to selected scope</button></>}
    </div>}
    <div className="min-h-0 flex-1">
      {related ? current.run ? <CodeArchitectureHazardPanel
        latestRun={current.run} reviewMode sourceFreshnessUnknown method={current.run.hazardMethod}
        operationalContexts={current.run.analysisOperationalContexts || current.run.operationalContexts || []}
        selectedOperationalContextId="all" restoration={{status:'loaded'}}
        toolbarCollapsed={props.toolbarCollapsed} onToolbarCollapsedChange={props.onToolbarCollapsedChange}
      /> : <p role={current.error ? 'alert' : 'status'} className="p-3">{current.error || 'Loading saved analysis…'}</p>
      : <CodeArchitectureHazardPanel {...props} analysisStart={analysisStart} hazardScope={hazardScope}/>}
    </div>
  </div>;
}
