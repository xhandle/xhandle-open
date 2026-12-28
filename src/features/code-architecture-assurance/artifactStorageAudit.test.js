// Production storage adapter with IndexedDB transactions supplied by fake-indexeddb.
import { IDBFactory, IDBDatabase, IDBObjectStore } from 'fake-indexeddb';
import { serialize, deserialize } from 'v8';
import { loadArtifactRows, loadArtifactRowsAsync, readArtifactStorageRevision, readSavedArtifactRows, saveArtifactRowsAsync, storageKeyFor } from './artifactUtils';
const kind = 'software-requirements';
const fresh = [{ id: 'SWR-001', requirementText: 'The software shall retain the command.' }];
const key = storageKeyFor(kind, 'audit', 'repo');
const load = () => loadArtifactRowsAsync(kind, 'audit', 'repo');
const save = rows => saveArtifactRowsAsync(kind, 'audit', 'repo', rows);

test.each(['system-requirements','subsystem-requirements','design-elements'])('%s commits large results with only one chunk write outstanding', async target => {
  const original = IDBObjectStore.prototype.put;
  let outstanding = 0, peak = 0;
  jest.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function(value, ...args) {
    const request = original.call(this, value, ...args);
    if (value.parentKey && value.rows) {
      peak = Math.max(peak, ++outstanding);
      request.addEventListener('success', () => outstanding--);
    }
    return request;
  });
  const rows = Array.from({length:6},(_,i)=>({id:`R-${i}`,requirementText:'x'.repeat(200000)}));
  await saveArtifactRowsAsync(target, 'single-write', 'repo', rows);
  expect(peak).toBe(1);
  expect(await loadArtifactRowsAsync(target, 'single-write', 'repo')).toEqual(rows);
});

test('failure in a later streamed chunk rolls back earlier chunks and preserves the previous revision', async () => {
  await save(fresh);
  const original = IDBObjectStore.prototype.put;
  let chunks = 0;
  jest.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function(value, ...args) {
    if (value.parentKey && ++chunks === 2) throw new Error('Injected second chunk failure');
    return original.call(this, value, ...args);
  });
  const replacement = Array.from({length:6}, (_,i)=>({id:`R-${i}`,requirementText:'x'.repeat(200000)}));
  await expect(save(replacement)).rejects.toThrow(/could not be saved/);
  // New module simulates a fresh renderer, without the intentional unsaved-work cache.
  jest.resetModules();
  const reloaded = require('./artifactUtils');
  localStorage.removeItem(key);
  expect(await reloaded.loadArtifactRowsAsync(kind, 'audit', 'repo')).toEqual(fresh);
});
const originalIndexedDB = global.indexedDB;
const originalClone = global.structuredClone;
beforeEach(() => {
  global.indexedDB = new IDBFactory();
  global.structuredClone = value => deserialize(serialize(value));
  localStorage.clear();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); global.indexedDB = originalIndexedDB; global.structuredClone = originalClone; });
async function editRecords(edit) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('xhandle-code-architecture-assurance', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('artifactRows', 'readwrite');
      edit(tx.objectStore('artifactRows'));
      tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
function failWrites() {
  const original = IDBDatabase.prototype.transaction;
  return jest.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (store, mode, ...rest) {
    if (mode === 'readwrite') throw new Error('Injected write failure');
    return original.call(this, store, mode, ...rest);
  });
}
test('an assurance write cannot replace a newer requirements revision or its displayed rows', async () => {
  await save(fresh);
  const expectedRevision = await readArtifactStorageRevision(kind, 'audit', 'repo');
  const edited = [{ ...fresh[0], linkedTests:'Fixture test' }];
  await save(edited);
  await expect(saveArtifactRowsAsync(kind, 'audit', 'repo', [], { expectedRevision })).rejects.toMatchObject({
    code:'ARTIFACT_WRITE_CONFLICT',
  });
  expect(await load()).toEqual(edited);
});
test('an assurance write leaves unsaved manual edits and the last persisted requirements available', async () => {
  await save(fresh);
  const expectedRevision = await readArtifactStorageRevision(kind, 'audit', 'repo');
  const edited = [{ ...fresh[0], linkedTests:'Fixture test' }];
  const database = failWrites();
  const fallback = jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Synthetic storage failure'); });
  try { await expect(save(edited)).rejects.toThrow('could not be saved'); }
  finally { database.mockRestore(); fallback.mockRestore(); }
  await expect(readSavedArtifactRows(kind, 'audit', 'repo', {})).resolves.toEqual(fresh);
  await expect(saveArtifactRowsAsync(kind, 'audit', 'repo', [], { expectedRevision })).rejects.toMatchObject({
    code:'ARTIFACT_WRITE_CONFLICT',
  });
  await expect(load()).resolves.toEqual(edited);
  await expect(readSavedArtifactRows(kind, 'audit', 'repo', {})).resolves.toEqual(fresh);
});
test('new fallback supersedes old empty database data, including after module reload', async () => {
  await save([]);
  const failure = failWrites();
  await save(fresh);
  expect(await load()).toEqual(fresh);
  jest.resetModules();
  const reloaded = require('./artifactUtils');
  expect(await reloaded.loadArtifactRowsAsync(kind, 'audit', 'repo')).toEqual(fresh);
  failure.mockRestore();
});
test('repeated fallback writes, explicit clearing and database recovery preserve newest revision', async () => {
  await save(fresh);
  const failure = failWrites();
  await save([{ ...fresh[0], requirementText: 'Changed' }]);
  await save([]);
  expect(await load()).toEqual([]);
  failure.mockRestore();
  await save(fresh);
  expect(await load()).toEqual(fresh);
});
test('missing chunk rejects instead of silently returning empty rows', async () => {
  await save(fresh); localStorage.removeItem(key);
  await editRecords(store => store.delete(`${key}:chunk:0`));
  await expect(load()).rejects.toThrow(/incomplete or damaged/);
});
test('row count mismatch rejects and a matching complete fallback recovers a missing chunk', async () => {
  await save(fresh);
  await editRecords(store => store.delete(`${key}:chunk:0`));
  expect(await load()).toEqual(fresh);
  localStorage.removeItem(key);
  await editRecords(store => store.put({key:`${key}:chunk:0`, parentKey:key, rows:[]}));
  await expect(load()).rejects.toThrow(/incomplete or damaged/);
});
test('serialized writes and save notifications observe the last complete result', async () => {
  const notifications = [];
  const listener = () => notifications.push(load());
  window.addEventListener('xhandle:code-architecture-assurance:changed', listener);
  try {
    await Promise.all([save(fresh), save([]), save(fresh)]);
    expect(await load()).toEqual(fresh);
    expect((await Promise.all(notifications)).every(rows => rows.length === 1)).toBe(true);
  } finally { window.removeEventListener('xhandle:code-architecture-assurance:changed', listener); }
});
test('multi-chunk results reload without a local cache', async () => {
  const large = Array.from({length:4}, (_,index) => ({id:`SWR-${index}`,requirementText:'x'.repeat(250000)}));
  await save(large);
  expect(localStorage.getItem(key)).toBeNull();
  expect(await load()).toEqual(large);
});
test('oversized results remain durable without a memory cache and load one chunk at a time', async () => {
  const large = Array.from({length:20}, (_,index) => ({id:`SWR-${index}`,requirementText:'x'.repeat(250000)}));
  await save(large);
  expect(localStorage.getItem(key)).toBeNull();
  expect(loadArtifactRows(kind, 'audit', 'repo')).toEqual([]);
  const original = IDBObjectStore.prototype.get;
  let outstanding = 0, peak = 0;
  jest.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function(recordKey) {
    const request = original.call(this, recordKey);
    if (String(recordKey).includes(':chunk:')) {
      peak = Math.max(peak, ++outstanding);
      request.addEventListener('success', () => outstanding--);
    }
    return request;
  });
  expect(await load()).toEqual(large);
  expect(peak).toBe(1);
  expect(loadArtifactRows(kind, 'audit', 'repo')).toEqual([]);
});
test('legacy array records remain readable', async () => {
  await save([]);
  await editRecords(store => store.put({key, rows:fresh}));
  localStorage.removeItem(key);
  expect(await load()).toEqual(fresh);
});
test('failed clear rejects if neither backend can commit and retains prior data', async () => {
  await save(fresh);
  failWrites();
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Quota'); });
  await expect(save([])).rejects.toThrow(/could not be saved/);
  expect(JSON.parse(localStorage.getItem(key)).rows).toEqual(fresh);
  expect(await load()).toEqual([]);
});
