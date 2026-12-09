import {attachHazardContext} from './hazardDiscoveryDiagnostics';
import {useEffect,useRef} from 'react';
import {diagnosticCheckpoint} from '../../lib/diagnosticOperations';
let sequence=0;
// Scalar observations only: never retain or export project identities, category
// names/keys, scenarios, rows, or the raw error supplied by a storage/provider API.
export default function useCsciPickerDiagnostics(scope){
 const latest=useRef(null),session=useRef(null);
 const keys=new Set((scope.groups || []).map(group=>group.key));
 latest.current={loading:!!scope.loading,error:!!scope.error,counts:{nodes:keys.size,total:scope.selected?.length || 0,
  completed:(scope.selected || []).filter(key=>keys.has(key)).length,loadedSources:scope.sources?.length || 0}};
 useEffect(()=>{
  const id=`csci-picker-${++sequence}`,started=performance.now();
  const send=(stage,error)=>diagnosticCheckpoint('hazard.picker.open',stage,latest.current.counts,{id,durationMs:performance.now()-started,...(error?{error:attachHazardContext(error)}:{})});
  session.current={send,signature:null};send('start');
  const timer=setTimeout(()=>{
   const state=latest.current;
   if(state.loading&&!state.error&&!state.counts.nodes)send('error',Object.assign(new Error('CSCI picker is still empty after 60 seconds of loading saved architecture.'),{code:'HAZARD_PICKER_STILL_LOADING'}));
  },60000);
  return()=>{clearTimeout(timer);send(latest.current.loading&&!latest.current.counts.nodes?'canceled':'closed');session.current=null;};
 },[]);
 useEffect(()=>{
  const state=latest.current,current=session.current;if(!current)return;
  const signature=JSON.stringify(state);if(current.signature===signature)return;current.signature=signature;
  if(state.error)current.send('error',Object.assign(new Error('CSCI picker could not load the expected saved categories. See selection restoration and architecture catalog diagnostics.'),{code:'HAZARD_PICKER_LOAD_FAILED'}));
  else if(state.counts.nodes)current.send('complete');
  else if(state.loading)current.send('progress');
  else current.send('error',Object.assign(new Error('CSCI picker finished loading with no available categories.'),{code:'HAZARD_PICKER_EMPTY'}));
 });
}
