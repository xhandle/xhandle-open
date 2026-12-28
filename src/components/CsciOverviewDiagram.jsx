import React, {useEffect,useMemo} from 'react';
import ProjectDiagram from './LiteSummaryDiagramReactFlow';

import useDiagramSafety from './useDiagramSafety';
import {diagramTargets} from './diagramSafety';
import {architectureEndpointResolver,architectureScopeKey} from './architectureSceneScope';
import { csciOverviewGraph, csciOverviewStorageKey } from './csciOverview';

const emptyRows=[];
function overviewTargets(rows,sourceId) {
  const resolve=architectureEndpointResolver(rows);
  return diagramTargets(rows,sourceId,(row,side)=>'n:'+architectureScopeKey(resolve(row,side)));
}

export default function CsciOverviewDiagram({groups, allGroups = groups, interfaces, choose, storageKey,
  rows=emptyRows,hazardSourceId,hazardSummary,hazardRunDescriptor,onRequestHazardDetails}) {
  useEffect(()=>{
    if (!hazardSummary && !hazardRunDescriptor) onRequestHazardDetails?.();
  },[hazardSummary,hazardRunDescriptor,onRequestHazardDetails]);
  const safety=useDiagramSafety(rows,hazardSourceId,hazardSummary,hazardRunDescriptor,overviewTargets);
  const model = useMemo(() => csciOverviewGraph(groups, allGroups, interfaces), [groups, allGroups, interfaces]);
  const layoutKey = csciOverviewStorageKey(storageKey, groups[0]?.key);
  useEffect(() => {
    if (safety.loading || safety.error) return;
    try {
      const highlights = [...safety.ids].filter(([id]) => Object.hasOwn(model.labels, id));
      if (highlights.length) localStorage.setItem(layoutKey + ':safety-highlights:v1', JSON.stringify(highlights));
      else if (hazardSummary || hazardRunDescriptor) localStorage.removeItem(layoutKey + ':safety-highlights:v1');
    } catch { /* The diagram does not require browser storage to render. */ }
  }, [layoutKey, model, safety.ids, safety.loading, safety.error, hazardSummary, hazardRunDescriptor]);
  return <>
    {groups.length > 0 && <span className="csci-overview-boundary">
      {interfaces.length === 0
        ? 'No interfaces between CSCIs are recorded.'
        : 'Arrows show exchanges between CSCIs.'}
      {model.boundary > 0 && ` ${model.boundary} off-page interface${model.boundary === 1 ? '' : 's'}.`}
      {' Select a CSCI to see its functions.'}
      {safety.loading ? <span role="status"> Loading safety links…</span>
        : safety.error ? <span role="status"> Safety links could not be loaded.</span>
        : safety.ids.size>0 && ' Red · Safety Critical   Orange · Safety Related   Yellow · Mission/Reliability'}
    </span>}
    <div className="csci-overview-graph" aria-label="CSCI interface diagram">
      <ProjectDiagram key={JSON.stringify([...model.visible])}
        rows={model.rows} nodeLabels={model.labels} safetyNodeIds={safety.ids} subsystemEndpoints
        storageKey={layoutKey}
        cleanOnceKey="initial-csci-overview-v1" layoutOnly
        onInspectElement={element => {
          if (element.type !== 'node' || !element.id.startsWith('n:')) return;
          const key = element.id.slice(2);
          if (model.visible.has(key)) choose(key);
        }}/>
    </div>
  </>;
}
