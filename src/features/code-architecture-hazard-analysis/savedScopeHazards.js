// Membership is based on saved source-qualified identities, never display names.
export function savedHazardCsciKeys(run, groups) {
  const scope = run.analysisScope;
  if (scope?.mode === 'selected') return scope.csciKeys || [];
  if (scope?.mode === 'entire') {
    const sources = new Set((scope.sources || []).map(source => source.id));
    return groups.filter(group => sources.has(group.sourceId)).map(group => group.key);
  }
  // Older project-scoped runs encode the explicit selection in their scope ID.
  if (String(run.repoId || '').startsWith('project-hazard:[')) {
    try { const keys = JSON.parse(run.repoId.slice('project-hazard:'.length)); return Array.isArray(keys) ? keys : []; } catch {}
  }
  return []; // A legacy source ID alone does not establish CSCI coverage.
}
export function savedHazardMethod(run) {
  return run.hazardMethod === 'STPA-Textbook' ? 'STPA' : run.hazardMethod || 'Unknown method';
}
export function savedHazardStatus(run) {
  return run.runState === 'complete' ? 'Complete' : run.runState ? 'Partial' : 'Saved run';
}
export function matchingScopeHazards(runs, scope) {
  const selected = new Set(scope.mode === 'entire' ? scope.groups.map(group => group.key) : scope.selected);
  return runs.filter(run => run.repoId === scope.id || savedHazardCsciKeys(run, scope.groups).some(key => selected.has(key)));
}
export function savedScopeLabel(run, groups) {
  if (run.analysisScope?.mode === 'entire') return 'Entire project (saved scope)';
  const keys = savedHazardCsciKeys(run, groups);
  const labels = new Map(groups.map(group => [group.key, group.label]));
  return keys.map(key => labels.get(key) || 'Unavailable CSCI').join(', ') || 'Original source scope';
}
