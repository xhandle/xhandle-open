/* global globalThis */
import { createHazardGraphTransport, largeHazardMessage } from './hazardMessageGraph';
import * as storage from '../features/project-hazard-analysis/projectHazardAnalysisStorageCore';
import { refreshProjectHaraSheets } from '../features/project-hazard-analysis/projectHara';
import { recoveryRecord } from './recoveryDatabase';

const operations = Object.fromEntries([
  'checkpointHazardAnalysis', 'deleteProjectHazardAnalysisRecord', 'listHazardAnalysisRevisions',
  'loadProjectHazardAnalysisRecord', 'loadProjectHazardAnalysisRecordState', 'readHazardAnalysisRevision',
  'releaseHazardCheckpoint', 'restoreHazardAnalysisRevision', 'saveHazardAnalysis',
  'saveProjectHazardAnalysisRecord', 'switchProjectHazardMethod', 'resetLocalRevisionTracking',
  'loadProjectHazardReuseState', 'saveProjectStpaFoundation', 'clearProjectHazardMethodResults', 'restoreProjectHazardMethodState',
].map(name => [name, storage[name]]));
operations.recoveryRecord = recoveryRecord;
operations.refreshProjectHara = (summary, options) => refreshProjectHaraSheets({ Summary: summary }, options);
const waiting = [], ready = new Map();
let draining = false;
const drain = async () => {
  if (draining) return;
  draining = true;
  try {
    while (waiting.length && ready.has(waiting[0])) {
      const id = waiting.shift(), request = ready.get(id); ready.delete(id);
      // Keep read results and complete workbook copies from accumulating while
      // an earlier response is still being acknowledged by the renderer.
      await dispatch(id, request.operation, request.args);
    }
  } finally { draining = false; }
};
const transport = createHazardGraphTransport(data => globalThis.postMessage(data), (id, args, meta) => {
  ready.set(id, { operation: meta.operation, args }); drain();
}, id => waiting.push(id), id => {
  const index = waiting.indexOf(id); if (index >= 0) waiting.splice(index,1);
  ready.delete(id); drain();
});
async function dispatch(id, operation, args) {
  try {
    if (!Object.hasOwn(operations, operation)) throw new Error('Unknown hazard storage operation.');
    const result = await operations[operation](...args);
    if (largeHazardMessage(result)) await transport.send(id, result);
    else globalThis.postMessage({ id, result });
  } catch (error) { globalThis.postMessage({ id, error: error.message || String(error) }); }
}
globalThis.onmessage = ({ data }) => {
  try {
    if (transport.receive(data)) return;
    waiting.push(data.id); ready.set(data.id, data); drain();
  } catch (error) { globalThis.postMessage({ id: data.id, error: error.message }); }
};
