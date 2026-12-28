import { stableJson } from '../code-architecture-context/codeAnalysisRun';
import { ARTIFACT_KINDS } from '../code-architecture-assurance/artifactDefinitions';
import { parentIdsFromRow } from '../code-architecture-assurance/artifactUtils';

const generated = row => Boolean(row.engineeringObligation || /derived|generated/i.test(row.source || ''));
const parentsOf = row => parentIdsFromRow(row, 'parentSwRequirement', 'software-requirement');
const owner = row => row.source === 'hazard-derived'
  ? stableJson(['hazard', row.operationalContextId, row.sourceTraceId, row.requirementText, row.parentHazard, row.linkedVerification])
  : row.engineeringObligation?.identity;
const stableFields = ({ id, internalId, approvedAt, updatedAt, linkedTests, ...value }) => stableJson(value);

export function assuranceRequirementSequence(scope, kind, storage = localStorage) {
  const key = `xhandle:continuous-assurance:requirement-sequence:${scope}:${kind}`;
  return {
    start: Number(storage.getItem(key)) || 0,
    save: sequence => storage.setItem(key, String(sequence)),
  };
}

// Preserve unaffected rows verbatim. Reserve all earlier IDs, including
// removed ones, so an existing link cannot silently point to a new obligation.
export function reconcileAssuranceRequirements(kind, next, previous, savings = [], allocation = {}) {
  const saved = new Map(previous.filter(row => !generated(row)).map(row => [row.id, row]));
  for (const row of savings) saved.set(row.id, row);
  const byOwner = new Map();
  const usedIds = new Set(previous.map(row => row.id));
  for (const row of previous) {
    const identity = owner(row);
    if (identity && !saved.has(row.id)) byOwner.set(identity, byOwner.has(identity) ? null : row);
  }
  const prefix = kind === ARTIFACT_KINDS.SOFTWARE ? 'SWR' : 'SYS';
  const numeric = new RegExp(`^${prefix}-(\\d+)$`);
  let sequence = previous.reduce((max, row) => {
    const value = Number(numeric.exec(row.id)?.[1]);
    return Number.isSafeInteger(value) ? Math.max(max, value) : max;
  }, allocation.start || 0);
  const added = [];
  for (const row of next) {
    const prior = byOwner.get(owner(row));
    if (prior && !saved.has(prior.id)) {
      if (stableFields(row) === stableFields(prior)) {
        saved.set(prior.id, prior);
        continue;
      }
      // Hazard publications advance their source pointer even when the
      // constraint survives. Preserve its display ID and user-authored tests.
      if (row.source === 'hazard-derived' &&
          stableJson(row.csciKeys || []) === stableJson(prior.csciKeys || [])) {
        saved.set(prior.id, { ...row, id: prior.id, internalId: prior.internalId, linkedTests: prior.linkedTests || row.linkedTests });
        continue;
      }
    }
    let id;
    do { id = `${prefix}-${String(++sequence).padStart(3, '0')}`; } while (usedIds.has(id));
    usedIds.add(id);
    added.push({ ...row, id });
  }
  allocation.save?.(sequence);
  return [...previous.filter(row => saved.has(row.id)).map(row => saved.get(row.id)), ...added];
}

export function planAssuranceSystemRequirements(software, previous) {
  const parents = new Map(software.map(row => [row.id, row]));
  const groups = previous.filter(generated).map(row => ({
    row, ids: parentsOf(row),
    revisions: new Map((row.obligationEvidence || []).filter(link => link.type === 'parent' && link.role === 'supports')
      .map(link => [link.sourceId, link.revision])),
  }));
  if (groups.some(group => !group.ids.length)) {
    return { inputs: software, retained: previous.filter(row => !generated(row)) };
  }
  const unaffected = new Set();
  const dependents = new Map();
  const dirty = [];
  for (const group of groups) {
    if (group.ids.every(id => parents.has(id) && group.revisions.has(id) &&
        group.revisions.get(id) === (parents.get(id).updatedAt || ''))) {
      unaffected.add(group);
    } else dirty.push(group);
    for (const id of group.ids) {
      if (!dependents.has(id)) dependents.set(id, []);
      dependents.get(id).push(group);
    }
  }
  const changed = new Set(software.map(row => row.id).filter(id => !dependents.has(id)));
  for (const group of dirty) {
    for (const id of group.ids) {
      if (changed.has(id)) continue;
      changed.add(id);
      for (const dependent of dependents.get(id)) if (unaffected.delete(dependent)) dirty.push(dependent);
    }
  }
  return {
    inputs: software.filter(row => changed.has(row.id)),
    retained: [...previous.filter(row => !generated(row)), ...[...unaffected].map(group => group.row)],
  };
}
