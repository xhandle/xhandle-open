import { IDBFactory } from 'fake-indexeddb';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import { serialize, deserialize } from 'v8';
import { architectureRows } from '../../code-architecture-context/architectureSourceScope';
import { restoreFunctionalCsvSnapshot } from '../../code-architecture-context/functionalModel';
import { openCbaIndexedDB, readFirstCbaRowsFromIndexedDB, writeCbaRowsToIndexedDB, XHANDLE_IDB_CBA_STORE as store } from '../../code-architecture-assurance/codeArchitectureStorage';
import { putRawRecord, rawRecord, writeRecord } from '../../code-architecture-storage/chunkedRecord';
import { scanArchitectureScopes } from '../../../components/architectureSceneScope';
import { csciSourceRows, filterCsciRows, readCodeCsciCatalog } from './codeCsciSources';
import { readScopedCodeArchitecture } from './scopedCodeArchitecture';

const source = { projectId:'synthetic', repoId:'primary', workspaceType:'code-architecture' };
const [primary, alias, name] = ['primary', 'alias', 'named'].map(repo => 'cba:synthetic:' + repo);
const allocation = (subsystem, csci = 'Shared') => ({ subsystem, csci });
const row = (options = {}) => ({
  traceId:'example', from:'Caller', to:'Receiver', fromFile:'src/caller.js', toFile:'src/receiver.js',
  fromArchitecture:allocation('Control'), toArchitecture:allocation('Compute'), ...options,
});
const storage = { getItem: () => JSON.stringify([{ id:'synthetic', repos:[{ id:'primary', repoId:'alias', repoName:'named' }] }]) };
const lookup = (options) => readCodeCsciCatalog(source, storage, options);
const original = { indexedDB:global.indexedDB, structuredClone:global.structuredClone, TextEncoder:global.TextEncoder, crypto:global.crypto };
beforeEach(() => {
  global.indexedDB = new IDBFactory();
  global.structuredClone = value => deserialize(serialize(value));
  global.TextEncoder = TextEncoder;
  global.crypto = webcrypto;
});
afterEach(() => { Object.assign(global, original); jest.restoreAllMocks(); });

async function save(key, rows, legacy = false) {
  const db = await openCbaIndexedDB();
  try { return await (legacy ? putRawRecord : writeRecord)(db, store, key, rows); }
  finally { db.close(); }
}

test('reuses a compatible hazard outline without touching relationships or membership', async () => {
  const rows = [row(), row({ traceId:'two', toArchitecture:allocation('Compute', 'Other') })];
  expect(await writeCbaRowsToIndexedDB(primary, rows)).toBe(true);
  const db = await openCbaIndexedDB();
  const record = await rawRecord(db, store, primary);
  const objectStore = db.transaction(store).objectStore(store);
  const get = jest.spyOn(Object.getPrototypeOf(objectStore), 'get');
  const hazardOutline = primary + ':hazard-summary:v1:' + record.root.split(':$part:').pop();
  await expect(lookup()).resolves.toEqual(await scanArchitectureScopes(rows));
  const keys = get.mock.calls.map(([key]) => key);
  expect(keys).toContain(hazardOutline);
  expect(keys).not.toContain(record.root);
  expect(keys.some(key => /hazard-(catalog|membership)/.test(key))).toBe(false);
  db.close();
});

test('cold metadata pages skip evidence and warm reads use the current summary after edits', async () => {
  const db = await openCbaIndexedDB();
  const rows = [row({ codeEvidence:{ body:'Synthetic implementation body. '.repeat(4000) } })];
  const record = await save(primary, rows);
  // A cache written by an older release carries no proof of artifact grouping.
  await putRawRecord(db, store, primary + ':hazard-summary:v1:' + record.root.split(':$part:').pop(),
    { version:1, root:record.root, groups:[{key:'wrong',label:'Wrong'}] });
  const get = jest.spyOn(Object.getPrototypeOf(db.transaction(store).objectStore(store)), 'get');
  const cold = await lookup();
  expect(cold).toEqual(await scanArchitectureScopes(rows));
  const parts = get.mock.calls.map(([key]) => key).filter(key => key.includes(':$part:'));
  expect(parts).toContain(record.root);
  expect(new Set(parts).size).toBe(2); // Array and row descriptors only.
  get.mockClear();
  await expect(lookup()).resolves.toEqual(cold);
  expect(get.mock.calls.map(([key]) => key)).not.toContain(record.root);
  await save(primary, [row({ fromArchitecture:allocation('New', 'Edited'), toArchitecture:allocation('New', 'Edited') })]);
  await expect(lookup()).resolves.toEqual([{ key:'["New","Edited"]', label:'New / Edited', count:1 }]);
  db.close();
});

test('legacy aliases retain qualified endpoints, exclusions and historical rules', async () => {
  await expect(lookup()).rejects.toThrow('This repository needs a saved architecture before you can select CSCIs.');
  const rows = [
    row({ toArchitecture:undefined, lineage:{ scope:primary } }),
    row({ traceId:'owner', from:'Receiver', fromFile:'src/receiver.js', fromArchitecture:allocation('Compute'), lineage:{ scope:alias } }),
    row({ traceId:'history', fromArchitecture:allocation('Historical'), lineage:{ status:'historical', scope:alias } }),
    row({ traceId:'excluded', grounding:{ currentFile:'tests/fixture.js' }, lineage:{ scope:'another-repository' } }),
  ];
  await save(alias, rows, true);
  const groups = await lookup();
  expect(groups).toEqual(await scanArchitectureScopes(await csciSourceRows(architectureRows(rows))));
  expect(groups).toEqual([
    { key:'["Control","Shared"]', label:'Control / Shared', count:1 },
    { key:'["Compute","Shared"]', label:'Compute / Shared', count:2 },
  ]);
  const selected = filterCsciRows(await csciSourceRows(architectureRows(rows)), { ...source, csciKeys:[groups[1].key] });
  expect(selected.map(row => row.traceId)).toEqual(['example','owner']);
  await save(primary, [], true);
  await expect(lookup()).resolves.toEqual([]);
  const db = await openCbaIndexedDB();
  await putRawRecord(db, store, primary + ':storage-deleted', true);
  db.close();
  await expect(lookup()).resolves.toEqual([]);
});

test('lists saved Functional labels without reading evidence and validates the scope during preparation', async () => {
  const snapshot = row({ sourceEvidence:{ functions:[{ body:'Synthetic evidence. '.repeat(3000) }] },
    functionalCsvSnapshot:{ version:1, kind:'internal', units:{ from:{ id:'responsibility', label:'Validated command' } } } });
  // The raw CSCI of the second endpoint differs from the projected internal responsibility.
  const [processed] = restoreFunctionalCsvSnapshot([snapshot]);
  const rows = [processed, row({ traceId:'history', lineage:{status:'historical'} })];
  await save(alias, rows);
  const groups = await lookup();
  expect(groups).toEqual(await scanArchitectureScopes(await csciSourceRows(architectureRows(rows))));
  expect(groups.map(group => group.label)).toEqual(['Control / Shared']);
  const selected = { ...source, csciKeys: [groups[0].key, '["Control","Missing"]'] };
  const readSelection = readScopedCodeArchitecture(selected, primary, { sourceSession: 'synthetic' });
  await expect(readFirstCbaRowsFromIndexedDB([primary, alias], { readSelection })).rejects.toThrow('A selected CSCI is no longer available.');
  const edited = { ...processed, fromArchitecture:allocation('Changed'), sourceEvidence:{ functions:[{ body:'Changed evidence' }] } };
  await save(alias, [edited]);
  await expect(lookup()).resolves.toEqual(groups);
  const prepared = await csciSourceRows([edited]);
  expect(prepared).toEqual([edited]);
  expect(() => filterCsciRows(prepared, { ...source, csciKeys:[groups[0].key] })).toThrow('A selected CSCI is no longer available.');
});

test('rejects foreign lineage, retries on a winning alias change, and honors cancellation', async () => {
  await save(name, [row({ lineage:{scope:alias} })]);
  await expect(lookup()).rejects.toThrow('another repository');
  await save(name, [row()]);
  const controller = new AbortController();
  await expect(lookup({ signal:controller.signal, onProgress:() => controller.abort() })).rejects.toMatchObject({name:'AbortError'});
  const read = await lookup();
  expect(read).toHaveLength(2);

  const db = await openCbaIndexedDB();
  const key = name + ':artifact-csci-summary:v1';
  const prototype = Object.getPrototypeOf(db.transaction(store).objectStore(store));
  const get = prototype.get;
  const updated = [{ key:'["New","Shared"]', label:'New / Shared', count:1 }];
  const legacyRoot = 'synthetic-replacement';
  jest.spyOn(prototype, 'get').mockImplementation(function (requested) {
    if (requested === key) {
      // The new primary is published after the lookup chose a legacy alias.
      const storeObject = db.transaction(store, 'readwrite').objectStore(store);
      storeObject.put({ key:primary, value:{format:'xhandle-json-tree-v1',root:legacyRoot} });
      storeObject.put({ key:primary + ':artifact-csci-summary:v1', value:{root:legacyRoot,primary,groups:updated} });
    }
    return get.call(this, requested);
  });
  await expect(lookup()).resolves.toEqual(updated);
  db.close();
});
