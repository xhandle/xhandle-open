import {hazardDiagnosticError} from './hazardDiscoveryDiagnostics';
import {BACKUP_DATA_CHANGED_EVENT} from '../../lib/localBackupEvents';
import {beginDiagnosticOperation,diagnosticCheckpoint} from '../../lib/diagnosticOperations';
import {diagnosticResource,registerDiagnosticGuard} from '../../lib/diagnosticResources';
import { useEffect, useMemo, useRef, useState } from 'react';
import { prepareProjectHazardSources, projectHazardScopeId, selectProjectHazardRows } from './projectHazardScope';

registerDiagnosticGuard('scopedSourceLoading',1);
registerDiagnosticGuard('inactiveModelCleanup',1);
const EMPTY = [];
const EMPTY_CONTEXT = {};
const EMPTY_STATE = {projectId:null, loading:true, error:''};
export default function useProjectHazardScope({project, enabled, deferEntire = false, sourceReady = true, sourceError: ownerError = '', loadSource, loadCatalog, onModeChange, onReload, revision, savedSelection, onSelectionChange}) {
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
  // Restoring the saved scope is not a request to read all of its evidence.
  const deferredEntire=Boolean(loadCatalog && deferEntire && mode==='entire' &&
    effectiveChoice && (choice?.projectId!==project?.id || !choice.prepare));
  const awaitingSelection=Boolean(loadCatalog) && (deferredEntire || !effectiveChoice || effectiveChoice.projectId!==project?.id);
  useEffect(()=>{
    if(!enabled && deferEntire && choice?.mode==='entire')setChoice(null);
  },[enabled,deferEntire,choice]);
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
    let loadedSources=0,discoveredSources=0,scannedRows=0,categoryCount=0,catalogRows=0,catalogDiagnostic=null;
    setState({projectId:project.id, project, revision, storageRevision, awaitingSelection, selectionKey, loading:true, error:''});
    let timeout=null,lastProgressRender=0;
    const armTimeout=milliseconds=>{
      clearTimeout(timeout);
      timeout=setTimeout(()=>{
      controller.abort();
      const failure=Object.assign(new Error('Architecture catalog discovery stopped making progress.'),{code:'HAZARD_CATALOG_TIMEOUT'});
      catalogDiagnostic?.finish('error',{sourceRows:catalogRows},failure);
      diagnostic.finish('error',{loadedSources,completed:discoveredSources,sourceRows:scannedRows,nodes:categoryCount},failure);
      lease.release();
      setState({projectId:project.id,project,revision,storageRevision,awaitingSelection,selectionKey,loading:false,
        error:'Loading saved architecture stopped making progress. Your saved analysis is preserved. Select Refresh sources to retry.'});
      },milliseconds);
    };
    (async () => {
      const selectedKeys = awaitingSelection || mode === 'legacy' ? new Set() : mode === 'entire' ? undefined : new Set(selected);
      if(catalogLoader.current){
        const discovered=[];
        for(const source of project.repos || []){
          // Legacy source reads may take minutes before the first metadata batch.
          // Once scanning starts, only advancing work renews the idle deadline.
          armTimeout(300000);
          const currentDiagnostic=beginDiagnosticOperation('hazard.scope.catalog',{batchStart:discoveredSources,total:project.repos.length});
          catalogDiagnostic=currentDiagnostic;catalogRows=0;let sourceRows=0,finished=false;
          const onProgress=count=>{
            if(finished || controller.signal.aborted || !Number.isSafeInteger(count) || count<=sourceRows)return;
            scannedRows+=count-sourceRows;sourceRows=count;catalogRows=count;
            currentDiagnostic.progress({sourceRows});
            armTimeout(60000);
            if(Date.now()-lastProgressRender>=250){
              lastProgressRender=Date.now();
              setState(previous=>({...previous,scannedRows}));
            }
          };
          let data;
          try{data=await catalogLoader.current(project,source,controller.signal,{onProgress});}
          finally{finished=true;clearTimeout(timeout);}
          if(controller.signal.aborted)return;
          const nodes=data.groups?.length || 0;
          currentDiagnostic.finish('complete',{sourceRows:data.sourceRows || sourceRows,nodes});catalogDiagnostic=null;
          if(data.found===false)diagnosticCheckpoint('hazard.scope.source-missing','error',{batchStart:discoveredSources},{error:Object.assign(new Error('No saved architecture record was found for this source.'),{code:'HAZARD_ARCHITECTURE_NOT_FOUND'})});
          discovered.push(data);discoveredSources++;categoryCount+=nodes;
        }
        clearTimeout(timeout);
        const groups=discovered.flatMap(source=>(source.groups || []).map(group=>({...group,key:JSON.stringify([source.id,group.key]),sourceId:source.id,sourceLabel:source.label})));
        // Saved selections may need substantial hydration. Publish the lightweight
        // outline immediately so the picker does not wait for those row bodies.
        catalog.current={project,revision,attempt,groups,sources:discovered.map(source=>({id:source.id,label:source.label,rowCount:source.sourceRows || 0}))};
        setState({projectId:project.id,project,revision,storageRevision,awaitingSelection,selectionKey,loading:true,error:''});
        const targets=(project.repos || []).filter(source=>!selectedKeys ||
          groups.some(group=>group.sourceId===source.id && selectedKeys.has(group.key)));
        async function* scopedSources(){
          for(const source of targets){
            const position=loadedSources+1;
            let last=-1,finished=false;
            const onRows=(count,total)=>{
              if(controller.signal.aborted || finished ||
                !Number.isSafeInteger(total) || total<=0 || !Number.isSafeInteger(count) || count<0 || count>total)return;
              const percent=Math.floor(count*100/total);
              if(percent<=last)return;
              last=percent;
              const label=targets.length>1 ? `Source ${position} of ${targets.length} · ` : '';
              setState(previous=>({...previous,loadingPercent:percent,
                rowMessage:label+`Architecture rows loaded · ${percent}% (${count.toLocaleString()} of ${total.toLocaleString()})`}));
            };
            let data;
            try { data=await loader.current(project,source,controller.signal,{selectedKeys,onRows}); }
            finally { finished=true; }
            if(controller.signal.aborted)return;
            loadedSources++;
            setState(previous=>({...previous,loadingPercent:undefined,rowMessage:
              position===targets.length ? 'Preparing loaded relationships…' : 'Loading next architecture source…'}));
            yield data;
          }
        }
        const model=await prepareProjectHazardSources(scopedSources(),{signal:controller.signal,selectedKeys});
        if(controller.signal.aborted)return;
        model.groups=groups;
        const missingCount=selected.filter(key=>!groups.some(group=>group.key===key)).length;
        if(missingCount)diagnosticCheckpoint('hazard.selection.unavailable-categories','error',{nodes:missingCount,total:selected.length},{error:Object.assign(new Error('Saved CSCI selections are absent from the discovered architecture catalog.'),{code:'HAZARD_SELECTION_NOT_IN_CATALOG'})});
        const selectedSummaries=model.sources;
        model.sources=discovered.map(source=>({id:source.id,label:source.label,rowCount:selectedSummaries.find(selected=>selected.id===source.id)?.rowCount ?? source.sourceRows ?? 0}));
        catalog.current={project,revision,attempt,groups,sources:model.sources};
        ownedModel.current={controller,model};
        lease.update({retainedRows:model.rows.length,loadedSources});
        diagnostic.finish('complete',{loadedSources,resultRows:model.rows.length,completed:discoveredSources,nodes:categoryCount});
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
        diagnostic.finish('complete',{loadedSources,resultRows:model.rows.length,completed:discoveredSources,nodes:categoryCount});
        setState({projectId:project.id, project, revision, storageRevision, awaitingSelection, selectionKey, loading:false, error:''});
      }
    })().catch(error => {
      const stage=error?.name==='AbortError'?'canceled':'error';
      const failure=hazardDiagnosticError(error);
      if(failure.code==='HAZARD_DISCOVERY_FAILED')failure.code=catalogDiagnostic?'HAZARD_CATALOG_READ_FAILED':'HAZARD_SELECTED_ROWS_FAILED';
      catalogDiagnostic?.finish(stage,{sourceRows:catalogRows},failure);
      diagnostic.finish(stage,{loadedSources,completed:discoveredSources,sourceRows:scannedRows,nodes:categoryCount},failure);
      if (!controller.signal.aborted) setState({projectId:project.id, project, revision, storageRevision, awaitingSelection, selectionKey, loading:false, error:error.message});
    }).finally(()=>clearTimeout(timeout));
    return () => { clearTimeout(timeout);catalogDiagnostic?.finish('canceled');diagnostic.finish('canceled',{loadedSources});lease.release();controller.abort(); if(ownedModel.current?.controller===controller)ownedModel.current=null; };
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
  return {mode, selected, groups, rows, loading, error,
    loadingPercent:current && loading ? state.loadingPercent : undefined,
    loadingMessage:current && state.rowMessage ? state.rowMessage : current && state.scannedRows ? `Discovering CSCIs… ${state.scannedRows.toLocaleString()} architecture rows scanned.` : 'Loading saved project architecture…', invalid, awaitingSelection, deferredEntire, id, sources:model?.sources || outline?.sources || EMPTY, analyzedSources, context:model?.context || EMPTY_CONTEXT,
    blocked:mode !== 'legacy' && (awaitingSelection || loading || !!error || invalid || !rows.length),
    prepareEntire:()=>{
      if(!effectiveChoice)onSelectionChange?.('entire',[]);
      setChoice({projectId:project.id,mode:'entire',selected:[],prepare:true});
    },
    change:(nextMode, nextSelected = selected) => {const keys=nextMode === 'single' ? nextSelected.slice(0,1) : nextSelected;onSelectionChange?.(nextMode,keys);setChoice({projectId:project?.id,mode:nextMode,selected:keys});},
    selectForProject:(projectId, nextMode, nextSelected=[]) => setChoice({projectId,mode:nextMode,selected:nextSelected}),
    reload:() => {reloadListener.current?.();retry(value => value + 1);}};
}
