import {normalizeHazardOperationalContexts} from '../project-hazard-analysis/hazardOperationalContexts';
export const SCENARIO_CATALOG_KEY = 'xhandle:scenario-catalog:v1';
export const SCENARIO_CATALOG_CHANGED = 'xhandle:scenario-catalog-changed';
export const OPEN_SCENARIO_CATALOG = 'xhandle:open-scenario-catalog';
export const openScenarioCatalog = () => window.dispatchEvent(new Event(OPEN_SCENARIO_CATALOG));
const identity = item => JSON.stringify(['scenario','mode','conditions','assumptions'].map(key => String(item[key] || '').trim()));
export const latestScenario = record => record.versions[record.versions.length - 1];
export function readScenarioCatalog(storage = localStorage) {
  const raw = storage.getItem(SCENARIO_CATALOG_KEY);
  if (!raw) return {version:1, revision:0, records:[]};
  const value = JSON.parse(raw);
  if (value.version !== 1 || !Array.isArray(value.records) || value.records.some(record => !record.id || !record.versions?.length || record.versions.some(item => !item.scenario || !item.mode || !Number.isInteger(item.version)))) throw new Error('The scenario catalog could not be read. Restore a workspace backup before editing it.');
  return value;
}
function writeCatalog(value, storage) {
  storage.setItem(SCENARIO_CATALOG_KEY, JSON.stringify({...value, revision:value.revision + 1}));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(SCENARIO_CATALOG_CHANGED));
    window.dispatchEvent(new CustomEvent('xhandle:data-changed', {detail:{key:SCENARIO_CATALOG_KEY}}));
    window.dispatchEvent(new Event('xhandle:backup-data-changed'));
  }
}
const referenceIndexes = new WeakMap();
export function scenarioReferencesForContexts(contexts, catalog) {
  if (!catalog) { try { catalog = readScenarioCatalog(); } catch { return []; } }
  let index = referenceIndexes.get(catalog);
  if (!index) {
    index = new Map();
    for (const record of catalog.records) for (const version of [...record.versions].reverse()) {
      const key = identity(version);
      if (!index.has(key)) index.set(key, {scenarioId:record.id,version:version.version});
    }
    referenceIndexes.set(catalog,index);
  }
  return normalizeHazardOperationalContexts(contexts).flatMap(context => {
    const reference = index.get(identity(context));
    return reference ? [{...reference,contextId:context.id}] : [];
  });
}
export function scenarioVersion(reference, catalog = readScenarioCatalog()) {
  const record = catalog.records.find(item => item.id === reference.scenarioId);
  const version = record?.versions.find(item => item.version === reference.version);
  if (!version) throw new Error('A selected scenario version is unavailable. Restore the catalog or select an available scenario.');
  return {...version, id:record.id};
}
export function addCatalogScenarios(contexts, storage = localStorage) {
  const catalog = readScenarioCatalog(storage);
  const seen = new Set(catalog.records.flatMap(record => record.versions.map(identity)));
  let changed = false;
  for (const candidate of (Array.isArray(contexts) ? contexts : [])) {
    const context = normalizeHazardOperationalContexts([candidate])[0];
    if (!context) continue;
    if (seen.has(identity(context))) continue;
    const id = `scenario-${Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16)).join('-')}`;
    const {id:contextId, ...fields} = context;
    catalog.records.push({id, versions:[{...fields, version:1, updatedAt:new Date().toISOString()}]});
    seen.add(identity(context)); changed = true;
  }
  if (changed) writeCatalog(catalog, storage);
  return readScenarioCatalog(storage);
}
export function updateCatalogScenario(id, expectedVersion, context, storage = localStorage) {
  const catalog = readScenarioCatalog(storage), record = catalog.records.find(item => item.id === id);
  if (!record || latestScenario(record).version !== expectedVersion) throw new Error('This scenario changed in another window. Reopen it before editing.');
  const normalized = normalizeHazardOperationalContexts([context])[0];
  if (!normalized) throw new Error('A scenario and mode are required.');
  if (identity(latestScenario(record)) === identity(normalized)) return catalog;
  const {id:ignored, ...fields} = normalized;
  record.versions.push({...fields, version:expectedVersion + 1, updatedAt:new Date().toISOString()});
  writeCatalog(catalog, storage);return readScenarioCatalog(storage);
}
export function contextsForScenarioSelection(references, previous = [], catalog = readScenarioCatalog()) {
  const prior = scenarioReferencesForContexts(previous, catalog);
  const seen = new Set();
  const contextIds = new Set(previous.map(context => context.id));
  return references.map(reference => {
    if (seen.has(reference.scenarioId)) throw new Error('Select each scenario once.');
    seen.add(reference.scenarioId);
    const version = scenarioVersion(reference, catalog);
    const existing = prior.find(item => item.scenarioId === reference.scenarioId);
    let id = existing?.contextId || reference.scenarioId, suffix = 1;
    if (!existing) while (contextIds.has(id)) id = `${reference.scenarioId}:selected:${suffix++}`;
    contextIds.add(id);
    return {id,
      scenario:version.scenario, mode:version.mode, conditions:version.conditions || '', assumptions:version.assumptions || ''};
  });
}
export function scenarioEvidenceEntries(references = [], storage = localStorage) {
  if (!references.length) return [];
  const catalog = readScenarioCatalog(storage), seen = new Set();
  return references.map(reference => {
    if (seen.has(reference.scenarioId)) throw new Error('Duplicate scenario source.');
    seen.add(reference.scenarioId);
    const item = scenarioVersion(reference, catalog);
    return {id:`scenario:${item.id}:v${item.version}`, sourceType:'operational-scenario', scenarioId:item.id, scenarioVersion:item.version,
      title:`${item.scenario} · ${item.mode}`, text:[`Scenario: ${item.scenario}`, `Mode: ${item.mode}`, `Conditions: ${item.conditions || 'Not specified'}`, `Assumptions: ${item.assumptions || 'Not specified'}`].join('\n'),
      status:'User-selected operational scenario; not evidence of implemented behavior'};
  });
}
export function validateScenarioSources(references = []) {
  if (!Array.isArray(references) || references.length > 200 || references.some(item => !item || typeof item.scenarioId !== 'string' || !item.scenarioId || !Number.isInteger(item.version) || item.version < 1) || new Set(references.map(item=>item.scenarioId)).size !== references.length) throw new Error('Select up to 200 distinct, versioned scenario sources.');
}
export function scenarioCatalogSnapshot(references, storage = localStorage) {
  validateScenarioSources(references);
  const catalog=readScenarioCatalog(storage);
  references.forEach(reference=>scenarioVersion(reference,catalog));
  return JSON.stringify({version:1,revision:0,records:catalog.records.flatMap(record=>{
    const versions=record.versions.filter(item=>references.some(reference=>reference.scenarioId===record.id&&reference.version===item.version));
    return versions.length?[{id:record.id,versions}]:[];
  })});
}
