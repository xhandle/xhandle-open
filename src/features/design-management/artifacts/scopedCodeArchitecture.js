import { architectureRowScopes } from '../../../components/architectureSceneScope';
import { XHANDLE_IDB_CBA_STORE as store, ARCHITECTURE_VALIDATION_INDEX_SUFFIX } from '../../code-architecture-assurance/codeArchitectureStorage';
import { isExcludedArchitectureRelationship } from '../../code-architecture-context/architectureSourceScope';
import { FUNCTIONAL_MODEL_VERSION, functionalCatalogKeysReady, planSavedFunctionalSelection, projectSavedFunctionalSelection } from '../../code-architecture-context/functionalModel';
import { SAVED_FUNCTIONAL_VALIDATION_VERSION } from '../../code-architecture-context/functionalInputReader';
import { scanSavedFunctionalInputs } from '../../code-architecture-context/savedFunctionalInputs';
import { digest } from '../../code-architecture-context/functionalDigest';
import { fitsArchiveLine } from '../../code-architecture-transfer/archiveValueStream';
import { hydrateRecordSelection, isChunkedRecord, iterateRecordArrayDescriptors, iterateRecordDescriptorBatches, putRawRecord, rawRecord, readRecordFieldsBatch } from '../../code-architecture-storage/chunkedRecord';
import { filterCsciRows } from './codeCsciSources';

const endpoint = ['id', 'label', ['architecture', ['subsystem', 'csci']]];
const fields = [
  'from', 'to', 'fromFunction', 'toFunction', 'fromFile', 'toFile', 'architecture', 'fromArchitecture', 'toArchitecture',
  ['lineage', ['scope', 'status']], ['grounding', ['currentFile']], ['relationshipEvidence', ['fromFile', 'toFile']],
  ['functionalModel', []], ['functionalAbstraction', ['version', 'modelKey', 'inputKey', 'disposition', 'action', 'kind',
    'significance', ['importedSnapshot', []], 'importedTraceId', ['source', endpoint], ['target', endpoint]]],
  'hazardAnalysisEligibility', 'hazardAnalysisEligibilitySource', 'lifecyclePhase',
];
let inlineSession;

async function indexRevision(db, key, primary, record, { signal, report, session, provenance }) {
  const indexKey = key + ARCHITECTURE_VALIDATION_INDEX_SUFFIX;
  const identity = JSON.stringify([SAVED_FUNCTIONAL_VALIDATION_VERSION, FUNCTIONAL_MODEL_VERSION, primary, key, record.root, provenance]);
  const reuse = async () => {
    const saved = await rawRecord(db, store, indexKey, { signal });
    if (saved?.identity !== identity || (!saved.verified && (!session || saved.session !== session))) return null;
    if (Array.isArray(saved.metadata)) {
      report(saved.verified ? 'Reusing verified architecture scope' : 'Reusing saved architecture metadata', `${saved.metadata.length} saved relationships indexed`);
    }
    return saved;
  };
  const saved = await reuse();
  if (saved?.metadata) return saved;

  const build = async cached => cached?.metadata ? cached : buildIndex(db, key, primary, record, {
    signal, report, session, identity, indexKey, previouslyVerified: cached?.verified === true,
  });
  // Web Locks coalesce requests across the two artifact workers and app tabs.
  // On browsers without them, concurrent reads are independent and safe.
  const locks = typeof navigator !== 'undefined' && navigator.locks;
  if (!locks) return build(saved);
  report('Checking saved architecture revision', 'Waiting for shared validation');
  return locks.request(indexKey, { signal }, async () => build(await reuse()));
}

async function buildIndex(db, key, primary, record, { signal, report, session, identity, indexKey, previouslyVerified }) {
  const metadata = [], descriptors = [];
  for await (const batch of iterateRecordDescriptorBatches(db, store, record, { signal })) {
    metadata.push(...await readRecordFieldsBatch(db, store, batch, fields, { signal, parallelRows: true }));
    descriptors.push(...batch);
    report('Indexing saved architecture', `${metadata.length} relationships read`);
  }
  const retained = metadata.map(row => !isExcludedArchitectureRelationship(row));
  const included = metadata.filter((_, index) => retained[index]);
  if (included.some(row => row.lineage?.scope && row.lineage.scope !== key && row.lineage.scope !== primary)) {
    throw new Error('Saved architecture contains elements from another project or repository.');
  }
  const active = metadata.flatMap((row, index) => row.lineage?.status === 'historical' ? [] : [index]);
  const current = active.filter(index => retained[index]).map(index => metadata[index]);
  const needsProjection = !current.every(row => row.functionalModel);
  // The canonical reader can re-key a validated original model after excluding
  // development-only rows. A separately valid retained cohort also works.
  let originalReady = included.length < metadata.length && functionalCatalogKeysReady(metadata);
  let retainedReady = needsProjection && functionalCatalogKeysReady(current);
  const requiresValidation = originalReady || retainedReady;
  let invalid = false;
  if (requiresValidation && previouslyVerified) {
    report('Reusing verified Functional evidence', `${active.length} saved relationships previously checked`);
  } else if (requiresValidation) {
    const verification = active.filter(index => originalReady || retained[index]);
    let checked = 0;
    report('Validating saved Functional evidence', `0 of ${verification.length} relationships checked`);
    await scanSavedFunctionalInputs(db, store, verification.map(index => descriptors[index]), {
      signal,
      onBatch(start, keys) {
        keys.forEach((inputKey, offset) => {
          if (inputKey === null) return;
          checked++;
          const index = verification[start + offset];
          const model = metadata[index].functionalAbstraction;
          const validEndpoints = model.source?.id && (model.disposition === 'interaction' ? model.target?.id : model.disposition === 'internal' && !model.target);
          if (inputKey === model.inputKey && validEndpoints) return;
          invalid = true;
          originalReady = false;
          if (retained[index]) retainedReady = false;
        });
        report('Validating saved Functional evidence', `${checked} of ${verification.length} relationships checked`, checked === verification.length);
      },
    });
  }
  const functional = needsProjection && (originalReady || retainedReady);
  const modelKey = !functional && originalReady ? digest(current.map(row => row.functionalAbstraction.inputKey).sort().join('|')) : null;
  const refs = descriptors.map(value => isChunkedRecord(value) ? value : null);
  // Keep the physical slots for later inline-row reads. Historical rows are
  // retained here only for mapping stored positions to canonical row indices.
  const slots = metadata.map((row, index) => retained[index] ? row : { lineage: { status: 'historical' } });
  const verified = requiresValidation && !invalid;
  const index = { identity, session, verified, functional, metadata: slots, refs, modelKey };
  // Legacy projected rows have no input keys to verify. Fingerprint failures
  // also stay out of the index so a later read can validate repaired storage.
  if (signal?.aborted) throw new DOMException('Architecture validation cancelled.', 'AbortError');
  const save = async candidate => {
    try { await putRawRecord(db, store, indexKey, candidate, { signal }); return true; }
    catch (error) { if (signal?.aborted) throw error; return false; }
  };
  if (!previouslyVerified && !invalid && (verified || session)) {
    const indexed = fitsArchiveLine(index, 128 * 1024 * 1024) && await save(index);
    if (verified && !indexed) await save({ identity, verified });
  }
  return { ...index, descriptors };
}

export function readScopedCodeArchitecture(source, primary, { signal, onProgress, sourceSession, provenance } = {}) {
  const session = sourceSession || (inlineSession ||= typeof crypto !== 'undefined' && crypto.randomUUID?.());
  const selected = new Set(source.csciKeys);
  // Desktop Chromium caps deviceMemory at 8 GiB. Keep bounded batches even on
  // large VMs, with extra read concurrency when both CPU and memory permit it.
  const batchSize = typeof navigator !== 'undefined' && navigator.hardwareConcurrency >= 16 && navigator.deviceMemory >= 8 ? 64 : 16;
  return async (db, key, record) => {
    let stage, last = -Infinity;
    const report = (next, progressLabel, force = false) => {
      const now = performance.now();
      if (!force && stage === next && now - last < 250) return;
      stage = next;
      last = now;
      onProgress?.({ stage, progressLabel });
    };
    const index = await indexRevision(db, key, primary, record, { signal, report, session, provenance });
    const { metadata, refs, functional, modelKey } = index;
    let groups, chosen, activeOffsets;
    if (functional) {
      activeOffsets = metadata.flatMap((row, index) => row.lineage?.status === 'historical' ? [] : [index]);
      groups = await planSavedFunctionalSelection(activeOffsets.map(index => metadata[index]), ({ source, target }) => architectureRowScopes({
        from: source.label, to: target?.label || source.label,
        fromArchitecture: source.architecture, toArchitecture: target?.architecture || source.architecture,
      }).some(scope => selected.has(scope.key)), {
        signal, onProgress: (done, total) => report('Selecting Functional relationships', `${done} of ${total} relationships indexed`),
      });
    } else {
      // Resolve legacy endpoints against every current allocation before
      // narrowing. The scoped rows retain the complete saved allocations.
      chosen = filterCsciRows(metadata.flatMap((row, index) => row.lineage?.status === 'historical' ? [] : [{ ...row, index }]), source);
    }
    const logicalIndices = groups ? [...new Set(groups.flatMap(group => [...group.direct, ...group.support]))] : null;
    const indices = logicalIndices ? logicalIndices.map(index => activeOffsets[index]) : chosen.map(row => row.index);
    const inline = new Map(indices.filter(index => !refs[index]).map(index => [index, null]));
    if (inline.size && !index.descriptors) {
      let offset = 0;
      for await (const value of iterateRecordArrayDescriptors(db, store, record, { signal })) {
        if (inline.has(offset)) inline.set(offset, value);
        if (++offset % 128 === 0) report('Locating selected saved relationships', `${offset} of ${metadata.length} relationships checked`);
      }
    }
    report('Reading selected architecture evidence', `0 of ${indices.length} relationships`, true);
    const rows = await hydrateRecordSelection(db, store, indices.map(indexNumber =>
      refs[indexNumber] || index.descriptors?.[indexNumber] || inline.get(indexNumber)), {
      signal, batchSize, immutableEvidence: true, parallelRows: true,
      onRows: (done, total) => report('Reading selected architecture evidence', `${done} of ${total} relationships`, done === total),
    });
    if (!groups) return rows.map((row, position) => {
      const { fromArchitecture, toArchitecture } = chosen[position];
      return { ...row, ...(fromArchitecture ? { fromArchitecture } : {}), ...(toArchitecture ? { toArchitecture } : {}),
        ...(modelKey ? { functionalAbstraction: { ...row.functionalAbstraction, modelKey } } : {}),
      };
    });
    const byIndex = Object.fromEntries(logicalIndices.map((index, position) => [index, rows[position]]));
    const projected = await projectSavedFunctionalSelection(groups, byIndex, {
      signal, onProgress: fraction => report('Preparing saved Functional evidence', `${Math.round(fraction * groups.length)} of ${groups.length} relationships projected`, fraction === 1),
    });
    return filterCsciRows(projected, source);
  };
}
