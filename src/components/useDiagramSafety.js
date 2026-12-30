import {useEffect,useMemo,useState} from 'react';
import {diagramTargets,levelsForDiagramTargets,safetyCollector} from './diagramSafety';
import requestHazardRows from '../features/code-architecture-hazard-analysis/requestHazardRows';
import {createDiagramHazardIndex} from '../features/code-architecture-hazard-analysis/diagramHazardIndex';
import prepareDiagramHazards from './prepareDiagramHazards';

const empty = new Map();

export default function useDiagramSafety(rows,sourceId,summary,run,buildTargets=diagramTargets,includeAssociations=false) {
  const enabled = Boolean(run || summary?.length);
  const targets = useMemo(() => enabled ? buildTargets(rows,sourceId) : [], [rows,sourceId,enabled,buildTargets]);
  const local = useMemo(() => {
    if (run || !summary?.length) return {ids:empty};
    const collector = safetyCollector(targets);
    const consume = collector.consume(summary[0]);
    const associations = includeAssociations ? createDiagramHazardIndex(summary[0],{includePreviews:false}) : null;
    for (let i=1; i<summary.length; i++) {
      consume(summary[i]);
      associations?.add(summary[i],i-1);
    }
    return {ids:collector.matched,index:associations?.finish()};
  },[summary,targets,run,includeAssociations]);

  const [prepared,setPrepared] = useState(null);
  const prepare = Boolean(run && (includeAssociations || targets.length));
  useEffect(() => {
    if (!prepare) return;
    let active = true;
    const preparedRun = prepareDiagramHazards(run);
    preparedRun.promise.then(data => {
      if (active) setPrepared({run,data});
    }).catch(() => {
      if (active) setPrepared({run,error:true});
    });
    return () => { active = false; preparedRun.release(); };
  },[run,prepare]);
  const current = prepared?.run === run ? prepared : null;
  const needsScopedRead = current?.data?.safety === null && targets.length > 0;
  const [fallback,setFallback] = useState(null);
  useEffect(() => {
    if (!run || !needsScopedRead) return;
    const controller = new AbortController();
    requestHazardRows(run,{operation:'diagramSafety',targets,signal:controller.signal}).then(levels => {
      if (!controller.signal.aborted) setFallback({run,targets,ids:new Map(levels)});
    }).catch(() => {
      if (!controller.signal.aborted) setFallback({run,targets,ids:empty,error:true});
    });
    return () => controller.abort();
  },[run,targets,needsScopedRead]);

  const ids = useMemo(() => {
    if (!current?.data) return empty;
    const {safety,levels} = current.data;
    return safety ? levelsForDiagramTargets(safety,targets) : new Map(levels || current.data);
  },[current,targets]);
  if (!run) return local;
  if (!prepare) return {ids:empty};
  const scoped = fallback?.run === run && fallback.targets === targets ? fallback : null;
  return {
    ids: needsScopedRead ? scoped?.ids || empty : ids,
    index: current?.data?.index,
    loading: !current || (needsScopedRead && !scoped),
    preparingIndex: !current,
    error: current?.error || scoped?.error,
  };
}
