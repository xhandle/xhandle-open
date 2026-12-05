import { openBoundedHazardStore } from '../code-architecture-hazard-analysis/boundedHazardStore';
import { hazardJsonDigest } from '../code-architecture-hazard-analysis/hazardJson';
import { ownershipIdentity } from '../code-architecture-hazard-analysis/hazardAnalystOwnership';
import { ARTIFACT_DEFINITIONS, ARTIFACT_KINDS } from './artifactDefinitions';
import { storageKeyFor,readArtifactStorageRevision } from './artifactUtils';
import { deriveSoftwareRequirements, streamHazardSoftwareRequirements } from './artifactAI';
import { settingsFromAuth } from '../code-architecture-context/codeAnalysisRun';
import { buildAIAuthOpts } from '../../components/backendConfig';
export const BOUNDED_ARTIFACT_DB = 'xhandle-bounded-engineering-artifacts';
export const BOUNDED_ARTIFACT_CHANGED = 'xhandle:bounded-artifact-changed';
export const artifactEditableFields = ARTIFACT_DEFINITIONS[ARTIFACT_KINDS.SOFTWARE].columns.filter(column => !column.readOnly && !column.linkType && column.key !== 'id').map(column => column.key);
export const openBoundedArtifactStore = () => openBoundedHazardStore({
  name: BOUNDED_ARTIFACT_DB,
  ordinalPrefix: 'AR-',
  editableFields: artifactEditableFields
});
export async function latestBoundedArtifact(kind, projectId, repoId) {
  if (typeof indexedDB === 'undefined' || indexedDB.databases && !(await indexedDB.databases()).some(db => db.name === BOUNDED_ARTIFACT_DB)) return null;
  const store = await openBoundedArtifactStore();
  try {
    const run=await store.authoritative(storageKeyFor(kind, projectId, repoId));
    if(run && await readArtifactStorageRevision(kind,projectId,repoId)>Date.parse(run.completedAt))return null;
    return run;
  } finally {
    store.close();
  }
}
export function notifyBoundedArtifact(run) {
  window.dispatchEvent(new CustomEvent("xhandle:code-architecture-assurance:changed", {detail: {projectId:run.metadata.projectId,repoId:run.metadata.repoId,kind:run.metadata.kind}}));
  window.dispatchEvent(new CustomEvent(BOUNDED_ARTIFACT_CHANGED, {
    detail: {
      projectId: run.metadata.projectId,
      repoId: run.metadata.repoId,
      kind: run.metadata.kind
    }
  }));
}
// Functional results stay proportional to the source model. Hazard-derived
// requirements are counted and committed in bounded passes, never appended to
// the functional array or returned as one all-results collection.
export async function deriveBoundedSoftwareRequirements({
  projectId,
  repoId,
  cbaRows,
  hazardAnalysis,
  projectName,
  repoName,
  onProgress,
  legacyRows = [],
  regenerate = false
}) {
  const signal = onProgress?.signal,
    check = () => {
      if (signal?.aborted) throw new DOMException('Requirement derivation stopped.', 'AbortError');
    };
  const kind = ARTIFACT_KINDS.SOFTWARE,
    scope = storageKeyFor(kind, projectId, repoId),
    settings = settingsFromAuth(buildAIAuthOpts());
  const identity = await hazardJsonDigest(['bounded-software-v1', scope, hazardAnalysis.id, hazardAnalysis.__xhandlePagedHazard.revision, hazardAnalysis.architectureSnapshotHash, hazardAnalysis.functionalModelSnapshotHash, settings], {
    signal
  });
  const store = await openBoundedArtifactStore();
  let run;
  const ownerTrace = row => JSON.stringify([row.id, row.sourceTraceId || '', row.operationalContextId || '', row.hazardAnalysisMethod || '', row.hazardSummaryRef || '']);
  try {
    for await (const attempt of store.attempts(scope)) if (!regenerate && attempt.identity === identity && !attempt.clearedSnapshot && (!run || attempt.createdAt > run.createdAt)) run = attempt;
    if (run?.state === 'complete') {
      if(await readArtifactStorageRevision(kind,projectId,repoId)<=Date.parse(run.completedAt))return run;
      run=null;regenerate=true;
    }
    let functional;
    if (!run || !run.metadata.functionalDone) functional = await deriveSoftwareRequirements({
      cbaRows,
      projectName,
      repoName,
      hazardAnalysis: null,
      onProgress
    });
    if (!run) {
      let imported = 0,
        scanned = 0,
        eligible = 0;
      for await (const batch of streamHazardSoftwareRequirements(hazardAnalysis, {
        signal
      })) {
        imported += batch.rows.length;
        scanned += batch.scanned;
        eligible += batch.eligible;
        onProgress?.({
          message: `Counting saved safety requirements (${scanned} assessments)…`
        });
      }
      run = await store.begin({
        id: 'artifact-ordinal-' + crypto.randomUUID(),
        identity,
        scope,
        regenerate,
        total: functional.length + imported,
        sourceCount: 1,
        metadata: {
          kind,
          projectId,
          repoId,
          architectureSnapshotHash: hazardAnalysis.architectureSnapshotHash,
          hazardRunId: hazardAnalysis.id,
          hazardRevision: hazardAnalysis.__xhandlePagedHazard.revision,
          functionalCount: functional.length,
          importCursor: 0,
          functionalDone: false,
          sourceTotal: scanned,
          headers: ARTIFACT_DEFINITIONS[kind].columns.map(column => column.key),
          derivationReport: {
            ...functional.derivationReport,
            hazardRunId: hazardAnalysis.id,
            hazardRows: scanned,
            excludedSafetyRows: scanned - eligible,
            missingRequirementRows: eligible - imported,
            importedSafetyRows: imported
          }
        }
      });
    }
    if (!run.sourcesCommitted) await store.commitSources(run.id, 0, [{
      hazardRunId: hazardAnalysis.id,
      hazardRevision: hazardAnalysis.__xhandlePagedHazard.revision,
      architectureSnapshotHash: hazardAnalysis.architectureSnapshotHash,
      functionalModelSnapshotHash: hazardAnalysis.functionalModelSnapshotHash
    }]);
    // Legacy rows are kept in their original store. Preserve editable values in
    // a durable ownership ledger before replacing their presentation.
    for (const row of legacyRows) {
      check();
      const values = Object.fromEntries(artifactEditableFields.filter(key => typeof row[key] === 'string' && row[key].trim()).map(key => [key, row[key]]));
      if (Object.keys(values).length) await store.stageLegacyOwner(scope, await ownershipIdentity({
        'Trace ID': ownerTrace(row)
      }), {
        values,
        architectureSnapshotHash: run.metadata.architectureSnapshotHash,
        projectId,
        sourceRunId: run.id
      });
    }
    const commit = async (rows, metadataPatch) => {
      check();
      if (JSON.stringify(settingsFromAuth(buildAIAuthOpts())) !== JSON.stringify(settings)) throw Error('AI settings changed during requirement derivation. Saved work is retained.');
      const offset = run.committed,
        values = rows.map((row, index) => ({
          id: `AR-${offset + index + 1}`,
          cells: {
            ...row,
            'Trace ID': ownerTrace(row)
          }
        }));
      if (values.length) run = await store.commitPage(run.id, offset, values, {
        signal,
        metadataPatch
      });else run = await store.updateMetadata(run.id, metadataPatch, {
        expectedRevision: run.revision || 0
      });
      onProgress?.({
        message: `Saved ${run.committed} of ${run.total} software requirements…`
      });
    };
    if (!run.metadata.functionalDone) {
      if (functional.length !== run.metadata.functionalCount) throw Error('Functional derivation changed. Existing completed requirements are preserved.');
      for (let offset = run.committed; offset < functional.length; offset += 256) await commit(functional.slice(offset, offset + 256), {
        functionalDone: offset + 256 >= functional.length
      });
    }
    functional = null;
    for await (const batch of streamHazardSoftwareRequirements(hazardAnalysis, {
      signal
    })) {
      if (batch.offset + batch.scanned <= run.metadata.importCursor) continue;
      if (batch.offset !== run.metadata.importCursor) throw Error('Saved requirement import progress is not contiguous.');
      await commit(batch.rows, {
        importCursor: batch.offset + batch.scanned
      });
    }
    if (run.metadata.importCursor !== run.metadata.sourceTotal) throw Error('The saved hazard source was not fully imported.');
    run = await store.publish(run.id,{signal,onProgress});
    notifyBoundedArtifact(run);
    return run;
  } finally {
    store.close();
  }
}
export async function deleteBoundedArtifactRuns(projectId) {
  if (typeof indexedDB === 'undefined' || indexedDB.databases && !(await indexedDB.databases()).some(db => db.name === BOUNDED_ARTIFACT_DB)) return 0;
  const store = await openBoundedArtifactStore();
  let count = 0;
  try {
    for await (const run of store.attempts()) if (String(run.metadata.projectId) === String(projectId)) {
      await store.remove(run.id);
      count++;
    }
    return count;
  } finally {
    store.close();
  }
}
