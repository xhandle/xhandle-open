import {useEntireProjectStart} from './HazardAnalysisStart';
import React, {useEffect, useMemo, useState} from 'react';
import CodeArchitectureHazardPanel from './SavedHazardPanelLoader';
import {getCodeArchitectureHazardRunById} from './codeArchitectureHazardStore';
import {SCENARIO_STPA} from './codeArchitectureHazardTypes';
import {matchingScopeHazards, savedHazardMethod, savedHazardStatus, savedScopeLabel} from './savedScopeHazards';

// Related runs are read-only and keep their original ownership. Never publish a
// broader/subset run into the current scope's generation, edit or clear handlers.
export default function ScopeAwareHazardPanel({savedCatalog, hazardScope, projectId, sourceRepoId, focusRunId, ...props}) {
  const selection = JSON.stringify([projectId, hazardScope.id, sourceRepoId]);
  const [choice, setChoice] = useState(null);
  const [loaded, setLoaded] = useState({});
  // End-to-end STPA saves against the analyzed source, outside project/CSCI scopes.
  const sourceRun = sourceRepoId && savedCatalog.runs.find(run =>
    run.projectId === projectId && run.repoId === sourceRepoId && !run.analysisScope &&
    run.hazardMethod === SCENARIO_STPA && (!run.runState || run.runState === 'complete'));
  const focusRequest = focusRunId ? props.forceSummaryOpenKey : undefined;
  const linkedRun = focusRunId && savedCatalog.runs.find(run => run.projectId === projectId && run.id === focusRunId);
  const runs = useMemo(() => {
    const matching = matchingScopeHazards(savedCatalog.runs, hazardScope);
    for (const run of [sourceRun, linkedRun]) if (run && !matching.some(item => item.id === run.id)) matching.push(run);
    return matching;
  }, [savedCatalog.runs, hazardScope, sourceRun, linkedRun]);
  const explicit = choice?.selection === selection && choice.focusRequest === focusRequest ? choice.id : undefined;
  const choose = id => setChoice({selection, focusRequest, id});
  const analysisStart = useEntireProjectStart({...props, hazardScope, projectId});
  const canBrowse = !analysisStart.pending && !props.isRunning && !props.isResetting &&
    (focusRunId || ((!hazardScope.awaitingSelection || hazardScope.deferredEntire || sourceRun) && hazardScope.mode !== 'legacy'));
  const selectedId = canBrowse ? explicit ?? focusRunId ?? (props.restoration?.status === 'empty' ? runs[0]?.id : '') : '';
  const metadata = runs.find(run => run.id === selectedId);
  const related = Boolean(metadata && metadata.id !== props.latestRun?.id);
  const missingLinkedRun = focusRunId && selectedId === focusRunId && !metadata && props.latestRun?.id !== focusRunId;
  const focusProps = runId => !focusRunId || focusRunId === runId ? {
    forceSummaryOpenKey: props.forceSummaryOpenKey,
    highlightedRowIndex: props.highlightedRowIndex,
    onRowFocusResolved: props.onRowFocusResolved,
  } : {forceSummaryOpenKey: undefined, highlightedRowIndex: undefined, onRowFocusResolved: undefined};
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
  const savedLabel = run => run.id === sourceRun?.id ? 'Current source' : savedScopeLabel(run, hazardScope.groups);
  return <div className="flex h-full min-h-0 flex-col">
    {canBrowse && <div className="flex shrink-0 flex-wrap items-center gap-2 border-b p-2 text-sm">
      <label>Saved analyses <select aria-label="Saved analyses for selected CSCIs" value={metadata?.id || ''} onChange={event=>choose(event.target.value)}>
        <option value="">Current selection</option>
        {runs.map(run=><option key={run.id} value={run.id}>{savedHazardMethod(run)} · {savedHazardStatus(run)} · {savedLabel(run)}</option>)}
      </select></label>
      {savedCatalog.loading && <span role="status">Checking saved analyses…</span>}
      {savedCatalog.error && <span role="alert">Could not check saved analyses. <button onClick={savedCatalog.retry}>Retry</button></span>}
      {related && <><span>Showing the full saved scope: {savedLabel(metadata)}.</span><button onClick={()=>choose('')}>Back to selected scope</button></>}
      {missingLinkedRun && <button onClick={()=>choose('')}>Back to selected scope</button>}
    </div>}
    <div className="min-h-0 flex-1">
      {missingLinkedRun ? <p role={savedCatalog.loading ? 'status' : 'alert'} className="p-3">{savedCatalog.loading ? 'Finding the linked saved analysis…' : 'The linked saved analysis is unavailable.'}</p>
      : related ? current.run ? <CodeArchitectureHazardPanel
        latestRun={current.run} reviewMode sourceFreshnessUnknown method={current.run.hazardMethod}
        operationalContexts={current.run.analysisOperationalContexts || current.run.operationalContexts || []}
        selectedOperationalContextId="all" restoration={{status:'loaded'}}
        toolbarCollapsed={props.toolbarCollapsed} onToolbarCollapsedChange={props.onToolbarCollapsedChange}
        {...(focusRunId ? focusProps(current.run.id) : {})}
      /> : <p role={current.error ? 'alert' : 'status'} className="p-3">{current.error || 'Loading saved analysis…'}</p>
      : <CodeArchitectureHazardPanel {...props} {...focusProps(props.latestRun?.id)} analysisStart={analysisStart} hazardScope={hazardScope}/>}
    </div>
  </div>;
}
