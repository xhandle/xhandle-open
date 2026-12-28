import {architectureRows} from '../code-architecture-context/architectureSourceScope';
import {architectureFollowOnIdentity} from '../code-architecture-context/architectureFollowOnCheckpoint';
import {withHazardDiagnostic} from '../code-architecture-hazard-analysis/hazardDiscoveryDiagnostics';
import {diagnosticCheckpoint} from '../../lib/diagnosticOperations';
import {readEntireArchitectureHazardSource,ensureArchitectureHazardCatalog,readArchitectureHazardSelection} from '../code-architecture-hazard-analysis/architectureHazardCatalog';
import { notifyBackupDataChanged } from '../../lib/localBackupEvents';
import { withDiagnosticOperation } from '../../lib/diagnosticOperations';
import { readRecord, rawRecord, stageRecord, hydrateArchitectureRows, hydrateRecord, isChunkedRecord, isRecordPart, putRawRecord, transactionDone, writeRecord, inspectRecord, readRecordProperty, iterateRecordArray, countRecordArray } from '../code-architecture-storage/chunkedRecord';
export const XHANDLE_IDB_NAME = 'xhandle';
export const XHANDLE_IDB_VERSION = 4;
export const XHANDLE_IDB_CBA_STORE = 'copilot_baseline';
export const ARCHITECTURE_VALIDATION_INDEX_SUFFIX = ':artifact-evidence-index:v2';
export const codeArchitectureRowsKey = (projectId, repoId) => `cba:${projectId}:${repoId}`;
export const codeArchitectureMetaKey = (projectId, repoId) => `cbaMeta:${projectId}:${repoId}`;
export function openCbaIndexedDB({ signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason || new DOMException('Storage operation cancelled.', 'AbortError')); return; }
    const request = indexedDB.open(XHANDLE_IDB_NAME, XHANDLE_IDB_VERSION);
    const aborted = () => reject(signal.reason || new DOMException('Storage operation cancelled.', 'AbortError'));
    signal?.addEventListener('abort', aborted, { once: true });
    let blocked = false;
    request.onupgradeneeded = () => {
      for (const name of ['code_index', 'copilot_baseline', 'diagram_positions']) if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name, {keyPath:'key'});
    };
    request.onblocked = () => { blocked = true; reject(Object.assign(new Error('Storage upgrade blocked. Close other xHandle tabs and retry.'),{code:'STORAGE_UPGRADE_BLOCKED'})); };
    request.onerror = () => { signal?.removeEventListener('abort', aborted); reject(request.error); };
    request.onsuccess = () => {
      signal?.removeEventListener('abort', aborted);
      request.result.onversionchange = () => request.result.close();
      if (blocked || signal?.aborted) request.result.close(); else resolve(request.result);
    };
  });
}
const changed = architectureSourceKey => notifyBackupDataChanged({
  db:XHANDLE_IDB_NAME, stores:[XHANDLE_IDB_CBA_STORE], architectureSourceKey,
});
// Serialize mutations from this workspace before their first asynchronous read.
// A delayed open must not let an older payload choose a newer publication as its
// baseline. Different project/repository scopes remain independent.
const architectureWrites = new Map();
const catalogOperations = new Map();
const unsavedRowWrites = new Map();
const deletingProjects = new Set();
const cleaningScopes = new Set();
const runningScopes = new Set();
const runInterruptions = new Map();
export function beginArchitectureStorageWork(scope) {
  if (cleaningScopes.has(scope) || runningScopes.has(scope) || catalogOperations.has(scope)) throw new Error('Storage cleanup is in progress. Retry analysis when it finishes.');
  runningScopes.add(scope);
  return () => runningScopes.delete(scope);
}
export const architectureStorageBusy = scope => catalogOperations.has(scope) || runningScopes.has(scope) || architectureWrites.has(scope) || unsavedRowWrites.has(scope) || [...pendingInMemory.values()].some(value => value.scope === scope);
export async function withArchitectureStorageCleanup(scope, operation) {
  if (cleaningScopes.has(scope) || architectureStorageBusy(scope)) throw new Error('Analysis or saving is in progress. Wait for it to finish.');
  cleaningScopes.add(scope);
  try { return await operation(); } finally { cleaningScopes.delete(scope); }
}

export function blockDeletedProjectArchitectureWrites(projectId, blocked = true) {
  const newlyBlocked = !deletingProjects.has(String(projectId));
  if (blocked) deletingProjects.add(String(projectId)); else deletingProjects.delete(String(projectId));
  return newlyBlocked;
}
export const deletedArchitectureSourceKey = key => [...deletingProjects].some(id =>
  String(key).startsWith(`cba:${id}:`) || String(key).startsWith(`functional-decomposition-checkpoint:cba:${id}:`));
function queueArchitectureWrite(scope, operation) {
  if (cleaningScopes.has(scope)) return Promise.reject(new Error('Saved analysis cleanup is in progress; write discarded.'));
  if ([...deletingProjects].some(id => scope.startsWith(`cba:${id}:`))) return Promise.reject(new Error('Project deletion is in progress or completed; architecture write discarded.'));
  const previous = architectureWrites.get(scope) || Promise.resolve();
  const result = previous.then(operation);
  const settled = result.then(() => undefined, () => undefined);
  architectureWrites.set(scope, settled);
  settled.then(() => { if (architectureWrites.get(scope) === settled) architectureWrites.delete(scope); });
  return result;
}
export async function flushArchitectureWrites(scope) {
  while (architectureWrites.has(scope)) await architectureWrites.get(scope);
}

export async function readCbaRowsFromIndexedDB(key, options) {
  if (!key || typeof indexedDB === 'undefined') return [];
  return withDiagnosticOperation('architecture.read',{},async()=>{
    const db = await openCbaIndexedDB();
    try { const value = await readRecord(db, XHANDLE_IDB_CBA_STORE, key, options); return architectureRows(value); }
    finally { db.close(); }
  });
}
export function readFirstCbaRowsFromIndexedDB(keys=[],options={}) {
  return withDiagnosticOperation('architecture.read',{},()=>readFirstCbaRowsNow(keys,options));
}
function desktopHasReadHeadroom() {
  const desktop = typeof window !== 'undefined' && window.xhandleDesktop;
  const memory = typeof performance !== 'undefined' && performance.memory;
  return desktop?.stpaCapacity?.() === 16 && !desktop.memoryPressure?.() &&
    memory?.jsHeapSizeLimit >= 4 * 1024 ** 3 && memory.usedJSHeapSize < memory.jsHeapSizeLimit * 0.55;
}
async function readFirstCbaRowsNow(keys = [], { onProgress, signal, immutableEvidence = false, readSelection } = {}) {
  const unique = [...new Set((Array.isArray(keys) ? keys : [keys]).filter(Boolean))];
  let reported = 0;
  const report = value => { if (signal?.aborted) return; reported = Math.max(reported, value); onProgress?.(reported); };
  onProgress?.(0);
  if (typeof indexedDB === 'undefined') { report(100); return { key: unique[0] || '', rows: [] }; }
  const db = await openCbaIndexedDB({ signal });
  try {
    if (unique.length && await rawRecord(db, XHANDLE_IDB_CBA_STORE, `${unique[0]}:storage-deleted`, { signal })) { report(100); return {key:unique[0], rows:[], found:true}; }
    for (const key of unique) {
      const value = await rawRecord(db, XHANDLE_IDB_CBA_STORE, key, { signal });
      if (!isChunkedRecord(value) && !Array.isArray(value)) continue;
      if (readSelection && isChunkedRecord(value)) {
        const rows = await readSelection(db, key, value);
        if (rows) {
          const deleted = await rawRecord(db, XHANDLE_IDB_CBA_STORE, `${unique[0]}:storage-deleted`, { signal });
          if (!deleted) for (const alias of unique) {
            const latest = await rawRecord(db, XHANDLE_IDB_CBA_STORE, alias, { signal });
            if (!isChunkedRecord(latest) && !Array.isArray(latest)) continue;
            if (alias === key && latest.root === value.root) return { key, rows, found: true, selected: true, root: value.root };
            break;
          }
          throw new Error('Saved architecture changed during preparation. Retry with the current sources.');
        }
      }
      // These keys are alternative locations, not three equal parts of a load.
      // Give the actual record the full progress range, regardless of aliases.
      const rows = await hydrateArchitectureRows(db, XHANDLE_IDB_CBA_STORE, key, value, {
        signal, immutableEvidence, parallelRows: immutableEvidence,
        canPrefetch: immutableEvidence ? desktopHasReadHeadroom : undefined,
        onProgress: percent => report(Math.min(99, percent)),
      });
      if (Array.isArray(rows)) { report(100); return {key, rows:architectureRows(rows), found:true}; }
    }
  } finally {
    db.close();
  }
  report(100);
  return {key:unique[0] || '', rows:[], found:false};
}
export async function readCbaRowsRevision(key) {
  const db = await openCbaIndexedDB();
  try { const value = await rawRecord(db, XHANDLE_IDB_CBA_STORE, key); return isChunkedRecord(value) ? value.root : JSON.stringify(value); }
  finally { db.close(); }
}
// Cache only the small revision-specific outline while the save owns the rows.
// Cache failure must never invalidate a durable source or its recovery checkpoint.
async function cacheHazardOutline(db,key,record,rows,signal) {
  try {
    await ensureArchitectureHazardCatalog(db,XHANDLE_IDB_CBA_STORE,key,record,{signal,rows,catalogOnly:true});
  } catch(error) {
    if(signal?.aborted)throw error;
    // Discovery will retry from the saved source.
  }
}
async function writeCbaRowsToIndexedDBNow(key, rows, options) {
  if (!key || typeof indexedDB === 'undefined') return false;
  const db = await openCbaIndexedDB();
  try {
    const data=Array.isArray(rows)?rows:[];
    const record=await writeRecord(db, XHANDLE_IDB_CBA_STORE, key, data, {...options,removeKeys:[`${key}:storage-deleted`,`${key}:storage-cleanup-pending`]});
    changed(key);
    await cacheHazardOutline(db,key,record,data,options?.signal);
    return true;
  }
  catch { return false; } finally { db.close(); }
}
export async function readArchitectureRunRecords(key, rows = []) {
  const db = await openCbaIndexedDB();
  try {
    const records = [];
    const latest = await readRecord(db, XHANDLE_IDB_CBA_STORE, `${key}:run`);
    if (latest) records.push(latest);
    for (const fingerprint of new Set(rows.map(row => row.lineage?.runFingerprint).filter(Boolean))) {
      if (fingerprint === latest?.fingerprint) continue;
      const record = await readRecord(db, XHANDLE_IDB_CBA_STORE, `${key}:run:${fingerprint}`);
      if (record) records.push(record);
    }
    return records;
  } finally { db.close(); }
}
async function writeImportedArchitectureRunRecordsNow(key, records = [], rows, { signal, latestFingerprint, metadata } = {}) {
  const db = await openCbaIndexedDB({ signal });
  try {
    const writes = [];
    const valid = records.filter(r => r.version === 1 && /^[a-f0-9]{64}$/.test(r.fingerprint || ''));
    const parents = new Set(valid.map(record => record.parentFingerprint).filter(Boolean));
    const leaves = valid.filter(record => !parents.has(record.fingerprint));
    const latest = valid.find(record => record.fingerprint === latestFingerprint) || (!latestFingerprint && leaves.length === 1 ? leaves[0] : null);
    for (const record of valid) {
      const recordKey = `${key}:run:${record.fingerprint}`;
      writes.push({key:recordKey, value:await stageRecord(db, XHANDLE_IDB_CBA_STORE, recordKey, {...record, originalScope:record.originalScope || record.scope, scope:key}, { signal })});
    }
    if (latest && Array.isArray(rows)) {
      const pointer = writes.find(write => write.key === `${key}:run:${latest.fingerprint}`).value;
      writes.push({key:`${key}:run`, value:pointer});
      writes.push({key:`${key}:metadata`, value:{...metadata, ...latest.source, rowCount:rows.length,
        sourceAnalysis:{...metadata?.sourceAnalysis, fingerprint:latest.fingerprint,scope:key,manifestKey:`${key}:run:${latest.fingerprint}`}}});
    }
    if (Array.isArray(rows)) writes.push({key, value:await stageRecord(db, XHANDLE_IDB_CBA_STORE, key, rows, { signal })});
    if (signal?.aborted) throw signal.reason || new Error('Import cancelled.');
    const tx = db.transaction(XHANDLE_IDB_CBA_STORE, 'readwrite'), done = transactionDone(tx);
    const abort = () => { try { tx.abort(); } catch {} };
    signal?.addEventListener('abort', abort, { once: true });
    done.finally(() => signal?.removeEventListener('abort', abort)).catch(() => {});
    try {for (const write of writes) tx.objectStore(XHANDLE_IDB_CBA_STORE).put(write);
      if (Array.isArray(rows)) {
        if (!latest) {
          tx.objectStore(XHANDLE_IDB_CBA_STORE).delete(`${key}:run`);
          tx.objectStore(XHANDLE_IDB_CBA_STORE).delete(`${key}:metadata`);
        }
        tx.objectStore(XHANDLE_IDB_CBA_STORE).delete(`${key}:storage-deleted`);
        tx.objectStore(XHANDLE_IDB_CBA_STORE).delete(`${key}:storage-cleanup-pending`);
      }}
    catch(error) {tx.abort();await done.catch(()=>{});throw error;}
    await done; changed(Array.isArray(rows) ? key : undefined);
  } finally { db.close(); }
}
const revision = value => isChunkedRecord(value) ? value.root : JSON.stringify(value || []);
const publicationIdentity = (rows, run, deleted) => JSON.stringify([revision(rows), revision(run), Boolean(deleted)]);

// Capture both publication pointers in one transaction. Hydrating immutable
// chunks afterwards cannot accidentally mix rows from one run with another.
export async function readPublishedArchitectureState(scope, { summaryOnly = false, signal, immutableEvidence = false, forPublication = false, includeRowsIdentity = false } = {}) {
  const db = await openCbaIndexedDB({ signal });
  try {
    const tx = db.transaction(XHANDLE_IDB_CBA_STORE, 'readonly'), done = transactionDone(tx);
    done.catch(() => {});
    const store = tx.objectStore(XHANDLE_IDB_CBA_STORE);
    const requests = [scope, `${scope}:run`, `${scope}:metadata`, `${scope}:storage-deleted`].map(key => store.get(key));
    await done;
    if (signal?.aborted) throw signal.reason || new DOMException('Analysis cancelled.', 'AbortError');
    const [rowRecord, runRecord, metadata, deleted] = requests.map(request => request.result?.value);
    const identity = publicationIdentity(rowRecord, runRecord, deleted);
    if (summaryOnly) {
      const hasAnalysis = !deleted && Boolean(runRecord || await countRecordArray(db, XHANDLE_IDB_CBA_STORE, rowRecord, {signal}));
      return {identity, hasAnalysis, metadata:metadata || {},
        ...(includeRowsIdentity ? { rowsIdentity:architectureFollowOnIdentity(revision(rowRecord)) } : {})};
    }
    // An initialized empty row record is not a completed analysis. A run pointer
    // still counts when a legitimately analyzed selection produced zero rows.
    const legacyRows = !deleted && !runRecord ? await hydrateRecord(db, XHANDLE_IDB_CBA_STORE, rowRecord, { signal, immutableEvidence }) : null;
    const hasAnalysis = !deleted && Boolean(runRecord || (Array.isArray(legacyRows) && legacyRows.length));
    const rows = deleted ? [] : legacyRows || await hydrateRecord(db, XHANDLE_IDB_CBA_STORE, rowRecord, { signal, immutableEvidence });
    const run = deleted ? null : await hydrateRecord(db, XHANDLE_IDB_CBA_STORE, runRecord, { signal });
    return { identity, hasAnalysis, rows: forPublication && Array.isArray(rows) ? rows : architectureRows(rows), run: run || null, metadata: metadata || {} };
  } finally { db.close(); }
}
const pendingInMemory = new Map();

async function prepareArchitecturePublicationNow(key, rows, run, metadata, checkpointKey, previousRows, signal) {
  const db = await openCbaIndexedDB();
  const payload = {scope:key, rows, run, metadata, checkpointKey, previousRows};
  let durable = false;
  try {
    const current = await rawRecord(db, XHANDLE_IDB_CBA_STORE, key);
    // Compare the caller's snapshot before staging; repeat the revision check at commit.
    const expected = isChunkedRecord(current) ? await stageRecord(db, XHANDLE_IDB_CBA_STORE, key, previousRows, {signal}) : previousRows;
    payload.expected = revision(expected);
    let conflict = revision(current) !== payload.expected;
    if (conflict && isChunkedRecord(current)) {
      // Older encoders stored small objects as separate chunks. Re-encode both
      // snapshots with the current encoder before interpreting a root difference
      // as an edit. Keep the original root for the atomic commit-time guard.
      const hydrated = await hydrateRecord(db, XHANDLE_IDB_CBA_STORE, current);
      const comparable = await stageRecord(db, XHANDLE_IDB_CBA_STORE, key, hydrated, {signal});
      if (revision(comparable) === payload.expected) {
        payload.expected = revision(current);
        conflict = false;
      }
    }
    const rowRecord = await stageRecord(db, XHANDLE_IDB_CBA_STORE, key, rows, {signal});
    const runRecord = await stageRecord(db, XHANDLE_IDB_CBA_STORE, `${key}:run:${run.fingerprint}`, run, {signal});
    // The ready record references immutable chunks instead of copying the completed rows.
    const ready = {phase:'ready-to-publish', scope:key, checkpointKey, expected:payload.expected, baseIdentity:run.baseIdentity, rowRecord, runRecord, metadata, validationVersion:1, rowCount:rows.length, fingerprint:run.fingerprint,
      updatedAt:new Date().toISOString(), totalFiles:metadata.selectedFiles || 0};
    await putRawRecord(db, XHANDLE_IDB_CBA_STORE, checkpointKey, ready);
    durable = true;
    pendingInMemory.delete(checkpointKey);
    if (conflict) throw Object.assign(new Error('Architecture was edited during analysis. Completed results are saved in a checkpoint; current edits were preserved.'), {code:'SOURCE_PUBLICATION_CONFLICT'});
    await cacheHazardOutline(db,key,rowRecord,rows,signal);
    return ready;
  } catch (error) {
    if (!durable && !signal?.aborted) pendingInMemory.set(checkpointKey, payload);
    throw error;
  } finally { db.close(); }
}

async function recoverArchitecturePublicationNow(scope, checkpointKey, signal, { summaryOnly = false, onMetrics } = {}) {
  if (!checkpointKey.startsWith(`functional-decomposition-checkpoint:${scope}:`)) throw new Error('Checkpoint does not belong to this project.');
  if (pendingInMemory.has(checkpointKey)) {
    const payload = pendingInMemory.get(checkpointKey);
    await prepareArchitecturePublicationNow(scope, payload.rows, payload.run, payload.metadata, checkpointKey, payload.previousRows, signal);
  }
  const db = await openCbaIndexedDB();
  try {
    const ready = await rawRecord(db, XHANDLE_IDB_CBA_STORE, checkpointKey);
    if (ready?.phase !== 'ready-to-publish' || ready.scope !== scope) throw new Error('No completed publication is available for this checkpoint.');
    // A normal generation already owns the completed rows. Validate references
    // and checksums without reconstructing another full result or run ledger.
    const fingerprint = await readRecordProperty(db, XHANDLE_IDB_CBA_STORE, ready.runRecord, 'fingerprint', {signal});
    const runScope = await readRecordProperty(db, XHANDLE_IDB_CBA_STORE, ready.runRecord, 'scope', {signal});
    if (typeof fingerprint !== 'string' || !fingerprint || (ready.fingerprint && fingerprint !== ready.fingerprint) || (runScope && runScope !== scope)) throw new Error('Completed analysis run identity does not match its publication.');
    const checks = {signal, onMetrics, verifyHashes:ready.validationVersion === 1};
    const inspected = await inspectRecord(db, XHANDLE_IDB_CBA_STORE, ready.rowRecord, {...checks, prefix:ready.validationVersion === 1 ? scope : undefined});
    await inspectRecord(db, XHANDLE_IDB_CBA_STORE, ready.runRecord, {...checks, prefix:ready.validationVersion === 1 ? `${scope}:run:${fingerprint}` : undefined});
    if (inspected.kind !== 'array' || (ready.rowCount !== undefined && ready.rowCount !== inspected.count)) throw new Error('Completed analysis row count does not match its publication.');
    const rowCount = inspected.count;
    // Compatibility callers explicitly requesting rows still hydrate once,
    // before commit, so read failure cannot be reported after a successful save.
    const rows = summaryOnly ? undefined : await hydrateRecord(db, XHANDLE_IDB_CBA_STORE, ready.rowRecord, {signal});
    const assuranceSequence=await rawRecord(db,XHANDLE_IDB_CBA_STORE,`${scope}:assurance:sequence`) || 0;
    const beforeRows=assuranceSequence?await rawRecord(db,XHANDLE_IDB_CBA_STORE,scope):null;
    const beforeCount=assuranceSequence?(await inspectRecord(db,XHANDLE_IDB_CBA_STORE,beforeRows,{signal})).count:0;
    const publishedMetadata={...ready.metadata,rowCount,updatedAt:new Date().toISOString(),storageSaved:true,storageError:''};
    delete publishedMetadata.assuranceBaselineSha;delete publishedMetadata.assuranceUpdate;delete publishedMetadata.automaticAssurance;
    if (publishedMetadata.followOnRunId) {
      publishedMetadata.followOnArchitectureIdentity = architectureFollowOnIdentity(publicationIdentity(ready.rowRecord, ready.runRecord, false));
    }
    // Validate all chunks before changing the active pointer. Retry only transient aborts.
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw new DOMException('Analysis cancelled.', 'AbortError');
      const tx = db.transaction(XHANDLE_IDB_CBA_STORE, 'readwrite'), store = tx.objectStore(XHANDLE_IDB_CBA_STORE);
      const done = transactionDone(tx); let failure;
      const stop = () => { try { tx.abort(); } catch {} };
      signal?.addEventListener('abort', stop, {once:true});
      const current = store.get(scope);
      current.onsuccess = () => {
        try {
          if (revision(current.result?.value) !== ready.expected) throw Object.assign(new Error('Architecture was edited before publication. Saved analysis is retained; current edits were not overwritten.'), {code:'SOURCE_PUBLICATION_CONFLICT'});
          const oldRun = store.get(`${scope}:run`),oldMetadata=store.get(`${scope}:metadata`),oldSequence=store.get(`${scope}:assurance:sequence`);
          oldRun.onsuccess = () => {
            const deleted = store.get(`${scope}:storage-deleted`);
            deleted.onsuccess = () => {
              try {
                if (ready.baseIdentity && publicationIdentity(current.result?.value, oldRun.result?.value, deleted.result?.value) !== ready.baseIdentity) {
                  throw Object.assign(new Error('The saved architecture changed during analysis. Current results are preserved; start again from the current analysis.'), {code:'SOURCE_PUBLICATION_CONFLICT'});
                }
                if((oldSequence.result?.value || 0)!==assuranceSequence)throw Object.assign(new Error('Source version changed before publication. Retry the completed analysis save.'),{code:'SOURCE_PUBLICATION_CONFLICT'});
                if(assuranceSequence){
                  const addVersion=(id,kind,record,count)=>{
                    const summary={id,kind,createdAt:publishedMetadata.updatedAt,rowCount:count,commitSha:record.metadata?.assuranceBaselineSha || record.metadata?.commitSha || ''};
                    store.add({key:`${scope}:assurance:version:${id}`,value:{...record,summary}});
                    store.add({key:`${scope}:assurance:version:${id}:summary`,value:summary});
                  };
                  addVersion(assuranceSequence+1,'Before analysis',{rows:current.result.value,run:oldRun.result?.value,metadata:oldMetadata.result?.value},beforeCount);
                  addVersion(assuranceSequence+2,'Analyzed',{rows:ready.rowRecord,run:ready.runRecord,metadata:publishedMetadata},rowCount);
                  store.put({key:`${scope}:assurance:sequence`,value:assuranceSequence+2});
                }
                // Immutable pointer history reuses existing data; never duplicates the row array.
                if (current.result) store.put({key:`${scope}:history:${oldRun.result?.value?.root?.split(':$part:').pop() || 'legacy'}`,value:current.result.value});
                store.put({key:scope,value:ready.rowRecord});
                store.delete(`${scope}:storage-deleted`);
                store.delete(`${scope}:storage-cleanup-pending`);
                store.put({key:`${scope}:metadata`,value:{...ready.metadata,rowCount,updatedAt:publishedMetadata.updatedAt,storageSaved:true,storageError:'',
                  ...(publishedMetadata.followOnRunId ? {followOnArchitectureIdentity:publishedMetadata.followOnArchitectureIdentity} : {})}});
                store.put({key:`${scope}:run:${fingerprint}`,value:ready.runRecord});
                store.put({key:`${scope}:run`,value:ready.runRecord});
                store.delete(checkpointKey);
                store.delete(`${checkpointKey}:interruption`);
              } catch(error) {failure=error;stop();}
            };
          };
        } catch (error) { failure=error; stop(); }
      };
      try { await done; break; }
      catch (error) {
        if (failure) throw failure;
        if (signal?.aborted || error?.name !== 'AbortError' || attempt >= 2) throw error;
        await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
      } finally { signal?.removeEventListener('abort', stop); }
    }
    pendingInMemory.delete(checkpointKey); runInterruptions.delete(checkpointKey); changed(scope);
    return { ...(summaryOnly ? {rowCount} : {rows}), metadata:{...ready.metadata, rowCount, storageSaved:true, storageError:''}};
  } finally { db.close(); }
}

export async function readArchitectureCheckpoint(key, { previewOnly = false, signal } = {}) {
  if (!String(key).startsWith('functional-decomposition-checkpoint:')) throw new Error('Invalid checkpoint.');
  if (pendingInMemory.has(key)) {
    const payload = pendingInMemory.get(key);
    return {...payload, ...(previewOnly ? {rows:payload.rows.slice(0,50), rowCount:payload.rows.length} : {}), phase:'ready-to-publish', durable:false, ...(runInterruptions.has(key) ? {interruption:runInterruptions.get(key)} : {})};
  }
  const db = await openCbaIndexedDB({signal});
  try {
    const record = await rawRecord(db, XHANDLE_IDB_CBA_STORE, key, {signal});
    if (!record) return record;
    let value;
    if (previewOnly && isChunkedRecord(record)) {
      value = {};
      for (const field of ['scope','phase','completedPaths','totalFiles','failedFiles','updatedAt','rowRecord','runRecord','metadata','interruption','followOnRunId']) {
        value[field] = await readRecordProperty(db, XHANDLE_IDB_CBA_STORE, record, field, {signal});
      }
    } else value = await hydrateRecord(db, XHANDLE_IDB_CBA_STORE, record, {signal});
    const interruption = runInterruptions.get(key) || await readRecord(db, XHANDLE_IDB_CBA_STORE, `${key}:interruption`, {signal}) || value.interruption || null;
    if (previewOnly) {
      const rowsRecord = value.phase === 'ready-to-publish' ? value.rowRecord
        : await readRecordProperty(db, XHANDLE_IDB_CBA_STORE, record, 'rows', {signal, descriptorOnly:true}) || [];
      const rows = [], rowCount = await countRecordArray(db, XHANDLE_IDB_CBA_STORE, rowsRecord, {signal});
      for await (const batch of iterateRecordArray(db, XHANDLE_IDB_CBA_STORE, rowsRecord, {signal, limit:50})) rows.push(...batch);
      return {...value, rows, rowCount, ...(interruption ? {interruption} : {})};
    }
    if (value.phase === 'ready-to-publish') return {...value, rows:await hydrateRecord(db,XHANDLE_IDB_CBA_STORE,value.rowRecord,{signal}), run:await hydrateRecord(db,XHANDLE_IDB_CBA_STORE,value.runRecord,{signal}), ...(interruption ? {interruption} : {})};
    return interruption ? {...value, interruption} : value;
  } finally { db.close(); }
}

// A small separate record avoids rewriting/hydrating a large source checkpoint
// merely to explain why the run stopped. Failed storage still has a live reason.
export async function recordArchitectureInterruption(scope, key, interruption) {
  if (!String(key).startsWith(`functional-decomposition-checkpoint:${scope}:`)) throw new Error('Checkpoint does not belong to this project.');
  if (interruption) runInterruptions.set(key, interruption); else runInterruptions.delete(key);
  return queueArchitectureWrite(scope, async () => {
    const db = await openCbaIndexedDB();
    try {
      if (interruption) await writeRecord(db, XHANDLE_IDB_CBA_STORE, `${key}:interruption`, interruption);
      else { const tx=db.transaction(XHANDLE_IDB_CBA_STORE,'readwrite'), done=transactionDone(tx); tx.objectStore(XHANDLE_IDB_CBA_STORE).delete(`${key}:interruption`); await done; }
      changed();
      if (!pendingInMemory.has(key) && runInterruptions.get(key) === interruption) runInterruptions.delete(key);
    } finally { db.close(); }
  });
}
export async function readLatestArchitectureCheckpoint(scope, { followOnRunId } = {}) {
  if (!scope) return null;
  const db = await openCbaIndexedDB();
  try {
    const keys = await new Promise((resolve,reject) => {
      const output=[], request=db.transaction(XHANDLE_IDB_CBA_STORE,'readonly').objectStore(XHANDLE_IDB_CBA_STORE).openKeyCursor(IDBKeyRange.bound(`functional-decomposition-checkpoint:${scope}:`,`functional-decomposition-checkpoint:${scope}:\uffff`));
      request.onsuccess=()=>{const cursor=request.result;if(!cursor){resolve(output);return;}if(!isRecordPart(cursor.key))output.push(cursor.key);cursor.continue();};
      request.onerror=()=>reject(request.error);
    });
    for (const [key,value] of pendingInMemory) if(value.scope===scope && !keys.includes(key))keys.push(key);
    let latest=null;
    const publishedAt=await readRecordProperty(db,XHANDLE_IDB_CBA_STORE,await rawRecord(db,XHANDLE_IDB_CBA_STORE,`${scope}:run`),'publishedAt');
    for (const key of keys) {
      if (String(key).endsWith(':interruption')) continue;
      const value=await readArchitectureCheckpoint(key,{previewOnly:true});
      if (!value || value.scope!==scope)continue;
      const runId = value.followOnRunId || value.metadata?.followOnRunId;
      if (followOnRunId && runId !== followOnRunId) continue;
      const completed=value.completedPaths?.length || (value.phase==='ready-to-publish' ? value.totalFiles || value.metadata?.selectedFiles || 0 : 0);
      const updatedAt=value.interruption?.at || value.updatedAt || value.run?.publishedAt || '';
      if (value.phase!=='ready-to-publish' && (!completed && !value.failedFiles?.length && !value.interruption))continue;
      if (publishedAt && updatedAt<=publishedAt)continue;
      if (!latest || updatedAt>latest.updatedAt)latest={key,updatedAt,followOnRunId:runId,interruption:value.interruption,publicationReady:value.phase==='ready-to-publish',durable:value.durable!==false,completed,total:value.totalFiles || value.metadata?.selectedFiles || 0,failedFiles:value.failedFiles || [],rowCount:value.rowCount ?? value.rows?.length ?? 0,rows:(value.rows || []).slice(0,50)};
    }
    return latest;
  } finally {db.close();}
}

export async function readArchitectureMetadata(scope) {
  const db=await openCbaIndexedDB();
  try {return await readRecord(db,XHANDLE_IDB_CBA_STORE,`${scope}:metadata`) || null;} finally {db.close();}
}

// Presence checks only: do not hydrate large row trees or checkpoints. Even an
// empty stored record is conservatively treated as work until explicitly cleared.
export async function hasArchitectureConnectionWork(scopes) {
  const keys = [...new Set(scopes.filter(Boolean))];
  const memoryWork = () => keys.some(key => architectureWrites.has(key)) ||
    [...pendingInMemory.values()].some(value => keys.includes(value.scope));
  if (memoryWork()) return true;
  const db = await openCbaIndexedDB();
  try {
    for (const key of keys) {
      const prefixes = [key, `functional-decomposition-checkpoint:${key}:`];
      for (const prefix of prefixes) {
        const found = await new Promise((resolve, reject) => {
          const tx = db.transaction(XHANDLE_IDB_CBA_STORE, 'readonly');
          const request = tx.objectStore(XHANDLE_IDB_CBA_STORE).openKeyCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
          tx.onabort = () => reject(tx.error || new Error('Unable to inspect saved work.'));
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) { resolve(false); return; }
            if (prefix.endsWith(':') || cursor.key === key || String(cursor.key).startsWith(`${key}:`)) { resolve(true); return; }
            cursor.continue();
          };
        });
        if (found) return true;
      }
    }
    return memoryWork();
  } finally { db.close(); }
}

export function writeCbaRowsToIndexedDB(...args) {
  return queueArchitectureWrite(args[0], async () => {
    const saved = await writeCbaRowsToIndexedDBNow(...args);
    if (saved) unsavedRowWrites.delete(args[0]);
    else if (!args[2]?.signal?.aborted) unsavedRowWrites.set(args[0], args);
    return saved;
  });
}

export function writeImportedArchitectureRunRecords(...args) {
  return queueArchitectureWrite(args[0], () => writeImportedArchitectureRunRecordsNow(...args));
}

export function prepareArchitecturePublication(...args) {
  return queueArchitectureWrite(args[0], () => prepareArchitecturePublicationNow(...args));
}

export function recoverArchitecturePublication(...args) {
  return queueArchitectureWrite(args[0], () => recoverArchitecturePublicationNow(...args));
}

export async function flushProjectArchitectureWrites(projectId) {
  const prefix = `cba:${projectId}:`;
  while([...catalogOperations.keys()].some(key=>key.startsWith(prefix)))await Promise.all([...catalogOperations].filter(([key])=>key.startsWith(prefix)).flatMap(([,operations])=>[...operations]).map(operation=>operation.catch(()=>{})));
  while ([...architectureWrites.keys()].some(key=>key.startsWith(prefix))) await Promise.all([...architectureWrites].filter(([key])=>key.startsWith(prefix)).map(([,promise])=>promise));
  if ([...unsavedRowWrites.keys()].some(key => key.startsWith(prefix))) throw new Error('Some architecture edits have not been saved. Retry saving before exporting.');
  if ([...pendingInMemory.values()].some(value=>value.scope.startsWith(prefix))) throw new Error('Completed architecture results are not saved yet. Retry publication before exporting.');
}

export async function saveArchitectureBeforeUpdate() {
  while(catalogOperations.size)await Promise.all([...catalogOperations.values()].flatMap(operations=>[...operations]).map(operation=>operation.catch(()=>{})));
  while (architectureWrites.size) await Promise.all([...architectureWrites.values()]);
  if (runningScopes.size) throw new Error('An architecture analysis has not finished pausing.');
  for (const [key, args] of [...unsavedRowWrites]) {
    if (deletedArchitectureSourceKey(key)) { unsavedRowWrites.delete(key); continue; }
    if (!await writeCbaRowsToIndexedDB(...args)) throw new Error('Some architecture edits could not be saved.');
  }
  for (const [checkpointKey, payload] of [...pendingInMemory]) {
    try {
      await prepareArchitecturePublication(payload.scope, payload.rows, payload.run, payload.metadata, checkpointKey, payload.previousRows);
    } catch (error) {
      // A publication conflict can still save a complete recovery checkpoint.
      // Preserve current analyst edits and let the normal recovery UI resolve it.
      if (error.code !== 'SOURCE_PUBLICATION_CONFLICT' || pendingInMemory.has(checkpointKey)) throw error;
    }
  }
  if (pendingInMemory.size) throw new Error('Completed architecture results are not saved yet.');
}


// Catalog reads are serialized with local publications. Alternative source keys
// retain the same primary/deletion/empty-record semantics as ordinary reads.
export function readFirstArchitectureHazardSource(keys,options={}) {
  const unique=[...new Set(keys.filter(Boolean))];
  if(unique.some(key=>cleaningScopes.has(key) || deletedArchitectureSourceKey(key)))return Promise.reject(new Error('Saved architecture cleanup or deletion is in progress.'));
  const operation=Promise.resolve().then(()=>readFirstArchitectureHazardSourceNow(unique,options));
  for(const key of unique){if(!catalogOperations.has(key))catalogOperations.set(key,new Set());catalogOperations.get(key).add(operation);}
  const release=()=>{for(const key of unique){const pending=catalogOperations.get(key);pending?.delete(operation);if(!pending?.size)catalogOperations.delete(key);}};
  operation.then(release,release);return operation;
}
async function readFirstArchitectureHazardSourceNow(keys,{catalogOnly=false,selectedKeys,signal,onMetrics,onProgress,onRows}={}) {
  const unique=[...new Set(keys.filter(Boolean))];
  if(!unique.length)return {rows:[],groups:[],found:false};
  if(signal?.aborted)throw new DOMException('Loading architecture cancelled.','AbortError');
  const pending=Promise.all(unique.map(flushArchitectureWrites));
  let abort;
  try{await withHazardDiagnostic('hazard.catalog.wait-writes',()=>Promise.race([pending,new Promise((resolve,reject)=>{abort=()=>reject(new DOMException('Loading architecture cancelled.','AbortError'));signal?.addEventListener('abort',abort,{once:true});})]),{total:unique.length});}
  finally{signal?.removeEventListener('abort',abort);}
  const db=await withHazardDiagnostic('hazard.catalog.open-database',()=>openCbaIndexedDB({signal}));
  try{
    if(await withHazardDiagnostic('hazard.catalog.check-deletion',()=>rawRecord(db,XHANDLE_IDB_CBA_STORE,`${unique[0]}:storage-deleted`,{signal})))return {key:unique[0],rows:[],groups:[],found:true};
    for(const key of unique){
      let record=await withHazardDiagnostic('hazard.catalog.read-source',()=>rawRecord(db,XHANDLE_IDB_CBA_STORE,key,{signal}),{batchStart:unique.indexOf(key),total:unique.length});
      if(!isChunkedRecord(record) && !Array.isArray(record)){diagnosticCheckpoint('hazard.catalog.record-missing','complete',{batchStart:unique.indexOf(key)});continue;}
      diagnosticCheckpoint(Array.isArray(record)?'hazard.catalog.legacy-record':'hazard.catalog.chunked-record','complete',Array.isArray(record)?{sourceRows:record.length}:{});
      // Old single-value records cannot be selectively read by IndexedDB.
      // Migrate once, with writeRecord's optimistic revision guard; preserve data.
      if(Array.isArray(record)){
        // A format-only revision change must not invalidate an in-flight or
        // paused publication's optimistic baseline/checkpoint identity.
        if(runningScopes.has(key) || [...pendingInMemory.values()].some(value=>value.scope===key) || await readLatestArchitectureCheckpoint(key))throw new Error('Finish or restore the pending architecture analysis before preparing scoped loading. Existing analysis and checkpoints are preserved.');
        record=await withHazardDiagnostic('hazard.catalog.migrate-record',()=>writeRecord(db,XHANDLE_IDB_CBA_STORE,key,record,{signal}),{sourceRows:record.length});
      }
      const entire=!catalogOnly && selectedKeys===undefined;
      const catalog=await ensureArchitectureHazardCatalog(db,XHANDLE_IDB_CBA_STORE,key,record,{signal,allowedScopes:unique,onProgress,catalogOnly:catalogOnly || entire});
      await withHazardDiagnostic('hazard.catalog.verify-revision',async()=>{
        const current=await rawRecord(db,XHANDLE_IDB_CBA_STORE,key,{signal});
        if(current?.root!==record.root || await rawRecord(db,XHANDLE_IDB_CBA_STORE,`${unique[0]}:storage-deleted`,{signal}))throw Object.assign(new Error('Architecture changed while preparing the selected scope. Refresh sources and retry.'),{code:'SOURCE_PUBLICATION_CONFLICT'});
      });
      const summary={key,found:true,groups:catalog.groups.map(({entriesRecord,...group})=>group),sourceRows:catalog.sourceRows,error:catalog.error,revision:record.root};
      if(catalogOnly)return summary;
      const result=await withHazardDiagnostic('hazard.catalog.load-selected-rows',()=>entire
        ? readEntireArchitectureHazardSource(db,XHANDLE_IDB_CBA_STORE,record,unique,{signal,onMetrics,onRows:count=>onRows?.(count,catalog.sourceRows)})
        : readArchitectureHazardSelection(db,XHANDLE_IDB_CBA_STORE,record,catalog,selectedKeys,{signal,onMetrics,onRows}));
      const latest=await rawRecord(db,XHANDLE_IDB_CBA_STORE,key,{signal});
      if(latest?.root!==record.root || await rawRecord(db,XHANDLE_IDB_CBA_STORE,`${unique[0]}:storage-deleted`,{signal}))throw Object.assign(new Error('Architecture changed while loading the selected scope. Refresh sources and retry.'),{code:'SOURCE_PUBLICATION_CONFLICT'});
      return {...summary,...result};
    }
    return {key:unique[0],found:false,rows:[],groups:[]};
  }finally{db.close();}
}
