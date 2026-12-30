import requestHazardRows from '../features/code-architecture-hazard-analysis/requestHazardRows';
import {PAGED_HAZARD} from '../features/code-architecture-hazard-analysis/hazardRowIndex';

// The index belongs to the saved run, independent of CSCI, page, or
// abstraction. Share in-flight reads and keep only the latest completed index.
const prepared = new Map();
export default function prepareDiagramHazards(run) {
  const descriptor = run[PAGED_HAZARD];
  const key = descriptor ? JSON.stringify([run.id, descriptor.generation, descriptor.revision]) : run;
  let entry = prepared.get(key);
  if (!entry) {
    const controller = new AbortController();
    entry = {controller, readers: 0, complete: false};
    entry.promise = requestHazardRows(run, {
      operation: 'diagramSafety', targets: [], includeAssociations: true, signal: controller.signal,
    }).then(result => {
      entry.complete = true;
      if (prepared.get(key) === entry) {
        for (const [otherKey, other] of prepared) {
          if (otherKey !== key && other.complete) prepared.delete(otherKey);
        }
      }
      return result;
    }).catch(error => {
      if (prepared.get(key) === entry) prepared.delete(key);
      throw error;
    });
    prepared.set(key, entry);
  }
  entry.readers++;
  return {
    promise: entry.promise,
    release() {
      entry.readers--;
      // A view switching in the same render can take over the shared read.
      if (!entry.readers && !entry.complete) queueMicrotask(() => {
        if (entry.readers || entry.complete || prepared.get(key) !== entry) return;
        prepared.delete(key);
        entry.controller.abort();
      });
    },
  };
}
