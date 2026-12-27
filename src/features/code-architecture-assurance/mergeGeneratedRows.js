import { ARTIFACT_DEFINITIONS, ARTIFACT_KINDS } from './artifactDefinitions';
import { cellText, makeId } from './artifactUtils';

export function mergeGeneratedRows(nextRows, existingRows, kind) {
  const byTrace = new Map();
  const internalPrefix = ARTIFACT_DEFINITIONS[kind]?.internalPrefix || "artifact";
  const keyFor = (value) => {
    const text = cellText(value);
    return text ? text : "";
  };
  const rowKeys = (row = {}) => {
    if (row.engineeringObligation?.identity) return [`obligation:${row.engineeringObligation.identity}`];
    const keys = kind === ARTIFACT_KINDS.SOFTWARE
      ? [row.id, row.hazardSummaryRef]
      : [
      row.id,
      row.sourceTraceId,
      row.parentSwRequirement,
      row.parentSystemRequirement,
      row.parentRequirement,
    ];
    return keys.map(keyFor).filter(Boolean);
  };
  existingRows.forEach((row) => {
    rowKeys(row).forEach((key) => {
      if (!byTrace.has(key)) byTrace.set(key, row);
    });
  });
  const usedRowIdentities = new Set();
  const matchedExistingKeys = new Set();
  return nextRows.map((row) => {
    const keys = rowKeys(row);
    const existingKey = keys.find((key) => byTrace.has(key) && !matchedExistingKeys.has(key));
    const existing = existingKey ? byTrace.get(existingKey) : null;
    if (existingKey) {
      rowKeys(existing).forEach((key) => matchedExistingKeys.add(key));
    }
    if (existing && row.engineeringObligation) {
      return row.requirementText === existing.requirementText && row.description === existing.description
        ? { ...row, internalId: existing.internalId || row.internalId }
        : row;
    }
    if (!existing) {
      const rowIdentity = cellText(row.internalId || row.id);
      const internalId = !rowIdentity || usedRowIdentities.has(rowIdentity)
        ? makeId(internalPrefix)
        : row.internalId;
      usedRowIdentities.add(cellText(internalId || row.id));
      return { ...row, internalId };
    }
    const merged = { ...row };
    Object.entries(existing).forEach(([key, value]) => {
      if (!cellText(merged[key]) && cellText(value)) merged[key] = value;
    });
    const existingIdentity = cellText(existing.internalId || existing.id);
    const rowIdentity = cellText(row.internalId || row.id);
    const internalId = existingIdentity && !usedRowIdentities.has(existingIdentity)
      ? existing.internalId
      : (rowIdentity && !usedRowIdentities.has(rowIdentity) ? row.internalId : makeId(internalPrefix));
    usedRowIdentities.add(cellText(internalId || row.id || existing.id));
    return {
      ...merged,
      id: row.id || existing.id,
      internalId,
      traceLinks: Array.isArray(row.traceLinks) && row.traceLinks.length ? row.traceLinks : existing.traceLinks,
      sourceArchitectureRefs: Array.isArray(row.sourceArchitectureRefs) && row.sourceArchitectureRefs.length
        ? row.sourceArchitectureRefs
        : existing.sourceArchitectureRefs,
      source: row.source || existing.source || merged.source,
      updatedAt: existing.updatedAt || row.updatedAt,
    };
  });
}
