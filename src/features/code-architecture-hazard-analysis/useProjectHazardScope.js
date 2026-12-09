import {BACKUP_DATA_CHANGED_EVENT} from '../../lib/localBackupEvents';
import {beginDiagnosticOperation} from '../../lib/diagnosticOperations';
import {diagnosticResource,registerDiagnosticGuard} from '../../lib/diagnosticResources';
import { useEffect, useMemo, useRef, useState } from 'react';
import { prepareProjectHazardSources, projectHazardScopeId, selectProjectHazardRows } from './projectHazardScope';

registerDiagnosticGuard('scopedSourceLoading',1);
registerDiagnosticGuard('inactiveModelCleanup',1);
const EMPTY = [];
const EMPTY_CONTEXT = {};
const EMPTY_STATE = {projectId:null, loading:true, error:''};
export default function useProjectHazardScope({project, enabled, sourceReady = true, sourceError: ownerError = '', loadSource, loadCatalog, onModeChange, onReload, revision, savedSelection, onSelectionChange}) {
  const loader = useRef(loadSource); loader.current = loadSource;
  const catalogLoader=useRef(loadCatalog);catalogLoader.current=loadCatalog;
  const modeListener=useRef(onModeChange);modeListener.current=onModeChange;
  const reloadListener=useRef(onReload);reloadListener.current=onReload;
  const [choice, setChoice] = useState(null);
  const [state, setState] = useState(EMPTY_STATE);
  const [attempt, retry] = useState(0);
  const [storageRevision,setStorageRevision]=useState(0);
  const [waitingError,setWaitingError]=useState('');
  useEffect(()=>{
    setWaitingError('');
    if(!enabled || sourceReady)return undefined;
    const timeout=setTimeout(()=>setWaitingError('Waiting for architecture saving took too long. Your saved analysis is preserved. Select Refresh sources to retry.'),60000);
    return()=>clearTimeout(timeout);
  },[enabled,sourceReady,attempt]);
  useEffect(()=>{
    if(!enabled || !loadCatalog)return undefined;
    const changed=event=>{if(event.detail?.db==='xhandle' && event.detail?.stores?.includes('copilot_baseline'))setStorageRevision(value=>value+1);};
    window.addEventListener(BACKUP_DATA_CHANGED_EVENT,changed);return()=>window.removeEventListener(BACKUP_DATA_CHANGED_EVENT,changed);
  },[enabled,Boolean(loadCatalog)]); // eslint-disable-line react-hooks/exhaustive-deps
  const effectiveChoice = choice?.projectId === project?.id ? choice : savedSelection && savedSelection.mode !== 'unselected' ? {projectId:project?.id,...savedSelection} : null;
  const mode = effectiveChoice && effectiveChoice.projectId === project?.id ? effectiveChoice.mode : 'entire';
  const awaitingSelection=Boolean(loadCatalog) && (!effectiveChoice || effectiveChoice.projectId!==project?.id);
  useEffect(()=>{modeListener.current?.(mode);},[mode]);
  const selected = effectiveChoice?.selected || EMPTY;
  // React may retain a previous state value in its alternate render tree.
  // Heavy row bodies have one explicit owner, retired independently of state.
  const ownedModel = useRef(null);
  const catalog = useRef(null);
  const selectionKey = mode === 'entire' ? 'entire' : JSON.stringify([...selected].sort());
  useEffect(() => {
    ownedModel.current=null;
    if (!enabled || !sourceReady || !project?.id || (mode === 'legacy' && !catalogLoader.current)) {
      catalog.current=null;
      setState(EMPTY_STATE);
      return undefined;
    }
    const previousCatalog = catalog.current?.project===project && catalog.current.revision===revision && catalog.current.attempt===attempt ? catalog.current : null;
    const controller = new AbortController();
    const diagnostic=beginDiagnosticOperation('hazard.scope.load');
    const lease=diagnosticResource('hazard.scope');
    let loadedSources=0;
    setState({projectId:project.id, project, revision, storageRevision, awaitingSelection, selectionKey, loading:true, error:''});
    const timeout=catalogLoader.current?setTimeout(()=>{
      controller.abort();
      diagnostic.finish('error',{loadedSources},new Error('Architecture scope loading timed out.'));
      lease.release();
      setState({projectId:project.id,project,revision,storageRevision,awaitingSelection,selectionKey,loading:false,
        error:'Loading saved architecture took too long. Your saved analysis is preserved. Select Refresh sources to retry.'});
    },60000):null;
    (async () => {
      const selectedKeys = awaitingSelection || mode === 'legacy' ? new Set() : mode === 'entire' ? undefined : new Set(selected);
      if(catalogLoader.current){
        const discovered=[];
        for(const source of project.repos || []){
          const data=await catalogLoader.current(project,source,controller.signal);
          if(controller.signal.aborted)return;
          discovered.push(data);
        }
        clearTimeout(timeout);
        const groups=discovered.flatMap(source=>(source.groups || []).map(group=>({...group,key:JSON.stringify([source.id,group.key]),sourceId:source.id,sourceLabel:source.label})));
        // Saved selections may need substantial hydration. Publish the lightweight
        // outline immediately so the picker does not wait for those row bodies.
        catalog.current={project,revision,attempt,groups,sources:discovered.map(source=>({id:source.id,label:source.label,rowCount:source.sourceRows || 0}))};
        setState({projectId:project.id,project,revision,storageRevision,awaitingSelection,selectionKey,loading:true,error:''});
        async function* scopedSources(){
          for(const source of project.repos || []){
            if(selectedKeys && !groups.some(group=>group.sourceId===source.id && selectedKeys.has(group.key)))continue;
            const data=await loader.current(project,source,controller.signal,{selectedKeys});
            if(controller.signal.aborted)return;
            loadedSources++;yield data;
          }
        }
        const model=await prepareProjectHazardSources(scopedSources(),{signal:controller.signal,selectedKeys});
        if(controller.signal.aborted)return;
        model.groups=groups;
        const selectedSummaries=model.sources;
        model.sources=discovered.map(source=>({id:source.id,label:source.label,rowCount:selectedSummaries.find(selected=>selected.id===source.id)?.rowCount ?? source.sourceRows ?? 0}));
        catalog.current={project,revision,attempt,groups,sources:model.sources};
        ownedModel.current={controller,model};
        lease.update({retainedRows:model.rows.length,loadedSources});
        diagnostic.finish('complete',{loadedSources,resultRows:model.rows.length});
        setState({projectId:project.id,project,revision,storageRevision,awaitingSelection,selectionKey,loading:false,error:''});
        return;
      }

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
        setState({projectId:project.id, project, revision, storageRevision, awaitingSelection, selectionKey, loading:false, error:''});
      }
    })().catch(error => {
      diagnostic.finish(error?.name==='AbortError'?'canceled':'error',{loadedSources},error);
      if (!controller.signal.aborted) setState({projectId:project.id, project, revision, storageRevision, awaitingSelection, selectionKey, loading:false, error:error.message});
    }).finally(()=>clearTimeout(timeout));
    return () => { clearTimeout(timeout);diagnostic.finish('canceled',{loadedSources});lease.release();controller.abort(); if(ownedModel.current?.controller===controller)ownedModel.current=null; };
  }, [project, enabled, sourceReady, attempt, revision, storageRevision, awaitingSelection, mode === 'legacy', selectionKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = enabled && sourceReady && (mode !== 'legacy' || Boolean(loadCatalog)) && state.project === project && state.revision === revision && state.selectionKey === selectionKey && (!loadCatalog || state.storageRevision===storageRevision && state.awaitingSelection===awaitingSelection);
  const model = current ? ownedModel.current?.model : null;
  const rows = useMemo(() => mode === 'legacy' ? EMPTY : selectProjectHazardRows(model, mode, selected), [model,mode,selected]);
  const outline = enabled && catalog.current?.project===project && catalog.current.revision===revision ? catalog.current : null;
  const groups = model?.groups || outline?.groups || EMPTY;
  const groupKeys = useMemo(() => new Set(groups.map(group => group.key)), [groups]);
  const missing = selected.some(key => !groupKeys.has(key));
  const loading = enabled && !waitingError && (mode !== 'legacy' || Boolean(loadCatalog)) && (!sourceReady || !current || state.loading);
  const selectedSources = useMemo(() => new Set(rows.map(row => row.projectHazardSource.id)), [rows]);
  const analyzedSources = useMemo(() => mode === 'entire' ? model?.sources || EMPTY : (model?.sources || EMPTY).filter(source => selectedSources.has(source.id)), [model,mode,selectedSources]);
  const sourceError = model?.issues.find(issue => mode === 'entire' || selectedSources.has(issue.sourceId))?.message;
  const mixedModels = useMemo(() => rows.some(row => row.projectHazardSource.functional) && rows.some(row => !row.projectHazardSource.functional), [rows]);
  const error = ownerError || waitingError || (state.projectId === project?.id ? state.error : '') || sourceError || (mixedModels ? 'Complete Functional processing for the selected sources before combining Functional and Detailed architecture.' : '');
  const invalid = mode !== 'entire' && mode !== 'legacy' && (!selected.length || missing || (mode === 'single' && selected.length !== 1));
  const id = projectHazardScopeId(mode, selected);
  return {mode, selected, groups, rows, loading, error, invalid, awaitingSelection, id, sources:model?.sources || outline?.sources || EMPTY, analyzedSources, context:model?.context || EMPTY_CONTEXT,
    blocked:mode !== 'legacy' && (awaitingSelection || loading || !!error || invalid || !rows.length),
    change:(nextMode, nextSelected = selected) => {const keys=nextMode === 'single' ? nextSelected.slice(0,1) : nextSelected;onSelectionChange?.(nextMode,keys);setChoice({projectId:project?.id,mode:nextMode,selected:keys});},
    selectForProject:(projectId, nextMode, nextSelected=[]) => setChoice({projectId,mode:nextMode,selected:nextSelected}),
    reload:() => {reloadListener.current?.();retry(value => value + 1);}};
}
