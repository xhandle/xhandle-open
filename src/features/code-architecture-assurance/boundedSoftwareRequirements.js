import { openBoundedHazardStore } from '../code-architecture-hazard-analysis/boundedHazardStore';
import { hazardJsonDigest } from '../code-architecture-hazard-analysis/hazardJson';
import { ownershipIdentity } from '../code-architecture-hazard-analysis/hazardAnalystOwnership';
import { ARTIFACT_DEFINITIONS, ARTIFACT_KINDS } from './artifactDefinitions';
import { storageKeyFor,readArtifactStorageRevision } from './artifactUtils';
import { DERIVE_BY_KIND, streamHazardSoftwareRequirements, transferSoftwareSafetyRequirement } from './artifactAI';
import { includeSafetyContext, softwareObligationInputs } from './evidenceObligationDraft';
import { softwareRequirementSource } from './softwareRequirementSource';
import { numberedSoftwareRequirementId, softwareRequirementIdBase } from './softwareRequirementIds';
import { settingsFromAuth } from '../code-architecture-context/codeAnalysisRun';
import { buildAIAuthOpts } from '../../components/backendConfig';
import { requirementCsciLabel } from './requirementCsciMapping';
export const BOUNDED_ARTIFACT_DB = 'xhandle-bounded-engineering-artifacts';
export const BOUNDED_ARTIFACT_CHANGED = 'xhandle:bounded-artifact-changed';
export const artifactEditableFields = ARTIFACT_DEFINITIONS[ARTIFACT_KINDS.SOFTWARE].columns.filter(column => !column.readOnly && !column.linkType && column.key !== 'id').map(column => column.key);
export const openBoundedArtifactStore = () => openBoundedHazardStore({
  name: BOUNDED_ARTIFACT_DB,
  ordinalPrefix: 'AR-',
  editableFields: artifactEditableFields,
  queryColumns: { csciMapping: requirementCsciLabel },
});
export async function latestBoundedArtifact(kind, projectId, repoId, { storage } = {}) {
  if (typeof indexedDB === 'undefined' || indexedDB.databases && !(await indexedDB.databases()).some(db => db.name === BOUNDED_ARTIFACT_DB)) return null;
  const store = await openBoundedArtifactStore();
  try {
    const run=await store.authoritative(storageKeyFor(kind, projectId, repoId));
    if(run && await readArtifactStorageRevision(kind,projectId,repoId,storage)>Date.parse(run.completedAt))return null;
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
async function planPagedSafetyEvidence({ hazardAnalysis, architecture, signal, onProgress }) {
  let imported = 0, scanned = 0, eligible = 0, external = 0, unresolvedMappings = 0;
  for await (const batch of streamHazardSoftwareRequirements(hazardAnalysis, { signal, includeStpaObligations: true })) {
    scanned += batch.scanned;
    eligible += batch.eligible;
    for (const row of batch.rows) {
      const entry = architecture.safetyEvidence(row);
      if (entry.mappingBasis === 'external') {
        external++;
        continue;
      }
      imported++;
      if (!entry.csciKeys.length) unresolvedMappings++;
      includeSafetyContext(entry);
    }
    onProgress?.({ message: `Reading saved safety requirements (${scanned} assessments)…` });
  }
  return { imported, scanned, eligible, external, unresolvedMappings };
}

// Keep the safety payload paged. Only compact context for matched software
// interfaces participates in model requests.
export async function deriveBoundedSoftwareRequirements({
  projectId,
  repoId,
  cbaRows,
  hazardAnalysis,
  projectName,
  repoName,
  onProgress,
  beforePublish,
  protectedParentIds = [],
  legacyRows = [],
  regenerate = false,
  requireComplete = false
}) {
  const signal = onProgress?.signal,
    check = () => {
      if (signal?.aborted) throw new DOMException('Requirement derivation stopped.', 'AbortError');
    };
  const kind = ARTIFACT_KINDS.SOFTWARE,
    scope = storageKeyFor(kind, projectId, repoId),
    settings = settingsFromAuth(buildAIAuthOpts());
  const sourceBasis = [scope, hazardAnalysis.id, hazardAnalysis.__xhandlePagedHazard.revision, hazardAnalysis.architectureSnapshotHash, hazardAnalysis.functionalModelSnapshotHash, settings];
  const sourceIdentity = await hazardJsonDigest(['bounded-software-v9', ...sourceBasis], { signal });
  const protectedIds = new Set(protectedParentIds);
  const identity = protectedIds.size
    ? await hazardJsonDigest([sourceIdentity, [...protectedIds].sort()], { signal })
    : sourceIdentity;
  const store = await openBoundedArtifactStore();
  let run;
  const ownerTrace = row => JSON.stringify(row.engineeringObligation?.identity && !(row.source === 'hazard-derived' && row.obligationHazardSource)
    ? ['obligation', row.engineeringObligation.identity]
    : [row.id, row.sourceTraceId || '', row.operationalContextId || '', row.hazardAnalysisMethod || '', row.hazardSummaryRef || '']);
  try {
    const authoritative = regenerate ? null : await store.authoritative(scope);
    const usable = attempt => !requireComplete || !attempt?.metadata?.derivationReport?.failedBatches;
    if (usable(authoritative) && (authoritative?.identity === sourceIdentity || authoritative?.metadata?.sourceIdentity === sourceIdentity) &&
        await readArtifactStorageRevision(kind,projectId,repoId) <= Date.parse(authoritative.completedAt)) return authoritative;

    for await (const attempt of store.attempts(scope)) {
      if (regenerate || attempt.clearedSnapshot) continue;
      if (attempt.identity === identity && (!run || attempt.createdAt > run.createdAt)) run = attempt;
    }
    if (run?.state === 'complete' || (run && !usable(run))) {
      if (usable(run) && authoritative?.id === run.id &&
          await readArtifactStorageRevision(kind,projectId,repoId) <= Date.parse(run.completedAt)) return run;
      run=null;regenerate=true;
    }
    const selectedArchitecture = softwareRequirementSource(cbaRows).rows;
    if (!selectedArchitecture.length) throw new Error('Generate or load a functional decomposition before deriving software requirements.');
    const architecture = softwareObligationInputs(selectedArchitecture);
    let functional, safety;
    if (!run || !run.metadata.functionalDone) {
      safety = await planPagedSafetyEvidence({ hazardAnalysis, architecture, signal, onProgress });
      functional = await DERIVE_BY_KIND[kind]({
        cbaRows: selectedArchitecture, projectName, repoName, onProgress,
        architectureEvidence: architecture,
      });
    }
    if (functional?.derivationReport?.failedBatches && (requireComplete || functional.every(row => row.derivationStatus === 'partial'))) {
      throw new Error(['Software requirements derivation could not be completed. Saved requirements remain available.',
        functional.derivationReport.failures?.[0]].filter(Boolean).join(' '));
    }
    if (!run) {
      const { imported, scanned, eligible, external, unresolvedMappings } = safety;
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
          sourceIdentity,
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
            excludedSafetyRows: scanned - eligible + external,
            missingRequirementRows: Math.max(0, eligible - external - imported),
            importedSafetyRows: imported,
            unresolvedMappings,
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
    // A resumed page derives the same new IDs from its persisted ordinal.
    const idBase = protectedIds.size ? softwareRequirementIdBase(protectedIds, run.total) : null;
    const commit = async (rows, metadataPatch) => {
      check();
      if (JSON.stringify(settingsFromAuth(buildAIAuthOpts())) !== JSON.stringify(settings)) throw Error('AI settings changed during requirement derivation. Saved work is retained.');
      const offset = run.committed,
        values = rows.map((row, index) => ({
          id: `AR-${offset + index + 1}`,
          cells: {
            ...row,
            ...(protectedIds.has(row.id) ? { id: numberedSoftwareRequirementId(idBase, offset + index + 1) } : {}),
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
    safety = null;
    for await (const batch of streamHazardSoftwareRequirements(hazardAnalysis, {
      signal, includeStpaObligations: true
    })) {
      if (batch.offset + batch.scanned <= run.metadata.importCursor) continue;
      if (batch.offset !== run.metadata.importCursor) throw Error('Saved requirement import progress is not contiguous.');
      const imported = batch.rows.map(architecture.safetyEvidence).filter(entry => entry.mappingBasis !== 'external')
        .map(transferSoftwareSafetyRequirement);
      await commit(imported, {
        importCursor: batch.offset + batch.scanned
      });
    }
    if (run.metadata.importCursor !== run.metadata.sourceTotal) throw Error('The saved hazard source was not fully imported.');
    if (requireComplete && run.metadata.derivationReport?.failedBatches) throw Error('Resume with a complete software derivation before publishing this update.');
    await beforePublish?.();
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
