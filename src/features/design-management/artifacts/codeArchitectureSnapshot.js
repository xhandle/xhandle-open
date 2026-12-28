import { openCbaIndexedDB } from '../../code-architecture-assurance/codeArchitectureStorage';
import { functionalDiagramStorageKey } from '../../../components/functionalDiagramIdentity';
import { csciOverviewStorageKey, CSCI_OVERVIEW_LAYOUT_FIELDS } from '../../../components/csciOverview';

export function codePresentationKey(source, repo, rows, overview = false) {
  const scope = JSON.stringify([source.projectId, repo.sourceType || '', repo.sourceId || repo.repoId || source.repoId, repo.branch || 'main']);
  // FunctionalDecompositionTable currently uses its default repo/branch props
  // for the CSU canvas; Functional has a repository-scoped layout identity.
  return source.abstraction === 'functional' || (overview && rows.length && rows.every(row => row.functionalModel))
    ? functionalDiagramStorageKey(scope, rows) : 'diagram:github:repo:main';
}

export function captureCodePresentation(source, repo, rows, storage) {
  return readCodePresentation(source, codePresentationKey(source, repo, rows), storage);
}

export async function readCodePresentation(source, key, storage, overviewStarts) {
  if (overviewStarts) {
    const overviewLayouts = Object.fromEntries(overviewStarts.map(firstGroup => {
      const prefix = csciOverviewStorageKey(key, firstGroup);
      const saved = CSCI_OVERVIEW_LAYOUT_FIELDS.map(suffix => [suffix, storage.getItem(prefix + suffix)]);
      return [firstGroup, Object.fromEntries(saved.filter(([, value]) => value != null))];
    }));
    return { version: 1, overviewLayouts };
  }
  const positionKey = source.abstraction === 'functional' ? `${key}:function-spacing-v3` : key;
  const db = await openCbaIndexedDB();
  let positions = [];
  try {
    if (db.objectStoreNames.contains('diagram_positions')) positions = await new Promise((resolve, reject) => {
      const request = db.transaction('diagram_positions', 'readonly').objectStore('diagram_positions').get(positionKey);
      request.onsuccess = () => resolve(request.result?.value || []);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
  const read = (suffix, fallback) => { try { return JSON.parse(storage.getItem(key + suffix) || 'null') || fallback; } catch { return fallback; } };
  return { version: 1, positions, notes: read(':notes:v1', []), comments: read(':comments:v1', []), routing: read(':csu-edge-routing', {}) };
}
