import { architectureScopeKey } from '../../components/architectureSceneScope';

export const SAFETY_CSCI_COLUMN = 'CSCI Mapping';
export const SAFETY_OWNER_REFS_COLUMN = 'Responsible Endpoint References';
export const SAFETY_OWNER_NAMES_COLUMN = 'Responsible Functions';
export const safetyOwnerInstructions = 'For each software finding specify responsibleEndpoints as {sourceRowId, side} objects. Use only IDs in its sourceRowIds and side "from" (caller) or "to" (callee). Choose the internal functions that must implement the requirement. Select both only for a shared obligation. Keep other citations as evidence. Use [] for boundary or unresolved ownership.';

const normalize = value => String(value || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
export const isSoftwareSafetyDeviation = level => /^(?:software deviation|software interface refinement)$/i.test(normalize(level));
export const isSystemBoundarySafetyFinding = level => /^(?:system control action|boundary control action|boundary assumption)$/i.test(normalize(level));
export const isExplicitNonSoftwareAllocation = value =>
  /^(?:external\b|hardware$|system(?:[ -]level)?$|operator$|human$)/i.test(normalize(value));

function internalCsci(architecture) {
  const subsystem = normalize(architecture?.subsystem), csci = normalize(architecture?.csci);
  if (subsystem === 'external' || !csci || ['unassigned csci', 'external interfaces'].includes(csci)) return '';
  return architectureScopeKey(architecture);
}

export function safetyEndpoint(row, side) {
  if (!row) return null;
  const source = row.originalArchitectureRow || row;
  const endpoint = side === 'from'
    ? { key: internalCsci(source.fromArchitecture || source.architecture), functionName: source.from || source.fromFunction }
    : side === 'to' ? { key: internalCsci(source.toArchitecture), functionName: source.to || source.toFunction } : null;
  return endpoint?.key && endpoint.functionName ? endpoint : null;
}

export function resolveSafetyOwners(references, citedRows) {
  const owners = new Map();
  for (const { traceId, side } of references) {
    const endpoint = traceId && safetyEndpoint(citedRows.get(traceId), side);
    // A missing or ambiguous citation cannot silently drop one owner from a shared obligation.
    if (!endpoint) return [];
    owners.set(JSON.stringify([traceId, side]), { traceId, side, ...endpoint });
  }
  return [...owners.values()];
}

export function parseSafetyOwnerReferences(value) {
  if (!value) return undefined;
  try {
    const references = JSON.parse(value);
    if (Array.isArray(references) && references.every(ref => typeof ref?.traceId === 'string' && ref.traceId &&
      ['from', 'to'].includes(ref.side))) return references;
  } catch {
    // Invalid saved references leave the finding unallocated.
  }
  return [];
}

export function citedSafetyCsciAllocation({ analysisLevel, allocation, sources, complete, savedLabel }) {
  if (isSystemBoundarySafetyFinding(analysisLevel) || isExplicitNonSoftwareAllocation(allocation) || !complete) return '';
  const candidates = sources.flatMap(row => [safetyEndpoint(row, 'from'), safetyEndpoint(row, 'to')].filter(Boolean));
  const scoped = new Set(candidates.map(endpoint => endpoint.key));
  const requested = normalize(allocation);
  const saved = normalize(savedLabel);
  const named = new Set(candidates.filter(({ key, functionName }) => {
    const [subsystem, csci] = JSON.parse(key);
    return requested && [functionName, csci, `${subsystem} / ${csci}`].some(name => normalize(name) === requested);
  }).map(({ key }) => key));
  if (named.size === 1) return named.values().next().value;
  if (named.size > 1) return '';
  if (saved) {
    const matches = [...scoped].filter(key => normalize(JSON.parse(key).join(' / ')) === saved);
    if (matches.length === 1) return matches[0];
  }
  // A software deviation can use the sole internal CSCI in confirmed evidence.
  // A cross-component exchange alone does not identify the responsible owner.
  return isSoftwareSafetyDeviation(analysisLevel) && scoped.size === 1 ? scoped.values().next().value : '';
}
