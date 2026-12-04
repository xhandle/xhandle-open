import { architectureRowScopes } from '../../components/architectureSceneScope';
import { adoptProjectFunctionalRows, buildFunctionalModelRows, functionalModelIsReady } from '../code-architecture-context/functionalModel';

const qualify = (source, value) => JSON.stringify([source, String(value)]);
export function projectHazardScopeId(mode, selected = []) {
  return `project-hazard:${mode === 'entire' ? 'all' : JSON.stringify([...new Set(selected)].sort())}`;
}
const check = signal => { if (signal?.aborted) throw new DOMException('Loading project architecture cancelled.', 'AbortError'); };

// Project each saved source separately: identical paths, symbols and function
// IDs in separate repositories must never merge into one functional model.
export async function prepareProjectHazardSources(sources, {signal} = {}) {
  const rows = [], groups = new Map(), issues = [];
  let functional = true;
  for (const source of sources) {
    check(signal);
    const evidenceMeta = Object.fromEntries(Object.entries(source.repoMeta).filter(([key]) => !['analysisContext','operationalContext','contextSources'].includes(key)));
    const ready = functionalModelIsReady(source.rows);
    if (source.error || (!ready && source.rows.some(row => row.functionalAbstraction))) {
      issues.push({sourceId:source.id, message:source.error || `Update the Functional model for ${source.label} before analyzing this source.`});
    }
    const projected = ready ? buildFunctionalModelRows(source.rows) : source.rows;
    if (projected.length && !ready) functional = false;
    for (let index = 0; index < projected.length; index++) {
      check(signal);
      const original = projected[index];
      const scopes = architectureRowScopes(original).map(scope => ({...scope, key:qualify(source.id, scope.key)}));
      for (const scope of scopes) {
        const existing = groups.get(scope.key);
        if (existing) existing.count++;
        else groups.set(scope.key, {...scope, sourceId:source.id, sourceLabel:source.label, count:1});
      }
      const row = {...original, rowRef:qualify(source.id, original.rowRef ?? index + 1),
        traceId:qualify(source.id, original.traceId || index + 1),
        projectHazardSource:{id:source.id, functional:ready, repoMeta:evidenceMeta, traceId:original.traceId, rowRef:original.rowRef, scopes:scopes.map(scope => scope.key)}};
      for (const side of ['from','to']) row[`${side}NodeId`] = qualify(source.id, original[`${side}NodeId`] || JSON.stringify([original[`${side}File`], original[side]]));
      row.edgeId = qualify(source.id, original.edgeId || original.traceId || index + 1);
      rows.push(row);
      if ((index + 1) % 1024 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  check(signal);
  return {rows:functional ? adoptProjectFunctionalRows(rows) : rows, functional, issues,
    groups:[...groups.values()].sort((a,b) => `${a.sourceLabel} ${a.label}`.localeCompare(`${b.sourceLabel} ${b.label}`)),
    sources:sources.map(({id,label,rows:sourceRows}) => ({id,label,rowCount:sourceRows.length})),
    context:{
      operationalContext:sources.filter(source => source.repoMeta.operationalContext).map(source => `${source.label}: ${source.repoMeta.operationalContext}`).join('\n\n'),
      analysisContext:{text:sources.filter(source => source.repoMeta.analysisContext?.text).map(source => `${source.label}: ${source.repoMeta.analysisContext.text}`).join('\n\n'),
        files:sources.flatMap(source => (source.repoMeta.analysisContext?.files || []).map(file => ({...file, sourceConnectionId:source.id, sourceLabel:source.label})))},
    }};
}

export function selectProjectHazardRows(model, mode, selected = []) {
  if (!model) return [];
  if (mode === 'entire') return model.rows;
  const keys = new Set(selected);
  // Include each boundary interaction once, with both endpoint allocations and
  // complete evidence; selecting two connected CSCIs must not duplicate it.
  const rows = model.rows.filter(row => row.projectHazardSource.scopes.some(key => keys.has(key)));
  return rows.length && rows.every(row => row.projectHazardSource.functional) ? adoptProjectFunctionalRows(rows) : rows;
}
