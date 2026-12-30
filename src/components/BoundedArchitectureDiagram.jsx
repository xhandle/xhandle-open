import React, {forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {ARCHITECTURE_PAGE_ROWS, architectureRowScopes, architectureScenePage, architectureTargetIndex} from './architectureSceneScope';
import useArchitectureScopeIndices from './useArchitectureScopeIndices';
import prepareDiagramHazards from './prepareDiagramHazards';
import {ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Layers, Network, Search} from 'lucide-react';
import {openQuickSearch} from './quickSearchUtils';
import useArchitectureScopeQuickSearch from './useArchitectureScopeQuickSearch';
import {retryDiagramFocus} from './codeArchitectureNavigation';
import './boundedArchitectureDiagram.css';
import {scanCsciOverview,csciDefinition,CSCI_OVERVIEW_PAGE_SIZE} from './csciOverview';
const CsciOverviewDiagram=React.lazy(()=>import('./CsciOverviewDiagram'));

// The standard entry point for all code-based architectures. The canvas itself does not exist until a scope
// is selected; a saved detailed abstraction cannot bypass the construction bound.
const EMPTY_ROWS = [];
export default forwardRef(function BoundedArchitectureDiagram({Canvas, rows = EMPTY_ROWS, scopeSelection, onScopeSelectionChange, scopeIndices, onReturnAbstraction, ...props}, ref) {
  const [overview, setOverview] = useState(null);
  const groups=overview?.rows===rows?overview.groups:null;
  const [localSelection, setLocalSelection] = useState({scope: null, page: 0});
  const selection = scopeSelection || localSelection;
  const setSelection = onScopeSelectionChange || setLocalSelection;
  // The functional and code canvases remount independently. Keep the overview
  // location with the shared CSCI selection across those transitions.
  const {overviewView = 'cards', scopePage = 0} = selection;
  const setScopePage = page => setSelection(current => ({...current, scopePage: page}));
  const setOverviewView = view => setSelection(current => ({...current, overviewView: view, scopePage: 0}));
  const [pendingFocus, setPendingFocus] = useState(null);
  const host = useRef(null);
  const focusRef = useRef(null);
  const canvas = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    setOverview(null);
    scanCsciOverview(rows, {signal: controller.signal}).then(result => {if (result && !controller.signal.aborted) setOverview({...result,rows});});
    return () => controller.abort();
  }, [rows]);
  const {hazardRunDescriptor, hazardSummary, onRequestHazardDetails} = props;
  useEffect(() => {
    if (!rows.length || hazardSummary) return;
    if (!hazardRunDescriptor) {
      onRequestHazardDetails?.();
      return;
    }
    const read = prepareDiagramHazards(hazardRunDescriptor);
    read.promise.catch(() => {});
    return read.release;
  }, [rows.length, hazardRunDescriptor, hazardSummary, onRequestHazardDetails]);
  const localIndices = useArchitectureScopeIndices(rows, scopeIndices === undefined ? selection.scope : null);
  const indices = scopeIndices === undefined ? localIndices : scopeIndices;
  const scene = useMemo(() => indices ? architectureScenePage(rows, indices, selection.page) : null, [rows, indices, selection.page]);
  const choose = useCallback(scope => {setSelection({scope, page: 0, overviewView, scopePage});setPendingFocus(null);}, [setSelection, overviewView, scopePage]);
  const {onNavigateAbstraction} = props;
  const openOverviewDiagram = useCallback(scope => {
    const returnLevel = props.functionalPresentation ? 'functional' : props.architectureAbstraction;
    setSelection({scope, page: 0, overviewView, scopePage, returnLevel});
    setPendingFocus(null);
    onNavigateAbstraction?.('functional');
  }, [setSelection, overviewView, scopePage, props.functionalPresentation, props.architectureAbstraction, onNavigateAbstraction]);
  const backToOverview = () => {
    choose(null);
    if (selection.returnLevel) (onReturnAbstraction || onNavigateAbstraction)?.(selection.returnLevel);
  };
  const openTarget = useCallback(target => {setPendingFocus(target);onNavigateAbstraction?.('detailed');}, [onNavigateAbstraction]);
  useArchitectureScopeQuickSearch({hostRef: host, rows, groups, storageKey: props.storageKey || 'diagram', openScope: choose, openTarget});
  const focusArchitectureTarget = target => {
    const index = architectureTargetIndex(rows, target);
    if (index < 0) return false;
    const position = indices?.indexOf(index) ?? -1;
    if (position < 0) {
      const scope = architectureRowScopes(rows[index])[0].key;
      setSelection(current => current.scope === scope ? current : {scope, page: 0});
      return false;
    }
    const page = Math.floor(position / ARCHITECTURE_PAGE_ROWS);
    if (!scene || page !== scene.page) {setSelection(current => ({...current, page}));return false;}
    return canvas.current?.focusArchitectureTarget?.(target) || false;
  };
  focusRef.current = focusArchitectureTarget;
  useEffect(() => {
    if (!pendingFocus) return;
    return retryDiagramFocus(() => ({focusArchitectureTarget: target => focusRef.current(target)}), pendingFocus, () => setPendingFocus(null));
  }, [pendingFocus]);
  useImperativeHandle(ref, () => ({
    isReady: () => !!canvas.current?.isReady?.(),
    fitViewToDiagram: () => canvas.current?.fitViewToDiagram?.(),
    cleanOnce: () => canvas.current?.cleanOnce?.(),
    exportAsImage: () => canvas.current?.exportAsImage?.(),
    getPNG: () => canvas.current?.getPNG?.(),
    exportDrawio: () => canvas.current?.exportDrawio?.(),
    // Automated whole-architecture reports must not mistake one page for the
    // complete diagram. Explicit in-canvas exports remain scoped to the page.
    exportReportImages: async () => null,
    focusArchitectureTarget,
  }));
  const selectedGroup = groups?.find(group => group.key === selection.scope);
  const scopeName = selectedGroup ? JSON.parse(selectedGroup.key)[1] : 'Selected CSCI';
  const subsystem = selectedGroup ? JSON.parse(selectedGroup.key)[0] : 'Architecture';
  const overviewPageSize=overviewView==='table'?50:overviewView==='diagram'?CSCI_OVERVIEW_PAGE_SIZE:16;
  const scopePages = Math.max(1, Math.ceil((groups?.length || 0) / overviewPageSize));
  const groupPage = Math.min(scopePage, scopePages - 1);
  const visibleGroups = groups?.slice(groupPage * overviewPageSize, (groupPage + 1) * overviewPageSize) || [];
  return <section ref={host} aria-label="Architecture explorer" className={`architecture-explorer${selection.scope===null?` architecture-explorer--compact architecture-explorer--${overviewView}`:''}`}>
    {selection.scope === null ? <div className="architecture-explorer__overview">
      <div className="csci-overview-views" role="group" aria-label="CSCI overview views">{['cards','table','diagram'].map(view=><button key={view} type="button" aria-pressed={overviewView===view} onClick={()=>{setOverviewView(view);}}>{view[0].toUpperCase()+view.slice(1)}</button>)}</div>
      <div className="architecture-explorer__section-heading"><h3>Software configuration items <span>{groups?.length ?? '—'}</span></h3><span>{overviewView === 'diagram' && groups
        ? `${overview.interfaces.length.toLocaleString()} interface${overview.interfaces.length === 1 ? '' : 's'}`
        : `${rows.length.toLocaleString()} relationships`}</span></div>
      {groups === null ? <div role="status" className="architecture-explorer__empty">Preparing your architecture…</div> :
        <>{groups.length === 0 && <div className="architecture-explorer__empty">No architecture relationships yet.</div>}{overviewView==='cards' && <div className="architecture-explorer__cards">{visibleGroups.map(group => {
          const [parent, name] = JSON.parse(group.key);
          return <button key={group.key} type="button" className="architecture-explorer__card" onClick={() => choose(group.key)} aria-label={`Open CSCI ${name}`}>
            <div className="architecture-explorer__card-top"><Layers size={19} /><ArrowRight size={17} className="architecture-explorer__card-arrow" /></div>
            <span className="architecture-explorer__parent">{parent}</span><strong>{name}</strong>
            <span className="architecture-explorer__count"><Network size={14} />{group.count.toLocaleString()} relationships</span>
          </button>;
        })}</div>}
        {overviewView==='table' && <div className="csci-overview-table-wrap"><table className="csci-overview-table" aria-label="CSCI categories"><thead><tr><th>CSCI</th><th>Subsystem</th><th>Saved definition</th><th>Relationships</th><th>Incoming</th><th>Outgoing</th></tr></thead><tbody>{visibleGroups.map(group=>{const [parent,name]=JSON.parse(group.key);return <tr key={group.key}><th scope="row"><button type="button" onClick={()=>choose(group.key)} aria-label={`Open CSCI ${name}`}>{name}</button></th><td>{parent}</td><td>{csciDefinition(group)}</td><td>{group.count.toLocaleString()}</td><td>{group.incoming.toLocaleString()}</td><td>{group.outgoing.toLocaleString()}</td></tr>;})}</tbody></table><p className="csci-overview-note">Incoming and outgoing counts include cross-CSCI relationships only. Saved descriptions may be generated summaries; review them before using them as definitions.</p></div>}
        {overviewView==='diagram' && <React.Suspense fallback={<div role="status">Preparing CSCI diagram…</div>}><CsciOverviewDiagram
          rows={rows} hazardSourceId={props.hazardSourceId} hazardSummary={props.hazardSummary}
          hazardRunDescriptor={props.hazardRunDescriptor} onRequestHazardDetails={props.onRequestHazardDetails}
          storageKey={props.storageKey} groups={visibleGroups} allGroups={groups} interfaces={overview.interfaces} choose={openOverviewDiagram}/></React.Suspense>}
        </>}
      <footer className="architecture-explorer__overview-footer">
        {scopePages > 1 && <div className="architecture-explorer__pagination"><button type="button" aria-label="Previous CSCIs" disabled={groupPage === 0} onClick={() => setScopePage(groupPage - 1)}><ChevronLeft size={17} /></button><span>{groupPage + 1} / {scopePages}</span><button type="button" aria-label="Next CSCIs" disabled={groupPage + 1 >= scopePages} onClick={() => setScopePage(groupPage + 1)}><ChevronRight size={17} /></button></div>}

      </footer>
    </div> : <>
      <header className="architecture-explorer__toolbar">
        <div className="architecture-explorer__breadcrumb"><button type="button" className="architecture-explorer__back" aria-label="Back to CSCIs" title="Back to CSCIs" onClick={backToOverview}><ArrowLeft size={18} /></button><div><span>{subsystem}</span><h2>{scopeName}</h2></div></div>
        <div className="architecture-explorer__toolbar-actions"><button type="button" className="architecture-explorer__search" onClick={openQuickSearch}><Search size={16} /><span>Quick search</span></button>
          <div className="architecture-explorer__pagination"><button type="button" aria-label="Previous diagram page" title="Previous page" disabled={!scene || scene.page === 0} onClick={() => setSelection(current => ({...current, page: scene.page - 1}))}><ChevronLeft size={17} /></button>
            <span role="status">{scene ? `Page ${scene.page + 1} of ${scene.pages}` : 'Loading…'}</span>
            <button type="button" aria-label="Next diagram page" title="Next page" disabled={!scene || scene.page + 1 === scene.pages} onClick={() => setSelection(current => ({...current, page: scene.page + 1}))}><ChevronRight size={17} /></button></div>
        </div>
      </header>
      <div className="architecture-explorer__canvas">
        {scene && scene.rows.length > 0 ? <Canvas {...props} ref={canvas} key={`${selection.scope}:${scene.page}`} rows={scene.rows} height="100%"
          // Each read-only page needs its own initial layout, even after the
          // parent's clean request has been consumed. Recompute these generated
          // layouts so older cached seed positions cannot keep cards overlapping.
          cleanOnceKey={props.cleanOnceKey || `initial-bounded:${selection.scope}:${scene.page}`}
          preserveLayoutOnMount={false}
          storageKey={`${props.storageKey || 'diagram'}:bounded-v1:${selection.scope}:${scene.page}`} reviewMode allowLayoutChanges={false} onUpdateRows={undefined} scopeSearchOwned />
          : <div role="status" className="architecture-explorer__empty">{scene ? 'No relationships in this CSCI.' : 'Opening diagram…'}</div>}
      </div>
      <footer className="architecture-explorer__canvas-footer"><span><Network size={14} />{scene ? `${scene.rows.length} of ${indices.length.toLocaleString()} relationships` : 'Preparing relationships'}</span><span title="Both endpoints of cross-CSCI connections are retained. Source relationships can be edited in the table.">Exports include this page · Edit in table</span></footer>
    </>}
  </section>;
});
