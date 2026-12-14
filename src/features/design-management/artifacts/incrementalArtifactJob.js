import { sameEvidence } from './sameEvidence';

// Exact source comparisons, not labels or a matching ID, decide reuse. Additions
// may introduce obligations into any section, so invalidate conservatively.
export function reconcileArtifactJob(fresh, previous, { force = false } = {}) {
  if (!previous) return fresh;
  const old = new Map((previous.sources.entries || []).map(entry => [entry.id, entry]));
  const current = new Map((fresh.sources.entries || []).map(entry => [entry.id, entry]));
  const added = [...current.keys()].filter(id => !old.has(id));
  const removed = [...old.keys()].filter(id => !current.has(id));
  const modified = [...current.keys()].filter(id => old.has(id) && !sameEvidence(old.get(id), current.get(id)));
  const changed = new Set([...removed, ...modified]);
  const baseline = { ...previous.previousSections, ...previous.sections };
  const all = force || previous.baseRevision !== fresh.baseRevision || added.length > 0 ||
    (!changed.size && previous.sources.hash !== fresh.sources.hash);
  const impacted = objects => all || objects.some(object => object.kind !== 'section' &&
    (object.kind === 'gap' || !object.sourceIds?.length || object.sourceIds.some(id => changed.has(id))));
  const same = !all && !changed.size;
  if (same) return { ...fresh, ...previous, token: fresh.token, version: fresh.version, sources: fresh.sources, baseRevision: fresh.baseRevision, error: null };
  const sections = Object.fromEntries(Object.entries(previous.sections || {}).filter(([, objects]) => !impacted(objects)));
  const summaries = Object.fromEntries(Object.entries(previous.architectureSummaries || {}).filter(([id]) => current.has(id) && !changed.has(id)));
  return { ...fresh, sections, previousSections: baseline, architectureSummaries: summaries,
    sourceChanges: { added, modified, removed, reusedSections: Object.keys(sections), impactedSections: Object.keys(baseline).filter(id => !sections[id]) } };
}

export function priorArtifactJob(record) {
  if (record.job) return record.job;
  if (!record.revision) return null;
  const sections = {};
  for (const object of record.revision.objects || []) {
    if (object.sectionId) (sections[object.sectionId] ||= []).push(object);
  }
  return { sources: record.revision.sources, sections, baseRevision: record.meta.revision, state: 'ready' };
}
