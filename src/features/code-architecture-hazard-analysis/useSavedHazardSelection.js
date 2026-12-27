import {PAGED_HAZARD} from './hazardRowIndex';
import {hazardCheckpoint} from './hazardDiscoveryDiagnostics';
import {beginDiagnosticOperation} from '../../lib/diagnosticOperations';
import {normalizeHazardOperationalContexts} from '../project-hazard-analysis/hazardOperationalContexts';
import {useEffect,useRef,useState} from 'react';
import {getLatestCodeArchitectureHazardRun} from './codeArchitectureHazardStore';

const keyFor=id=>`xhandle.hazardSelection.v1:${encodeURIComponent(id)}`;
const validate=value=>{
 if(!value || value.version!==1 || !['entire','selected','single','legacy','unselected'].includes(value.mode) || !Array.isArray(value.selected) || value.selected.some(key=>typeof key!=='string') || typeof value.contextId!=='string')throw Error('Saved analysis selection could not be read. Choose the intended analysis scope again.');
 if(value.contexts!==undefined && (!Array.isArray(value.contexts) || normalizeHazardOperationalContexts(value.contexts).length!==value.contexts.length))throw Error('Saved analysis scenarios could not be read. Restore them before continuing.');
 return value;
};
export function selectionFromHazardRun(saved){
 const run=saved?.pendingAttempt || saved;
 if(!run)return null;
 const scope=run.analysisScope;
 const projectContexts = run.scenarioSelectionScope !== 'run' && Array.isArray(run.operationalContexts)
  ? {contexts:normalizeHazardOperationalContexts(run.operationalContexts)} : {};
 return validate({version:1,mode:scope?.mode==='selected'?'selected':scope?'entire':'legacy',selected:scope?.csciKeys || [],contextId:run.selectedOperationalContextId || 'all',...projectContexts});
}
// Read only a paged descriptor: never hydrate the saved result table to restore controls.
export default function useSavedHazardSelection(projectId,{enabled=true,prepareFirstPage,readRun=getLatestCodeArchitectureHazardRun}={}){
 const [state,setState]=useState(null),current=useRef(null);
 const reader=useRef(readRun);reader.current=readRun;
 current.current=projectId;
 useEffect(()=>{
  if(!enabled || !projectId)return undefined;
  const controller=new AbortController();
  const diagnostic=beginDiagnosticOperation('hazard.selection.restore');
  let phase='read';
  setState({projectId,ready:false});
  (async()=>{
   const raw=localStorage.getItem(keyFor(projectId));
   const saved=await reader.current({projectId},{paged:true,signal:controller.signal});
   const attempt=saved?.pendingAttempt || saved;
   // A stopped run owns its inputs; a later result-filter change is not a new run scope.
   const resume=attempt && ['incomplete','reviewing'].includes(attempt.runState);
   phase=resume || !raw?'run':'preferences';
   const selection=resume?selectionFromHazardRun(saved):raw?validate(JSON.parse(raw)):selectionFromHazardRun(saved);
   if(controller.signal.aborted)return;
   const counts={nodes:selection?.selected?.length || 0,total:selection?.contexts?.length || 0};
   hazardCheckpoint(selection?(phase==='preferences'?'hazard.selection.from-preferences':'hazard.selection.from-run'):'hazard.selection.absent','complete',counts);
   if(phase==='run' && attempt && !attempt.analysisScope)hazardCheckpoint('hazard.selection.legacy-scope','complete');
   if(selection && ['selected','single'].includes(selection.mode) && !selection.selected.length){
    hazardCheckpoint('hazard.selection.keys-missing','error',counts,{error:Object.assign(new Error('Saved selected scope contains no CSCI keys.'),{code:'HAZARD_SELECTION_KEYS_MISSING'})});
   }
   if(attempt && !Array.isArray(attempt.operationalContexts))hazardCheckpoint('hazard.selection.scenarios-missing','complete');
   diagnostic.finish('complete',counts);
   const preview=prepareFirstPage && saved?.[PAGED_HAZARD]?.generation ? saved : null;
   setState({projectId,ready:true,selection,error:'',preview});
   if(preview && await prepareFirstPage(preview,controller.signal) && !controller.signal.aborted){
     setState(previous=>previous?.preview===preview?{...previous,firstPageReady:true}:previous);
   }
  })().catch(error=>{
   if(controller.signal.aborted)return;
   diagnostic.finish('error',{},Object.assign(new Error('Saved hazard selection restoration failed.'),{code:phase==='read'?'HAZARD_SELECTION_READ_FAILED':phase==='preferences'?'HAZARD_SELECTION_PREFERENCES_INVALID':'HAZARD_SELECTION_RUN_INVALID'}));
   setState({projectId,ready:true,error:error.message,selection:null});
  });
  return()=>{controller.abort();diagnostic.finish('canceled');};
 },[projectId,enabled,prepareFirstPage]);
 const active=state?.projectId===projectId?state:null;
 const update=patch=>{
  if(!projectId || !enabled || !active?.ready)return;
  setState(previous=>{
   if(previous?.projectId!==projectId || current.current!==projectId)return previous;
   const base=previous.selection || {version:1,mode:'unselected',selected:[],contextId:'all'};
   const selection=validate({...base,...(typeof patch==='function'?patch(base):patch)});
   try{localStorage.setItem(keyFor(projectId),JSON.stringify(selection));return {...previous,selection,error:''};}
   catch{return {...previous,selection,error:'Could not save the analysis selection. Free local storage and select the scope again before starting.'};}
  });
 };
 return {firstPageReady:enabled && !!active?.firstPageReady,preview:enabled?active?.preview:null,ready:!!active?.ready,error:active?.error || '',selection:active?.selection,
  contextId:active?.selection?.contextId || 'all',
  setContext:next=>update(value=>({contextId:typeof next==='function'?next(value.contextId):next})),
  setScope:(mode,selected)=>update({mode,selected}),
  setContexts:contexts=>update({contexts:normalizeHazardOperationalContexts(contexts)}),
 };
}
