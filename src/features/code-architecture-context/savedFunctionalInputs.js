import { isChunkedRecord } from '../code-architecture-storage/chunkedRecord';
import { fitsArchiveLine } from '../code-architecture-transfer/archiveValueStream';
import { createSavedFunctionalInputReader } from './savedFunctionalInputReader';
import createFunctionalInputWorker from './createFunctionalInputWorker';
import { requestInputWorker } from './functionalInputPool';

// Each worker hydrates one row at a time with a byte-limited cache. Only
// descriptors and legacy keys cross the worker boundary. Inline legacy rows
// and unusually large descriptors stay in the caller's storage context.
export async function scanSavedFunctionalInputs(db, store, descriptors, { signal, onBatch }) {
  const width = typeof Worker !== 'undefined' && descriptors.length >= 64
    ? Math.max(1, Math.min(navigator.deviceMemory >= 4 ? 4 : 2, Math.floor((navigator.hardwareConcurrency || 2) / 2)))
    : 1;
  const maxRowBytes = width > 1 ? 8 * 1024 * 1024 : undefined;
  const deferred = [];
  let next = 0, stopped = false;
  async function lane() {
    let worker, readLocal;
    try {
      if (width > 1) {
        try { worker = createFunctionalInputWorker(); } catch { /* browser fallback */ }
      }
      while (!stopped && next < descriptors.length) {
        if (signal?.aborted) throw new DOMException('Architecture validation cancelled.', 'AbortError');
        const start = next;
        const batch = descriptors.slice(start, start + 32);
        next += batch.length;
        let keys;
        if (worker && batch.every(isChunkedRecord) && fitsArchiveLine(batch, 128 * 1024)) {
          try {
            keys = await requestInputWorker(worker, { database: db.name, store, descriptors: batch, maxRowBytes }, batch.length, signal, true);
          } catch {
            worker.terminate();
            worker = null;
          }
        }
        if (signal?.aborted) throw new DOMException('Architecture validation cancelled.', 'AbortError');
        if (!keys) {
          readLocal ||= createSavedFunctionalInputReader(db, store, { signal, maxRowBytes });
          keys = await readLocal(batch);
        }
        keys.forEach((key, offset) => { if (key === null) deferred.push(start + offset); });
        onBatch(start, keys);
      }
    } catch (error) {
      stopped = true;
      throw error;
    } finally { worker?.terminate(); }
  }
  const results = await Promise.allSettled(Array.from({ length: width }, lane));
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  if (deferred.length) {
    // Legacy rows have no size metadata. Oversized rows are retried one at a
    // time after all workers release their hydration and serialization memory.
    const read = createSavedFunctionalInputReader(db, store, { signal });
    for (const index of deferred) onBatch(index, await read([descriptors[index]]));
  }
  if (signal?.aborted) throw new DOMException('Architecture validation cancelled.', 'AbortError');
}
