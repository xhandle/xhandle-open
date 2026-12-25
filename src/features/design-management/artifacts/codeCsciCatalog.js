import { architectureRowScopes, scanArchitectureScopes } from '../../../components/architectureSceneScope';
import { openCbaIndexedDB, XHANDLE_IDB_CBA_STORE as store } from '../../code-architecture-assurance/codeArchitectureStorage';
import { isExcludedArchitectureRelationship } from '../../code-architecture-context/architectureSourceScope';
import { functionalCatalogKey, functionalCatalogKeysReady } from '../../code-architecture-context/functionalModel';
import { readArchitectureHazardSummary } from '../../code-architecture-hazard-analysis/architectureHazardCatalog';
import { isChunkedRecord, iterateRecordFields, putRawRecord, rawRecord } from '../../code-architecture-storage/chunkedRecord';

const allocation = ['subsystem', 'csci'];
const endpoint = ['id', 'label', ['architecture', allocation]];
const scopeFields = [
  'from', 'to', 'fromFunction', 'toFunction', 'fromFile', 'toFile',
  ['lineage', ['status', 'scope']], ['architecture', allocation], ['fromArchitecture', allocation], ['toArchitecture', allocation],
  ['grounding', ['currentFile']], ['relationshipEvidence', ['fromFile', 'toFile']], ['functionalModel', []],
  ['functionalAbstraction', ['version', 'inputKey', 'modelKey', ['source', endpoint], ['target', endpoint],
    'action', 'kind', 'significance', ['importedSnapshot', []], 'importedTraceId']],
  'hazardAnalysisEligibility', 'hazardAnalysisEligibilitySource', 'lifecyclePhase',
];

const check = signal => {
  if (signal?.aborted) throw new DOMException('Loading architecture cancelled.', 'AbortError');
};

async function firstRecord(db, keys, options) {
  if (await rawRecord(db, store, keys[0] + ':storage-deleted', options)) return { deleted: true };
  for (const key of keys) {
    const record = await rawRecord(db, store, key, options);
    if (isChunkedRecord(record) || Array.isArray(record)) return { key, record };
  }
  return {};
}

function functionalGroups(rows) {
  const models = new Map(), groups = new Map();
  for (const row of rows) {
    const key = functionalCatalogKey(row);
    if (!models.has(key)) models.set(key, row.functionalAbstraction);
  }
  // Match the order and first representative of the full Functional projection.
  for (const key of [...models.keys()].sort((a, b) => a.localeCompare(b))) {
    const { source, target } = models.get(key);
    for (const scope of architectureRowScopes({
      from: source.label, to: target?.label || source.label,
      fromArchitecture: source.architecture, toArchitecture: target?.architecture || source.architecture,
    })) {
      const group = groups.get(scope.key);
      if (group) group.count++;
      else groups.set(scope.key, { ...scope, count: 1 });
    }
  }
  return [...groups.values()];
}

async function buildGroups(db, key, primary, record, options) {
  const metadata = [], current = [];
  for await (const batch of iterateRecordFields(db, store, record, scopeFields, { ...options, parallelRows: true })) {
    for (const row of batch) {
      metadata.push(row);
      if (isExcludedArchitectureRelationship(row)) continue;
      if (row.lineage?.scope && row.lineage.scope !== key && row.lineage.scope !== primary) {
        throw new Error('Saved architecture contains another repository’s elements.');
      }
      if (row.lineage?.status !== 'historical') current.push(row);
    }
    options.report('Reading saved CSCI allocations', metadata.length);
  }
  // The picker lists saved allocations. Artifact preparation verifies the
  // underlying evidence and confirms that the selected keys still resolve.
  const functional = !current.every(row => row.functionalModel) &&
    current.every(row => row.functionalAbstraction?.source) &&
    (functionalCatalogKeysReady(current) || functionalCatalogKeysReady(metadata));
  options.report('Grouping saved CSCI allocations', metadata.length);
  const groups = functional ? functionalGroups(current) : await scanArchitectureScopes(current, options);
  check(options.signal);
  return groups;
}

export async function readArtifactCsciGroups(keys, { signal, onProgress } = {}) {
  check(signal);
  if (typeof indexedDB === 'undefined') throw new Error('Saved architecture storage is unavailable.');
  let last = -Infinity;
  const options = { signal, report(stage, count) {
    if (performance.now() - last < 250) return;
    last = performance.now();
    onProgress?.({ stage, ...(count === undefined ? {} : { progressLabel: `${count} relationships checked` }) });
  } };
  options.report('Opening saved architecture');
  const db = await openCbaIndexedDB({ signal });
  try {
    // A save can change the winning alias while the catalog is being prepared.
    // Retry on the new revision before returning any labels to the picker.
    for (let attempt = 0; attempt < 3; attempt++) {
      const { key, record, deleted } = await firstRecord(db, keys, options);
      if (deleted) return [];
      if (!record) throw new Error('This repository needs a saved architecture before you can select CSCIs. Save its architecture in Code-Based Architecture or choose a different source with saved architecture.');
      // IndexedDB must deserialize old single-value saves once. Do not rewrite
      // them or cache labels without an immutable revision identity.
      if (!isChunkedRecord(record)) return await buildGroups(db, key, keys[0], record, options);
      const cacheKey = key + ':artifact-csci-summary:v1';
      const saved = await rawRecord(db, store, cacheKey, options);
      let groups = saved?.root === record.root && saved.primary === keys[0] && Array.isArray(saved.groups) ? saved.groups : null;
      if (!groups) {
        const outline = await readArchitectureHazardSummary(db, store, key, record, options).catch(() => null);
        check(signal);
        if (outline?.artifactScopeVersion === 1) groups = outline.groups;
        else {
          groups = await buildGroups(db, key, keys[0], record, options);
          try { await putRawRecord(db, store, cacheKey, { root: record.root, primary: keys[0], groups }); }
          catch { check(signal); } // A quota or cache write failure must allow the lookup to succeed.
        }
      }
      const latest = await firstRecord(db, keys, options);
      if (latest.deleted) return [];
      if (latest.key === key && latest.record?.root === record.root) return groups;
    }
    throw new Error('Saved architecture changed during source lookup. Retry CSCI loading.');
  } finally {
    db.close();
  }
}
