import { useEffect, useMemo, useRef, useState } from 'react';
import { prepareProjectHazardSources, projectHazardScopeId, selectProjectHazardRows } from './projectHazardScope';

const EMPTY = [];
const EMPTY_CONTEXT = {};
export default function useProjectHazardScope({project, enabled, loadSource, revision}) {
  const loader = useRef(loadSource); loader.current = loadSource;
  const [choice, setChoice] = useState(null);
  const [state, setState] = useState({projectId:null, loading:true, model:null, error:''});
  const [attempt, retry] = useState(0);
  const mode = choice && choice.projectId === project?.id ? choice.mode : 'entire';
  const selected = useMemo(() => choice && choice.projectId === project?.id ? choice.selected : [], [choice,project?.id]);
  useEffect(() => {
    if (!enabled || !project?.id || mode === 'legacy') return undefined;
    const controller = new AbortController();
    setState({projectId:project.id, project, revision, loading:true, model:null, error:''});
    (async () => {
      const sources = [];
      for (const source of project.repos || []) {
        const data = await loader.current(project, source, controller.signal);
        if (controller.signal.aborted) return;
        sources.push(data);
      }
      const model = await prepareProjectHazardSources(sources, {signal:controller.signal});
      if (!controller.signal.aborted) setState({projectId:project.id, project, revision, model, loading:false, error:''});
    })().catch(error => {
      if (!controller.signal.aborted) setState({projectId:project.id, project, revision, model:null, loading:false, error:error.message});
    });
    return () => controller.abort();
  }, [project, enabled, attempt, revision, mode === 'legacy']); // eslint-disable-line react-hooks/exhaustive-deps
  const current = state.project === project && state.revision === revision;
  const model = current ? state.model : null;
  const rows = useMemo(() => selectProjectHazardRows(model, mode, selected), [model,mode,selected]);
  const groups = model?.groups || EMPTY;
  const groupKeys = useMemo(() => new Set(groups.map(group => group.key)), [groups]);
  const missing = selected.some(key => !groupKeys.has(key));
  const loading = enabled && mode !== 'legacy' && (!current || state.loading);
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
