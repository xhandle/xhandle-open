import createArtifactWorker from './createArtifactWorker';
import createCsciCatalogWorker from './createCsciCatalogWorker';
import { usesCompactEvidence } from './evidenceFingerprint';
import { sourcePreparationMessage } from './generationProgress';

// Scope the memory budget to evidence-heavy operations. Provider admission
// is independent, and catalog reads retain their own slot.
const generation = { queue: [], active: 0, limit: 2, create: createArtifactWorker };
const summaries = { queue: [], active: 0, limit: 1, create: createArtifactWorker };
const catalogs = { queue: [], active: 0, limit: 1, create: createCsciCatalogWorker };
let sourceSession;
const abortError = () => new DOMException('Artifact processing was cancelled.', 'AbortError');
function pump(lane) {
  while (lane.active < lane.limit && lane.queue.length) {
    const index = lane.queue.findIndex(work => lane.active + work.slots <= lane.limit);
    if (index < 0) return;
    lane.queue.splice(index, 1)[0].start();
  }
}
export function requestArtifactWorker(operation, payload, { signal, timeoutMs = 120000, onProgress } = {}) {
  const lane = operation === 'csci-catalog' ? catalogs : operation === 'project-overview' ? summaries : generation;
  const config = payload?.config || payload?.program?.members?.find(member => member.id === payload.artifactId)?.config;
  const architecture = config?.architectureSources?.length || config?.csciScope;
  const fullSourceRead = ['sources', 'project-prepare-document'].includes(operation) ||
    (operation === 'source-hash' && !(payload.reuseEvidence && usesCompactEvidence(payload.expectedHash)));
  const slots = operation === 'project-trace' || operation === 'project-finish-generation' ||
    (architecture && fullSourceRead) ? lane.limit : 1;
  return new Promise((resolve, reject) => {
    let worker, timer, started = false, finished = false, previousProgress, lastProgress;
    const hazard = ['hazard-tracking-list', 'safety-requirements'].includes(payload?.config?.templateId);
    const timeout = () => {
      const message = operation.startsWith('trace-') ? 'Traceability assessment timed out. Saved assessments are retained; retry or narrow the bound scope.'
        : operation === 'hazard-availability' ? 'Checking saved hazard analysis timed out. Retry the source check.'
        : hazard ? 'Reading saved hazard analysis timed out. Saved draft work is retained; retry the source check.'
        : 'Background artifact processing timed out. Saved work is retained; retry to resume.';
      finish(new Error(lastProgress ? `${message} Last progress: ${sourcePreparationMessage(lastProgress)}.` : message));
    };
    const armTimeout = () => { clearTimeout(timer); timer = setTimeout(timeout, timeoutMs); };
    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      worker?.terminate();
      if (started) lane.active -= slots;
      else { const index = lane.queue.indexOf(work); if (index >= 0) lane.queue.splice(index, 1); }
      if (error) reject(error); else resolve(result);
      pump(lane);
    };
    const cancel = () => finish(abortError());
    const start = () => {
      started = true; lane.active += slots;
      armTimeout();
      try {
        worker = lane.create();
        worker.onmessage = ({ data }) => {
          if (finished) return;
          if (data.progress) {
            const progress = JSON.stringify(data.progress);
            if (progress !== previousProgress) {
              previousProgress = progress;
              lastProgress = data.progress;
              armTimeout();
              onProgress?.(data.progress);
            }
            return;
          }
          if (data.error) finish(Object.assign(new Error(data.error.message), { name: data.error.name, code: data.error.code, artifactStage: data.error.artifactStage }));
          else finish(null, data.result);
        };
        worker.onerror = event => { event.preventDefault?.(); finish(new Error('Background artifact processing failed. Reload xHandle and retry.')); };
        worker.onmessageerror = () => finish(new Error('The background artifact result could not be read. Retry the operation.'));
        if (['sources', 'source-hash', 'project-prepare-document', 'project-finish-generation'].includes(operation) && typeof crypto !== 'undefined') {
          sourceSession ||= crypto.randomUUID?.();
        }
        worker.postMessage({ operation, payload, sourceSession });
      } catch (error) { finish(error); }
    };
    if (signal?.aborted) { reject(abortError()); return; }
    const work = { start, slots };
    signal?.addEventListener('abort', cancel, { once: true });
    lane.queue.push(work); pump(lane);
  });
}
