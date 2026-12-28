import { latestBoundedArtifact, openBoundedArtifactStore } from './boundedSoftwareRequirements';

// Array-based consumers need the complete logical collection, never an arbitrary
// page. Refuse an oversized snapshot instead of silently using legacy data.
export async function readBoundedArtifactRows(kind, projectId, repoId, { maxBytes = 32 * 1024 * 1024, signal, storage } = {}) {
  const run = await latestBoundedArtifact(kind, projectId, repoId, { storage });
  if (!run) return null;
  const store = await openBoundedArtifactStore();
  const rows = [];
  let bytes = 0;
  const verify = async () => {
    const current = await latestBoundedArtifact(kind, projectId, repoId, { storage });
    if (!current || current.id !== run.id || current.revision !== run.revision || current.committed !== run.committed) {
      throw new Error('Saved requirements changed while loading. Retry with the current requirements.');
    }
  };
  try {
    for await (const page of store.pages(run.id, { signal })) {
      await verify();
      for (const row of page.rows) {
        bytes += JSON.stringify(row.cells).length * 2;
        if (bytes > maxBytes) throw new Error('These saved requirements exceed the safe size for a whole-table operation. Use the paged requirements view and streaming export. No partial requirements were used.');
        rows.push(row.cells);
      }
    }
    await verify();
    if (rows.length !== run.committed) throw new Error('Saved requirements are incomplete. No partial requirements were used.');
    return rows;
  } finally {
    store.close();
  }
}
