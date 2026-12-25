/* global globalThis */
import { readArtifactCsciGroups } from './codeCsciCatalog';

globalThis.onmessage = async ({ data: { payload } }) => {
  try {
    const result = await readArtifactCsciGroups(payload.keys, {
      onProgress: progress => globalThis.postMessage({ progress }),
    });
    globalThis.postMessage({ result });
  } catch (error) {
    globalThis.postMessage({ error: { name: error.name, message: error.message, code: error.code } });
  }
};
