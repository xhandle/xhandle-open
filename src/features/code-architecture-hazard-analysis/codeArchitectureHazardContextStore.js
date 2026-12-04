import { normalizeHazardOperationalContexts } from "../project-hazard-analysis/hazardOperationalContexts";

const LEGACY_PREFIX = "xhandle:code-architecture-hazard-contexts:v1";
const STORAGE_PREFIX = "xhandle:code-architecture-hazard-contexts:v2";
export const HAZARD_CONTEXT_CATALOG_CHANGED = 'xhandle:hazard-context-catalog-changed';
function storageKey(projectId = "") {
  return `${STORAGE_PREFIX}:${encodeURIComponent(String(projectId || "default"))}`;
}

function parseCatalog(value) {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) throw new Error('Invalid catalog');
    return normalizeHazardOperationalContexts(parsed);
  } catch { throw new Error('A saved scenario catalog could not be read. Restore it before changing project scenarios.'); }
}

// Read old repository catalogs without deleting them. Conflicting IDs retain
// both scenarios with stable IDs; a saved project catalog is authoritative.
export function loadCodeArchitectureHazardContexts({ projectId = "" } = {}) {
  if (typeof localStorage === "undefined") return [];
  const saved = localStorage.getItem(storageKey(projectId));
  if (saved !== null) return parseCatalog(saved);
  const prefix = `${LEGACY_PREFIX}:${encodeURIComponent(String(projectId || 'default'))}:`;
  const keys = Object.keys(localStorage).filter(key => key.startsWith(prefix)).sort();
  const contexts = [], byId = new Map();
  for (const key of keys) {
    let legacy;
    try { legacy = parseCatalog(localStorage.getItem(key) || '[]'); }
    catch { throw new Error('A saved scenario catalog could not be read. Restore it before changing project scenarios.'); }
    for (const context of legacy) {
      const prior = byId.get(context.id);
      if (prior && JSON.stringify(prior) === JSON.stringify(context)) continue;
      let id = context.id;
      if (prior) {
        const base = `${context.id}:source:${key.slice(prefix.length)}`;
        id = base;let suffix = 1;
        while (byId.has(id)) id = `${base}:${suffix++}`;
      }
      const item = {...context, id};contexts.push(item);byId.set(id, item);
    }
  }
  return contexts;
}

export function saveCodeArchitectureHazardContexts({ projectId = "", contexts = [] } = {}) {
  const normalized = normalizeHazardOperationalContexts(contexts);
  if (typeof localStorage === "undefined") return normalized;
  localStorage.setItem(storageKey(projectId), JSON.stringify(normalized));
  try {
    const detail = { key: storageKey(projectId), projectId };
    window.dispatchEvent(new CustomEvent("xhandle:data-changed", {detail}));
    window.dispatchEvent(new CustomEvent(HAZARD_CONTEXT_CATALOG_CHANGED, {detail}));
  } catch {}
  return normalized;
}

export function clearCodeArchitectureHazardContexts({ projectId = "" } = {}) {
  // An explicit empty catalog prevents legacy scenarios from reappearing.
  saveCodeArchitectureHazardContexts({projectId, contexts: []});
}
export { storageKey as codeArchitectureHazardContextStorageKey };

// Recover cleared scenarios without overwriting edits made elsewhere in the project.
export function mergeRecoveredProjectScenarios(current, recovered) {
  const result = normalizeHazardOperationalContexts(current);
  for (const context of normalizeHazardOperationalContexts(recovered)) {
    const same = item => ['scenario','mode','conditions','assumptions'].every(key => item[key] === context[key]);
    if (result.some(same)) continue;
    let id = context.id, suffix = 1;
    while (result.some(item => item.id === id)) id = `${context.id}:recovered:${suffix++}`;
    result.push({...context, id});
  }
  return result;
}
