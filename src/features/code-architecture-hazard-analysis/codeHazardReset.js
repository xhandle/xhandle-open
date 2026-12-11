import {openBoundedHazardStore,BOUNDED_HAZARD_DB} from './boundedHazardStore';
import { openCodeArchitectureHazardDB, withHazardStorageCleanup, getLatestCodeArchitectureHazardRun } from './codeArchitectureHazardStore';
import { HAZARD_RESET_SNAPSHOTS as SNAPSHOTS, HAZARD_RESET_ENTRIES as ENTRIES, HAZARD_CHUNKS, HAZARD_STAGING, newHazardStorageRevision } from './hazardSchema';
import { revokeHazardSaveAttempts, restoreHazardSaveAttempts } from './hazardSaveAttempt';
import { deleteWorkingSets } from './hazardWorkingSetCache';
import { PAGED_HAZARD } from './hazardRowIndex';
import { validateHazardDescriptor, hazardChunkDigest } from './hazardRunChunks';

const RUNS = 'hazardAnalysisRuns', META = 'runMetadata', CHECKPOINTS = 'generationCheckpoints';
const stores = [RUNS, META, CHECKPOINTS, HAZARD_CHUNKS, HAZARD_STAGING, SNAPSHOTS, ENTRIES];
const identity = ({ projectId, repoId }) => {
  if (!projectId || !repoId) throw new Error('Select a code architecture project and repository before clearing results.');
  return JSON.stringify([projectId, repoId]);
};
const matches = (value, scope) => value.projectId === scope.projectId && value.repoId === scope.repoId;
function notify(scope) {
  window.dispatchEvent(new CustomEvent('xhandle:code-architecture-hazard-analysis:changed', { detail: scope }));
  window.dispatchEvent(new CustomEvent('xhandle:data-changed', { detail: { ...scope, key: 'code-architecture-hazard-reset' } }));
}
async function database() {
  const db = await openCodeArchitectureHazardDB();
  if (!db) throw new Error('Recovery snapshot storage is unavailable. No analysis was cleared.');
  return db;
}
async function ordinalResetStore(){if(indexedDB.databases && !(await indexedDB.databases()).some(db=>db.name===BOUNDED_HAZARD_DB))return null;return openBoundedHazardStore();}
export async function readCodeHazardReset(scope) {
  const ordinal=await ordinalResetStore();if(ordinal)try{const snapshot=await ordinal.readReset(scope);if(snapshot)return {...snapshot,reviewCount:snapshot.reviewItems.length};}finally{ordinal.close();}
  const id = identity(scope), db = await database();
  try {
    const record = await db.get(SNAPSHOTS, id);
    if (!record) return null;
    const { reviewItems, ...metadata } = record;
    return { ...metadata, reviewCount: reviewItems.length };
  } finally { db.close(); }
}
export function codeHazardResetCounts(run, contexts, reviewItems) {
  return {
    rawRows: run?.[PAGED_HAZARD]?.total ?? Math.max(0, (run?.generatedSheets?.Summary?.length || 1) - 1),
    draftRows: Object.keys(run?.userPreprocessing || {}).length,
    safetyIssues: run?.riskRegister?.length || run?.safetyIssues?.length || 0,
    reports: run?.reports?.length || 0, reviewItems, contexts: contexts.length,
  };
}
export async function clearCodeHazardAnalysis({ projectId, repoId, expectedRunId, expectedRevision,
  contexts = [], reviewItems = [], resetScope = 'results', contextRepoId = repoId } = {}) {
  const scope = { projectId, repoId }, id = identity(scope);
  const ordinal=await ordinalResetStore();if(ordinal)try{
    if(await ordinal.manifest(expectedRunId)){
      if(!['results','results-and-contexts'].includes(resetScope))throw Error('Choose a valid reset scope.');
      const snapshot=await ordinal.clearResults({projectId,repoId,expectedRunId,expectedRevision,contexts,reviewItems,resetScope,contextRepoId});revokeHazardSaveAttempts(scope);notify(scope);return snapshot;
    }
  }finally{ordinal.close();}
  if (!['results', 'results-and-contexts'].includes(resetScope)) throw new Error('Choose a valid reset scope.');
  return withHazardStorageCleanup(projectId, repoId, async () => {
    const db = await database();
    const tx = db.transaction(stores, 'readwrite');
    tx.done.catch(() => {});
    try {
      const metadata = (await tx.objectStore(META).index('projectId').getAll(projectId)).filter(value => matches(value, scope));
      const latest = [...metadata].sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))[0];
      if (!latest || latest.id !== expectedRunId || (expectedRevision && latest.storageRevision !== expectedRevision)) {
        throw new Error('The saved analysis changed. Reopen the clear-analysis dialog.');
      }
      const ids = new Set(metadata.map(value => value.id));
      // The payload is already durable. Preserve its immutable generation in
      // place and move only discovery records into the recovery snapshot.
      const previous = await tx.objectStore(SNAPSHOTS).get(id);
      let old = await tx.objectStore(ENTRIES).index('snapshotId').openCursor(id);
      while (old) {
        if (previous?.format === 'references-v1' && old.value.store === RUNS && old.value.value.payload) {
          const generation = old.value.value.payload.generation;
          const live = await tx.objectStore(RUNS).get(old.value.key);
          if (live?.payload?.generation !== generation) await tx.objectStore(HAZARD_CHUNKS).delete(IDBKeyRange.bound(generation + ':', generation + ':\uffff'));
        }
        await old.delete(); old = await old.continue();
      }
      const snapshot = { id, ...scope, format: 'references-v1', createdAt: new Date().toISOString(), contexts, contextRepoId, reviewItems, resetScope, runCount: ids.size };
      const move = async (name, key, value) => {
        await tx.objectStore(ENTRIES).put({ id: JSON.stringify([id, name, key]), snapshotId: id, store: name, key, value });
        await tx.objectStore(name).delete(key);
      };
      for (const runId of ids) {
        const root = await tx.objectStore(RUNS).get(runId);
        if (!root) throw new Error('The saved analysis is missing. No analysis was cleared.');
        if (root.payload) {
          const descriptor = validateHazardDescriptor(root);
          const count = await tx.objectStore(HAZARD_CHUNKS).count(IDBKeyRange.bound(descriptor.generation + ':', descriptor.generation + ':\uffff'));
          if (count !== descriptor.count) throw new Error('The saved analysis has missing chunks. A complete recovery snapshot could not be saved.');
        }
        await move(RUNS, runId, root);
        await move(META, runId, metadata.find(value => value.id === runId));
      }
      // Skip unrelated checkpoint payloads. The scope index identifies just
      // the repositories being cleared, regardless of total workspace size.
      const checkpointIndex = tx.objectStore(CHECKPOINTS).index('scope');
      let key = await checkpointIndex.openKeyCursor(null, 'nextunique');
      const scopes = [];
      while (key) {
        try { if (matches(JSON.parse(key.key), scope)) scopes.push(key.key); } catch {}
        key = await key.continue();
      }
      for (const checkpointScope of scopes) {
        let cursor = await checkpointIndex.openCursor(checkpointScope);
        while (cursor) { await move(CHECKPOINTS, cursor.primaryKey, cursor.value); cursor = await cursor.continue(); }
      }
      await tx.objectStore(SNAPSHOTS).put(snapshot);
      await tx.done;
      revokeHazardSaveAttempts(scope);
      // Disposable caches are revision-keyed and cannot resurrect a cleared run.
      // Do not keep the dialog or cleanup lock waiting for their reclamation.
      setTimeout(() => { deleteWorkingSets(ids).catch(() => {}); }, 0);
      notify(scope);
      return snapshot;
    } catch (error) { try { tx.abort(); } catch {} await tx.done.catch(() => {}); throw error; }
    finally { db.close(); }
  });
}
export async function restoreCodeHazardAnalysis(scope) {
  const ordinal=await ordinalResetStore();if(ordinal)try{if(await ordinal.readReset(scope)){const saved=await ordinal.readReset(scope),legacy=await getLatestCodeArchitectureHazardRun(scope,{skipOrdinal:true,metadataOnly:true});if(!saved.restored && legacy && String(legacy.updatedAt||legacy.createdAt||'')>saved.createdAt)throw Error('New hazard results exist. Export or clear them before restoring the previous analysis.');const snapshot=await ordinal.restoreResults(scope);notify(scope);return snapshot;}}finally{ordinal.close();}
  const id = identity(scope);
  return withHazardStorageCleanup(scope.projectId, scope.repoId, async () => {
    const db = await database(), tx = db.transaction(stores, 'readwrite');
    tx.done.catch(() => {});
    try {
      const snapshot = await tx.objectStore(SNAPSHOTS).get(id);
      if (!snapshot) throw new Error('The recovery snapshot is no longer available.');
      const current = (await tx.objectStore(META).index('projectId').getAll(scope.projectId)).filter(value => matches(value, scope));
      if (current.length) {
        if (current.length === snapshot.runCount && current.every(run => snapshot.restoredRevisions?.[run.id] === run.storageRevision)) {
          await tx.done;
          return snapshot; // Retry auxiliary review/context restoration safely.
        }
        throw new Error('New hazard results exist. Export or clear them before restoring the previous analysis.');
      }
      const restored = [];
      let cursor = await tx.objectStore(ENTRIES).index('snapshotId').openCursor(id);
      while (cursor) {
        const entry = cursor.value;
        const value = entry.store === META ? { ...entry.value, storageRevision: newHazardStorageRevision() } : entry.value;
        await tx.objectStore(entry.store).put(value);
        if (entry.store === META) restored.push(value);
        cursor = await cursor.continue();
      }
      if (restored.length !== snapshot.runCount) throw new Error('The recovery snapshot is incomplete; no changes were restored.');
      for (const run of restored) {
        const root = await tx.objectStore(RUNS).get(run.id);
        if (!root) throw new Error('The recovery snapshot is missing its analysis.');
        if (root.payload) {
          const descriptor = validateHazardDescriptor(root);
          const count = await tx.objectStore(HAZARD_CHUNKS).count(IDBKeyRange.bound(descriptor.generation + ':', descriptor.generation + ':\uffff'));
          if (count !== descriptor.count) throw new Error('The recovery snapshot has missing chunks; no changes were restored.');
          let page = await tx.objectStore(HAZARD_CHUNKS).openCursor(IDBKeyRange.bound(descriptor.generation + ':', descriptor.generation + ':\uffff'));
          while (page) {
            if (page.value.digest !== hazardChunkDigest(page.value.tokens)) throw new Error('The recovery snapshot has a damaged chunk; no changes were restored.');
            page = await page.continue();
          }
        }
      }
      snapshot.restoredRevisions = Object.fromEntries(restored.map(run => [run.id, run.storageRevision]));
      await tx.objectStore(SNAPSHOTS).put(snapshot);
      await tx.done;
      restoreHazardSaveAttempts(restored);
      notify(scope);
      return snapshot;
    } catch (error) { try { tx.abort(); } catch {} await tx.done.catch(() => {}); throw error; }
    finally { db.close(); }
  });
}
