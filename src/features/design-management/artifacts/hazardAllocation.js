// Project analyses qualify both trace and CSCI keys with the repository ID.
// Match exact saved identities, never function labels or CSV row positions.
export function analysisScopes(repoId, scopes) {
  const id = String(repoId || '');
  if (id === 'project-hazard:all') return scopes;
  if (!id.startsWith('project-hazard:[')) return scopes.filter(s => s.aliases.includes(id));
  try {
    const keys = new Set(JSON.parse(id.slice('project-hazard:'.length)));
    return scopes.filter(s => s.source.csciKeys.some(key => s.aliases.some(repo => keys.has(JSON.stringify([repo, key])))));
  } catch { return []; }
}

export function traceAllocation(cells, scopes, projectWide) {
  const direct = cells['Trace ID'] || cells['Functional Trace ID'] || cells['Functional Row ID'] || cells.functionalTraceId || cells.sourceTraceId;
  const ids = [direct, ...String(cells['Source Trace IDs'] || '').split(/;\s*/)].filter(Boolean);
  let known = false, foreign = false;
  for (const value of ids) {
    let trace = String(value).trim(), candidates = scopes;
    if (projectWide) {
      let pair;
      try { pair = JSON.parse(trace); } catch { continue; }
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      candidates = scopes.filter(s => s.aliases.includes(String(pair[0])));
      if (!candidates.length) { foreign = true; continue; }
      trace = String(pair[1]);
    }
    if (candidates.some(s => s.selected.has(trace))) return 'selected';
    if (candidates.some(s => s.all.has(trace))) known = true;
  }
  return known || foreign ? 'other' : 'unresolved';
}
