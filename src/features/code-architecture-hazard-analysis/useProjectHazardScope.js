import {beginDiagnosticOperation} from '../../lib/diagnosticOperations';
import {diagnosticResource,registerDiagnosticGuard} from '../../lib/diagnosticResources';
import { useEffect, useMemo, useRef, useState } from 'react';
import { prepareProjectHazardSources, projectHazardScopeId, selectProjectHazardRows } from './projectHazardScope';

registerDiagnosticGuard('scopedSourceLoading',1);
registerDiagnosticGuard('inactiveModelCleanup',1);
const EMPTY = [];
const EMPTY_CONTEXT = {};
const EMPTY_STATE = {projectId:null, loading:true, error:''};
export default function useProjectHazardScope({project, enabled, sourceReady = true, loadSource, revision}) {
  const loader = useRef(loadSource); loader.current = loadSource;
  const [choice, setChoice] = useState(null);
  const [state, setState] = useState(EMPTY_STATE);
  const [attempt, retry] = useState(0);
  const mode = choice && choice.projectId === project?.id ? choice.mode : 'entire';
  const selected = useMemo(() => choice && choice.projectId === project?.id ? choice.selected : [], [choice,project?.id]);
  // React may retain a previous state value in its alternate render tree.
  // Heavy row bodies have one explicit owner, retired independently of state.
  const ownedModel = useRef(null);
  const catalog = useRef(null);
  const selectionKey = mode === 'entire' ? 'entire' : JSON.stringify([...selected].sort());
  useEffect(() => {
    ownedModel.current=null;
    if (!enabled || !sourceReady || !project?.id || mode === 'legacy') {
      catalog.current=null;
      setState(EMPTY_STATE);
      return undefined;
    }
    const previousCatalog = catalog.current?.project===project && catalog.current.revision===revision && catalog.current.attempt===attempt ? catalog.current : null;
    const controller = new AbortController();
    const diagnostic=beginDiagnosticOperation('hazard.scope.load');
    const lease=diagnosticResource('hazard.scope');
    let loadedSources=0;
    setState({projectId:project.id, project, revision, selectionKey, loading:true, error:''});
    (async () => {
      const selectedKeys = mode === 'entire' ? undefined : new Set(selected);
      const selectedSourceIds = previousCatalog && selectedKeys ? new Set(previousCatalog.groups.filter(group=>selectedKeys.has(group.key)).map(group=>group.sourceId)) : null;
      async function* sources() {
        for (const source of project.repos || []) {
          if (selectedSourceIds && !selectedSourceIds.has(source.id)) continue;
          const data = await loader.current(project, source, controller.signal);
          if (controller.signal.aborted) return;
          loadedSources++;diagnostic.progress({loadedSources,sourceRows:data.rows?.length||0});
          yield data;
        }
      }
      const model = await prepareProjectHazardSources(sources(), {signal:controller.signal, selectedKeys});
      if (controller.signal.aborted) return;
      if (!previousCatalog) catalog.current={project,revision,attempt,groups:model.groups,sources:model.sources,issues:model.issues,context:model.context};
      const loadedSourceIds = new Set(model.sources.map(source=>source.id));
      const outline = previousCatalog ? {
        ...previousCatalog,
        groups:[...previousCatalog.groups.filter(group=>!loadedSourceIds.has(group.sourceId)),...model.groups].sort((a,b)=>`${a.sourceLabel} ${a.label}`.localeCompare(`${b.sourceLabel} ${b.label}`)),
        sources:previousCatalog.sources.map(source=>model.sources.find(updated=>updated.id===source.id)||source),
        issues:[...previousCatalog.issues.filter(issue=>!loadedSourceIds.has(issue.sourceId)),...model.issues],
      } : catalog.current;
      catalog.current=outline;
      // The picker retains only the lightweight catalog. Unselected row bodies
      // are never carried into the newly published selected model.
      Object.assign(model,{groups:outline.groups,sources:outline.sources,issues:outline.issues,context:outline.context});
      if (!controller.signal.aborted) {
        ownedModel.current={controller,model};
        lease.update({retainedRows:model.rows.length,loadedSources});
        diagnostic.finish('complete',{loadedSources,resultRows:model.rows.length});
        setState({projectId:project.id, project, revision, selectionKey, loading:false, error:''});
      }
    })().catch(error => {
      diagnostic.finish(error?.name==='AbortError'?'canceled':'error',{loadedSources},error);
      if (!controller.signal.aborted) setState({projectId:project.id, project, revision, selectionKey, loading:false, error:error.message});
    });
    return () => { diagnostic.finish('canceled',{loadedSources});lease.release();controller.abort(); if(ownedModel.current?.controller===controller)ownedModel.current=null; };
  }, [project, enabled, sourceReady, attempt, revision, mode === 'legacy', selectionKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = enabled && sourceReady && mode !== 'legacy' && state.project === project && state.revision === revision && state.selectionKey === selectionKey;
  const model = current ? ownedModel.current?.model : null;
  const rows = useMemo(() => selectProjectHazardRows(model, mode, selected), [model,mode,selected]);
  const groups = model?.groups || (enabled && catalog.current?.project===project && catalog.current.revision===revision ? catalog.current.groups : EMPTY);
  const groupKeys = useMemo(() => new Set(groups.map(group => group.key)), [groups]);
  const missing = selected.some(key => !groupKeys.has(key));
  const loading = enabled && mode !== 'legacy' && (!sourceReady || !current || state.loading);
  const selectedSources = useMemo(() => new Set(rows.map(row => row.projectHazardSource.id)), [rows]);
  const analyzedSources = useMemo(() => mode === 'entire' ? model?.sources || EMPTY : (model?.sources || EMPTY).filter(source => selectedSources.has(source.id)), [model,mode,selectedSources]);
  const sourceError = model?.issues.find(issue => mode === 'entire' || selectedSources.has(issue.sourceId))?.message;
  const mixedModels = useMemo(() => rows.some(row => row.projectHazardSource.functional) && rows.some(row => !row.projectHazardSource.functional), [rows]);
  const error = (state.projectId === project?.id ? state.error : '') || sourceError || (mixedModels ? 'Complete Functional processing for the selected sources before combining Functional and Detailed architecture.' : '');
  const invalid = mode !== 'entire' && mode !== 'legacy' && (!selected.length || missing || (mode === 'single' && selected.length !== 1));
  const id = projectHazardScopeId(mode, selected);
  return {mode, selected, groups, rows, loading, error, invalid, id, sources:model?.sources || EMPTY, analyzedSources, context:model?.context || EMPTY_CONTEXT,
    blocked:mode !== 'legacy' && (loading || !!error || invalid || !rows.length),
    change:(nextMode, nextSelected = selected) => setChoice({projectId:project?.id, mode:nextMode, selected:nextMode === 'single' ? nextSelected.slice(0,1) : nextSelected}),
    selectForProject:(projectId, nextMode, nextSelected=[]) => setChoice({projectId,mode:nextMode,selected:nextSelected}),
    reload:() => retry(value => value + 1)};
}
