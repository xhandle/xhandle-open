import { architectureScopeKey } from '../../components/architectureSceneScope';

export function csciMappingLabel(key) {
  try {
    const parts = JSON.parse(key);
    return Array.isArray(parts) && parts.length === 2 && parts.every(value => typeof value === 'string' && value.trim())
      ? parts.join(' / ') : '';
  } catch { return ''; }
}

export function requirementCsciKeys(row = {}) {
  const refs = Array.isArray(row.sourceArchitectureRefs) ? row.sourceArchitectureRefs : [];
  const keys = Array.isArray(row.csciKeys) ? row.csciKeys : refs
    .filter(ref => ref && ref.obligationRole !== 'context')
    .map(ref => (ref.mode === 'to' ? ref.toCsciKey : ref.fromCsciKey) ||
      (ref.csci && architectureScopeKey(ref)));
  return [...new Set(keys.filter(key => {
    const label = csciMappingLabel(key);
    return label && !label.endsWith(' / Unassigned CSCI');
  }))];
}

export function requirementCsciLabel(row) {
  return requirementCsciKeys(row).map(csciMappingLabel).join('; ') || 'Unallocated';
}
