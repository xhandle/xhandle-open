/* global globalThis */
import { digest } from './functionalDigest';
import { createSavedFunctionalInputReader } from './savedFunctionalInputReader';
import { requestValue } from '../code-architecture-storage/chunkedRecord';

let readSaved;
globalThis.onmessage = async ({ data }) => {
  try {
    if (Array.isArray(data)) {
      globalThis.postMessage(data.map(value => digest(JSON.stringify(value))));
      return;
    }
    if (!readSaved) {
      const db = await requestValue(indexedDB.open(data.database));
      db.onversionchange = () => db.close();
      readSaved = createSavedFunctionalInputReader(db, data.store, { maxRowBytes: data.maxRowBytes });
    }
    globalThis.postMessage(await readSaved(data.descriptors));
  } catch {
    globalThis.postMessage(null);
  }
};
