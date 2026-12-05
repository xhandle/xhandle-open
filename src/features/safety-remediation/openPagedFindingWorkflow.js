import { openBoundedFindingStore } from './boundedSafetyFindings';
import { safetyRemediationStore } from './safetyRemediationStore';

// A workflow is an explicit, durable snapshot of one finding. It has its own
// identity so FND-1 in another element/run cannot inherit its patches or tests.
export async function openPagedFindingWorkflow(run, ordinal) {
  const store = await openBoundedFindingStore();
  try {
    const current = await store.manifest(run.id);
    if (!current || current.clearedSnapshot || current.state !== 'complete' || current.revision !== run.revision) {
      throw new Error('Saved findings changed. Refresh before opening the remediation workflow.');
    }
    const [row] = await store.readPage(run.id, ordinal, 1);
    if (!row) throw new Error('The selected finding is no longer available.');
    const latest = await store.manifest(run.id);
    if (!latest || latest.clearedSnapshot || latest.revision !== current.revision) throw new Error('Saved findings changed. Refresh before opening the remediation workflow.');
    return await safetyRemediationStore.ensureFinding({
      ...row.cells,
      id: `paged-finding:${run.id}:${ordinal}`,
      projectId: current.metadata.projectId,
      repoId: current.metadata.repoId,
      pagedFindingSource: { runId: run.id, ordinal, revision: current.revision || 0, findingId: row.cells.id, hazardRunId: current.metadata.hazardRunId },
    });
  } finally { store.close(); }
}
