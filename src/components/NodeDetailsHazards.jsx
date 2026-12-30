import React, {useEffect, useMemo, useState} from 'react';
import {createHazardAnalysisGroupReader, createHazardAssociationMatcher} from '../features/code-architecture-hazard-analysis/hazardAssociationMatcher';
import {
  DIAGRAM_HAZARD_PAGE_SIZE as pageSize, diagramHazardIndices, hazardCardColumns, hazardCardTitle,
} from '../features/code-architecture-hazard-analysis/diagramHazardIndex';
import requestHazardRows from '../features/code-architecture-hazard-analysis/requestHazardRows';
import {NodeDetailCard, NodeDetailFields, NodeDetailList, NodeDetailSection} from './NodeDetailSections';

const muted = {fontSize: 13, color: 'var(--muted)'};
const groupLabels = {hazards: 'Associated Hazard Analysis', 'mission-reliability': 'Mission/Reliability'};

function HazardCard({headers, cells, title, sourceIndex, onOpenHazardRow, detailsError}) {
  const label = cells ? hazardCardTitle(cells, hazardCardColumns(headers), sourceIndex) : title;
  return (
    <NodeDetailCard title={label} onOpenRow={onOpenHazardRow ? () => onOpenHazardRow(sourceIndex) : undefined}>
      {() => cells ? <NodeDetailFields fields={headers.slice(0, 6).map((header, column) => [
        header || `Column ${column + 1}`, String(cells[column] ?? ''),
      ])} /> : <div role="status" style={{...muted,padding:'0 10px 10px'}}>{detailsError || 'Preparing finding details…'}</div>}
    </NodeDetailCard>
  );
}

function HazardSection({group, target, summary, run, indices, associationIndex, preparingIndex, onOpenHazardRow}) {
  const [lookup, setLookup] = useState(null);
  const [request, setRequest] = useState(null);
  const [pageState, setPageState] = useState(null);
  const [errorState, setErrorState] = useState(null);
  const currentLookup = lookup?.target === target && lookup.run === run ? lookup : null;
  const source = indices ?? currentLookup;
  const total = indices?.length ?? currentLookup?.total;
  const offset = request?.source === source ? request.offset : 0;

  // Older or very large analyses can exceed the diagram index budget. Start
  // their saved query as soon as Node Details opens, before either disclosure.
  useEffect(() => {
    if (!run || indices || preparingIndex || currentLookup) return;
    const controller = new AbortController();
    requestHazardRows(run, {operation: 'query', target, analysisGroup: group, signal: controller.signal})
      .then(result => {
        if (!controller.signal.aborted) setLookup({run, target, ...result});
      })
      .catch(error => {
        if (!controller.signal.aborted) setErrorState({run, target, message: error.message});
      });
    return () => controller.abort();
  }, [indices, preparingIndex, run, target, group, currentLookup]);

  const cachedPage = useMemo(() => {
    if (!indices?.length) return null;
    const rowIndices = indices.slice(offset, offset + pageSize);
    const nextOffset = offset + rowIndices.length;
    if (!run) return {headers: summary[0], rows: rowIndices.map(i => summary[i + 1]), rowIndices, nextOffset};
    const previews = associationIndex?.previews;
    if (offset === 0 && previews && rowIndices.every(i => previews.has(i))) {
      return {headers: associationIndex.headers, rows: rowIndices.map(i => previews.get(i)), rowIndices, nextOffset};
    }
    return null;
  }, [indices, offset, run, summary, associationIndex]);

  const savedPage = pageState?.source === source && pageState.run === run && pageState.offset === offset ? pageState.page : null;
  const page = cachedPage || savedPage;
  const visiblePage = useMemo(() => {
    if (page || !run || offset !== 0 || !indices?.length || !associationIndex?.titles) return page;
    const rowIndices = indices.slice(0, pageSize);
    const titles = rowIndices.map(index => associationIndex.titles.get(index));
    return titles.every(Boolean) ? {titles, rowIndices, nextOffset: rowIndices.length} : null;
  }, [page, run, offset, indices, associationIndex]);
  useEffect(() => {
    if (!run || !source || !total || page) return;
    const controller = new AbortController();
    const read = indices
      ? {indices: indices.slice(offset, offset + pageSize), offset: 0}
      : {indices: currentLookup.indices, offset};
    requestHazardRows(run, {...read, limit: pageSize, signal: controller.signal})
      .then(result => {
        if (!controller.signal.aborted) {
          setPageState({source, run, offset, page: {...result, nextOffset: offset + result.rows.length}});
        }
      })
      .catch(error => {
        if (!controller.signal.aborted) setErrorState({run, target, source, offset, message: error.message});
      });
    return () => controller.abort();
  }, [run, source, total, page, indices, currentLookup, offset, target]);

  const error = errorState?.target === target && errorState.run === run && (
    errorState.offset === undefined ? !source && !preparingIndex
      : errorState.source === source && errorState.offset === offset && !page
  ) ? errorState.message : '';
  const selection = target.type === 'architectureBox' ? 'architecture box' : target.type;
  const changePage = nextOffset => setRequest({source, offset: nextOffset});
  const label = groupLabels[group];

  return (
    <NodeDetailSection label={label} count={total}>
      {() => error && !visiblePage ? <div role="status" style={muted}>{error}</div>
        : !run && !indices ? <div style={muted}>No hazard analysis loaded for this selection.</div>
        : total === 0 ? <div style={muted}>No {group === 'mission-reliability' ? 'mission/reliability' : 'hazard analysis'} rows are linked to this {selection}.</div>
        : !visiblePage ? <div role="status" style={muted}>Preparing linked {group === 'hazards' ? 'hazards' : 'mission/reliability findings'}…</div>
        : <>
          <NodeDetailList>
            {visiblePage.rowIndices.map((sourceIndex, index) => (
              <HazardCard key={sourceIndex} headers={visiblePage.headers} cells={visiblePage.rows?.[index]}
                title={visiblePage.titles?.[index]} sourceIndex={sourceIndex} onOpenHazardRow={onOpenHazardRow} detailsError={error}/>
            ))}
          </NodeDetailList>
          {(offset > 0 || visiblePage.nextOffset < total) && (
            <div role="status" style={{display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 8, fontSize: 12, color: 'var(--muted)'}}>
              <span>{offset + 1}–{visiblePage.nextOffset} of {total} results</span>
              {offset > 0 && <button type="button" onClick={() => changePage(0)}>First page</button>}
              {visiblePage.nextOffset < total && <button type="button" onClick={() => changePage(visiblePage.nextOffset)}>Next page</button>}
            </div>
          )}
        </>}
    </NodeDetailSection>
  );
}

export default function NodeDetailsHazards({target, summary, run, associationIndex, preparingIndex, onOpenHazardRow}) {
  const indices = useMemo(() => {
    if (!target) return null;
    if (associationIndex) return diagramHazardIndices(associationIndex, target);
    if (run || !summary?.[0]) return null;
    const headers = summary[0];
    const matches = createHazardAssociationMatcher(headers, target);
    const groupFor = createHazardAnalysisGroupReader(headers);
    const groups = {hazards: [], 'mission-reliability': []};
    for (let i = 1; i < summary.length; i++) {
      const cells = summary[i];
      if (!Array.isArray(cells)) continue;
      const group = groupFor(cells);
      if (group && matches(cells)) groups[group].push(i - 1);
    }
    return groups;
  }, [target, associationIndex, run, summary]);
  if (!target) return null;
  return (
    <section aria-label="Linked hazard analyses">
      {Object.keys(groupLabels).map(group => <HazardSection key={group} group={group} target={target} summary={summary}
        run={run} indices={indices?.[group]} associationIndex={associationIndex} preparingIndex={preparingIndex}
        onOpenHazardRow={onOpenHazardRow}/>)}
    </section>
  );
}
