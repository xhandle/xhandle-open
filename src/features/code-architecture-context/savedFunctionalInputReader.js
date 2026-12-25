import { createRecordRowVisitor } from '../code-architecture-storage/chunkedRecord';
import { createFunctionalInputReader } from './functionalInputReader';

export function createSavedFunctionalInputReader(db, store, { signal, maxRowBytes } = {}) {
  const visit = createRecordRowVisitor(db, store, {
    signal, maxRowBytes, immutableEvidence: true, sharedEvidenceLimit: 64, sharedEvidenceBytes: 8 * 1024 * 1024,
  });
  const readInput = createFunctionalInputReader({ signal, immutableStorageEvidence: true });
  return async descriptors => {
    const keys = [];
    await visit(descriptors, async row => { keys.push(await readInput(row)); }, () => keys.push(null));
    return keys;
  };
}
