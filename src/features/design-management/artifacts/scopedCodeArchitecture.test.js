import 'fake-indexeddb/auto';
import { TextEncoder } from 'util';
import { deserialize, serialize } from 'v8';
import { webcrypto } from 'crypto';
import { IDBFactory } from 'fake-indexeddb';
import {
  ARCHITECTURE_VALIDATION_INDEX_SUFFIX, openCbaIndexedDB, readFirstCbaRowsFromIndexedDB, XHANDLE_IDB_CBA_STORE as store,
} from '../../code-architecture-assurance/codeArchitectureStorage';
import { digest } from '../../code-architecture-context/functionalDigest';
import { createSavedFunctionalInputReader } from '../../code-architecture-context/savedFunctionalInputReader';
import { FUNCTIONAL_MODEL_VERSION, functionalInputKey } from '../../code-architecture-context/functionalModel';
import { iterateRecordArrayDescriptors, putRawRecord, rawRecord, writeRecord } from '../../code-architecture-storage/chunkedRecord';
import { readScopedCodeArchitecture } from './scopedCodeArchitecture';

const primary = 'cba:synthetic:source';
const alias = 'cba:synthetic:alias';
const source = { workspaceType: 'code-architecture', abstraction: 'functional' };
const scope = component => JSON.stringify(['Group', component]);
const indexKey = key => key + ARCHITECTURE_VALIDATION_INDEX_SUFFIX;

function fixture(text = 'Saved control relationship') {
  const rows = ['Input', 'Output'].map(component => {
    const architecture = { subsystem: 'Group', csci: component };
    const row = {
      traceId: component, from: component, to: component + ' target', fromFile: 'component.js', toFile: 'component.js',
      fromArchitecture: architecture, toArchitecture: architecture, architecture,
      controlAction: 'Transfer', controlDetails: text, lineage: { scope: primary, status: 'current' },
      codeEvidence: { files: [{ path: 'component.js', content: '/* Synthetic \u{1F642} */\n'.repeat(3100) }] },
    };
    return { ...row, functionalAbstraction: {
      version: FUNCTIONAL_MODEL_VERSION, inputKey: functionalInputKey(row), disposition: 'interaction',
      action: 'Transfer', kind: 'data', significance: 'meaningful',
      source: { id: component, label: row.from, architecture }, target: { id: row.to, label: row.to, architecture },
    } };
  });
  const modelKey = digest(rows.map(row => row.functionalAbstraction.inputKey).sort().join('|'));
  for (const row of rows) row.functionalAbstraction.modelKey = modelKey;
  return rows;
}

let db;
beforeEach(async () => {
  global.indexedDB = new IDBFactory();
  global.crypto = webcrypto;
  global.TextEncoder = TextEncoder;
  global.structuredClone = value => deserialize(serialize(value));
  db = await openCbaIndexedDB();
});
afterEach(() => db?.close());

function read(component, sourceSession, { provenance = { sourceId: 'synthetic' }, signal, onProgress } = {}) {
  const stages = [];
  const readSelection = readScopedCodeArchitecture({ ...source, csciKeys: [scope(component)] }, primary, {
    signal, sourceSession, provenance, onProgress: details => { stages.push(details.stage); onProgress?.(details); },
  });
  return readFirstCbaRowsFromIndexedDB([primary, alias], { signal, readSelection }).then(result => ({ ...result, stages }));
}

test('completed validation is reused across sessions while scopes retain distinct evidence and stable citations', async () => {
  await writeRecord(db, store, primary, fixture());
  const first = await read('Input', 'first');
  expect(first.stages).toContain('Validating saved Functional evidence');
  expect((await rawRecord(db, store, indexKey(primary))).verified).toBe(true);
  const second = await read('Output', 'second');
  expect(second.stages).toContain('Reusing verified architecture scope');
  expect(second.stages).not.toContain('Validating saved Functional evidence');
  expect(first.rows[0].functionalModel.sourceTraceIds).toEqual(['Input']);
  expect(second.rows[0].functionalModel.sourceTraceIds).toEqual(['Output']);
  expect((await read('Input', 'second')).rows).toEqual(first.rows);
});

test('oversized metadata still retains revision verification without storing an index', async () => {
  await writeRecord(db, store, primary, fixture());
  const originalPut = IDBObjectStore.prototype.put;
  const put = jest.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (record, ...args) {
    if (record.key === indexKey(primary) && record.value?.metadata) throw new DOMException('Cannot clone metadata', 'DataCloneError');
    return originalPut.call(this, record, ...args);
  });
  try {
    const first = await read('Input', 'first');
    expect(first.stages).toContain('Validating saved Functional evidence');
    expect(await rawRecord(db, store, indexKey(primary))).toMatchObject({ verified: true });
    expect((await rawRecord(db, store, indexKey(primary))).metadata).toBeUndefined();
    const second = await read('Input', 'reopened');
    expect(second.stages).toContain('Reusing verified Functional evidence');
    expect(second.stages).not.toContain('Validating saved Functional evidence');
    expect(second.rows).toEqual(first.rows);
  } finally { put.mockRestore(); }
});

test('changes to root, source provenance and physical alias each require a successful scan', async () => {
  await writeRecord(db, store, primary, fixture());
  const first = await read('Input', 'session');
  await writeRecord(db, store, primary, fixture('Changed synthetic relationship'));
  const edited = await read('Input', 'session');
  expect(edited.root).not.toBe(first.root);
  expect(edited.stages).toContain('Validating saved Functional evidence');
  expect(edited.rows[0].traceId).toBe(first.rows[0].traceId);
  const changedProvenance = await read('Input', 'session', { provenance: { sourceId: 'replacement' } });
  expect(changedProvenance.stages).toContain('Validating saved Functional evidence');
  // A legacy alias may point at the original tree verbatim. It still has a
  // different source identity and must pass ownership and validation checks.
  await putRawRecord(db, store, alias, await rawRecord(db, store, primary));
  await putRawRecord(db, store, primary, null);
  const fromAlias = await read('Input', 'session', { provenance: { sourceId: 'replacement' } });
  expect(fromAlias.root).toBe(edited.root);
  expect(fromAlias.key).toBe(alias);
  expect(fromAlias.stages).toContain('Validating saved Functional evidence');
  await putRawRecord(db, store, primary + ':storage-deleted', { deleted: true });
  expect((await read('Input', 'session')).rows).toEqual([]);
});

test('cancelled or invalid input is never recorded as verified', async () => {
  const rows = fixture();
  await writeRecord(db, store, primary, rows);
  const controller = new AbortController();
  await expect(read('Input', 'first', { signal: controller.signal, onProgress: ({ stage }) => {
    if (stage === 'Validating saved Functional evidence') controller.abort();
  } })).rejects.toMatchObject({ name: 'AbortError' });
  expect(await rawRecord(db, store, indexKey(primary))).toBeUndefined();
  rows[1].controlDetails = 'Edited without refreshing the Functional model';
  await writeRecord(db, store, primary, rows);
  const stale = await read('Input', 'second');
  expect(stale.rows[0].functionalModel).toBeUndefined();
  expect(await rawRecord(db, store, indexKey(primary))).toBeUndefined();
  await writeRecord(db, store, primary, fixture());
  expect((await read('Input', 'third')).rows[0].functionalModel).toBeDefined();
  expect((await rawRecord(db, store, indexKey(primary))).verified).toBe(true);
});

test('oversized saved rows defer concurrent hydration and retain their exact legacy keys', async () => {
  const rows = fixture();
  await writeRecord(db, store, primary, rows);
  const descriptors = [];
  for await (const descriptor of iterateRecordArrayDescriptors(db, store, await rawRecord(db, store, primary))) descriptors.push(descriptor);
  const bounded = createSavedFunctionalInputReader(db, store, { maxRowBytes: 16 * 1024 });
  expect(await bounded(descriptors)).toEqual([null, null]);
  const serial = createSavedFunctionalInputReader(db, store);
  expect(await serial(descriptors)).toEqual(rows.map(functionalInputKey));
});
