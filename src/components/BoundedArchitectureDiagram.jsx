import React, {forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {ARCHITECTURE_PAGE_ROWS, architectureRowScopes, architectureScenePage, architectureTargetIndex, scanArchitectureScopes} from './architectureSceneScope';
import {ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Layers, Network, Search} from 'lucide-react';
import {openQuickSearch} from './quickSearchUtils';
import useArchitectureScopeQuickSearch from './useArchitectureScopeQuickSearch';
import {retryDiagramFocus} from './codeArchitectureNavigation';
import './boundedArchitectureDiagram.css';

// The standard entry point for all code-based architectures. The canvas itself does not exist until a scope
// is selected; a saved detailed abstraction cannot bypass the construction bound.
const EMPTY_ROWS = [];
export default forwardRef(function BoundedArchitectureDiagram({Canvas, rows = EMPTY_ROWS, ...props}, ref) {
  const [groups, setGroups] = useState(null);
  const [selection, setSelection] = useState({scope: null, page: 0});
  const [scopePage, setScopePage] = useState(0);
  const [pendingFocus, setPendingFocus] = useState(null);
  const host = useRef(null);
  const focusRef = useRef(null);
  const [scan, setScan] = useState(null);
  const canvas = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    setGroups(null);
    scanArchitectureScopes(rows, {signal: controller.signal}).then(result => {if (result) setGroups(result);});
    return () => controller.abort();
  }, [rows]);
  useEffect(() => {
    const controller = new AbortController();
    if (selection.scope !== null) scanArchitectureScopes(rows, {scope: selection.scope, signal: controller.signal}).then(indices => {
      if (indices) setScan({rows, scope: selection.scope, indices});
    });
    return () => controller.abort();
  }, [rows, selection.scope]);
  const currentScan = scan?.rows === rows && scan.scope === selection.scope ? scan : null;
  const scene = useMemo(() => currentScan ? architectureScenePage(rows, currentScan.indices, selection.page) : null, [rows, currentScan, selection.page]);
  const choose = useCallback(scope => {setSelection({scope, page: 0});setPendingFocus(null);}, []);
  const {onNavigateAbstraction} = props;
  const openTarget = useCallback(target => {setPendingFocus(target);onNavigateAbstraction?.('detailed');}, [onNavigateAbstraction]);
  useArchitectureScopeQuickSearch({hostRef: host, rows, groups, storageKey: props.storageKey || 'diagram', openScope: choose, openTarget});
  const focusArchitectureTarget = target => {
    const index = architectureTargetIndex(rows, target);
    if (index < 0) return false;
    const position = currentScan?.indices.indexOf(index) ?? -1;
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
  const scopePages = Math.max(1, Math.ceil((groups?.length || 0) / 12));
  const groupPage = Math.min(scopePage, scopePages - 1);
  const visibleGroups = groups?.slice(groupPage * 12, (groupPage + 1) * 12) || [];
  return <section ref={host} aria-label="Architecture explorer" className="architecture-explorer">
    {selection.scope === null ? <div className="architecture-explorer__overview">
      <header className="architecture-explorer__heading">
        <div className="architecture-explorer__title"><span className="architecture-explorer__icon"><Layers size={22} /></span><div>
          <h2>Explore your architecture</h2><p>Choose a CSCI to explore its components and connections.</p>
        </div></div>
        <button type="button" className="architecture-explorer__search" onClick={openQuickSearch}><Search size={16} /><span>Quick search</span><kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘F' : 'Ctrl+F'}</kbd></button>
      </header>
      <div className="architecture-explorer__section-heading"><h3>Software configuration items <span>{groups?.length ?? '—'}</span></h3><span>{rows.length.toLocaleString()} relationships</span></div>
      {groups === null ? <div role="status" className="architecture-explorer__empty">Preparing your architecture…</div> :
        <>{groups.length === 0 && <div className="architecture-explorer__empty">No architecture relationships yet.</div>}<div className="architecture-explorer__cards">{visibleGroups.map(group => {
          const [parent, name] = JSON.parse(group.key);
          return <button key={group.key} type="button" className="architecture-explorer__card" onClick={() => choose(group.key)} aria-label={`Open CSCI ${name}`}>
            <div className="architecture-explorer__card-top"><Layers size={19} /><ArrowRight size={17} className="architecture-explorer__card-arrow" /></div>
            <span className="architecture-explorer__parent">{parent}</span><strong>{name}</strong>
            <span className="architecture-explorer__count"><Network size={14} />{group.count.toLocaleString()} relationships</span>
          </button>;
        })}</div></>}
      <footer className="architecture-explorer__overview-footer">
        {scopePages > 1 && <div className="architecture-explorer__pagination"><button type="button" aria-label="Previous CSCIs" disabled={groupPage === 0} onClick={() => setScopePage(groupPage - 1)}><ChevronLeft size={17} /></button><span>{groupPage + 1} / {scopePages}</span><button type="button" aria-label="Next CSCIs" disabled={groupPage + 1 >= scopePages} onClick={() => setScopePage(groupPage + 1)}><ChevronRight size={17} /></button></div>}
        <span className="architecture-explorer__hint">Find any CSCI, function or connection with Quick Search.</span>
      </footer>
    </div> : <>
      <header className="architecture-explorer__toolbar">
        <div className="architecture-explorer__breadcrumb"><button type="button" className="architecture-explorer__back" aria-label="Back to CSCIs" title="Back to CSCIs" onClick={() => choose(null)}><ArrowLeft size={18} /></button><div><span>{subsystem}</span><h2>{scopeName}</h2></div></div>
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
      <footer className="architecture-explorer__canvas-footer"><span><Network size={14} />{scene ? `${scene.rows.length} of ${currentScan.indices.length.toLocaleString()} relationships` : 'Preparing relationships'}</span><span title="Both endpoints of cross-CSCI connections are retained. Source relationships can be edited in the table.">Exports include this page · Edit in table</span></footer>
    </>}
  </section>;
});
