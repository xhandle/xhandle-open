import { openCbaIndexedDB, XHANDLE_IDB_CBA_STORE as store } from '../../code-architecture-assurance/codeArchitectureStorage';
import { putRawRecord, rawRecord } from '../../code-architecture-storage/chunkedRecord';
import { semanticHash } from './artifactModel';
import { readCodePresentation } from './codeArchitectureSnapshot';
import { usesCompactEvidence } from './evidenceFingerprint';

const MAX_SCOPES = 24;

// A saved tree root identifies immutable code rows. The chosen alias and
// deletion marker are rechecked by readFirstCbaRowsFromIndexedDB even on a hit.
export function architectureEvidenceCache(source, provenance, primary, session, storage, signal) {
  const scope = semanticHash([primary, source, provenance]);
  const keyFor = key => `${key}:artifact-diagram-fingerprints:v4`;
  const readScopes = async (db, key, root) => {
    const record = await rawRecord(db, store, keyFor(key), { signal });
    return record?.session === session && record.root === root && Array.isArray(record.scopes) ? record.scopes : [];
  };
  return {
    async read(db, key, root) {
      const saved = (await readScopes(db, key, root)).find(entry => entry.scope === scope);
      return usesCompactEvidence(saved?.reference?.diagramHash) ? saved : null;
    },
    async reference(saved) {
      const presentation = await readCodePresentation(source, saved.positionKey, storage, saved.overviewStarts);
      return semanticHash(presentation) === saved.presentationHash ? saved.reference : null;
    },
    async save(key, root, positionKey, diagram, overviewStarts) {
      const { snapshot, ...reference } = diagram;
      let db;
      try {
        db = await openCbaIndexedDB({ signal });
        const scopes = (await readScopes(db, key, root)).filter(entry => entry.scope !== scope).slice(0, MAX_SCOPES - 1);
        scopes.unshift({ scope, positionKey, overviewStarts, reference, presentationHash: semanticHash(snapshot.codeNative) });
        await putRawRecord(db, store, keyFor(key), { session, root, scopes });
      } catch (error) {
        if (signal?.aborted) throw error;
        // Cache writes are optional, including when browser storage is full.
      } finally { db?.close(); }
    },
  };
}
