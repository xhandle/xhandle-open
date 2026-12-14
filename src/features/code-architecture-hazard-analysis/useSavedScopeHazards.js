import {useEffect, useState} from 'react';
import {getCodeArchitectureHazardRunCatalog} from './codeArchitectureHazardStore';
const EMPTY = [];
export default function useSavedScopeHazards(projectId, enabled) {
  const [state, setState] = useState({});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled || !projectId) return undefined;
    let controller;
    const load = () => {
      controller?.abort();
      const request = new AbortController(); controller = request;
      setState(previous => ({...previous, runs:previous.projectId === projectId ? previous.runs : EMPTY, projectId, loading:true, error:''}));
      getCodeArchitectureHazardRunCatalog(projectId, {signal:request.signal}).then(runs => {
        if (!request.signal.aborted) setState({projectId, runs, loading:false, error:''});
      }).catch(error => {if (!request.signal.aborted) setState({projectId, loading:false, error:error.message});});
    };
    const changed = event => {if (!event.detail?.projectId || event.detail.projectId === projectId) load();};
    load();
    window.addEventListener('xhandle:code-architecture-hazard-analysis:changed', changed);
    window.addEventListener('focus', load);
    return () => {controller?.abort(); window.removeEventListener('xhandle:code-architecture-hazard-analysis:changed', changed); window.removeEventListener('focus', load);};
  }, [projectId, enabled, revision]);
  return {runs:enabled && state.projectId === projectId ? state.runs || EMPTY : EMPTY,
    loading:enabled && (state.projectId !== projectId || state.loading),
    error:enabled && state.projectId === projectId ? state.error : '', retry:()=>setRevision(value=>value+1)};
}
