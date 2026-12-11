import {TextEncoder} from 'util';
import 'fake-indexeddb/auto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { serialize, deserialize } from 'v8';
import { webcrypto } from 'crypto';
import { clearCodeHazardAnalysis, restoreCodeHazardAnalysis, readCodeHazardReset, codeHazardResetCounts } from './codeHazardReset';
import { saveCodeArchitectureHazardRun, getLatestCodeArchitectureHazardRun, openCodeArchitectureHazardDB, deleteCodeArchitectureHazardRuns } from './codeArchitectureHazardStore';
import { HAZARD_RESET_ENTRIES, HAZARD_RESET_SNAPSHOTS, HAZARD_CHUNKS } from './hazardSchema';
import { claimHazardSaveAttempt } from './hazardSaveAttempt';
import { PAGED_HAZARD } from './hazardRowIndex';

beforeAll(() => {
  global.TextEncoder=TextEncoder;
  global.structuredClone = value => deserialize(serialize(value));
  global.IDBKeyRange = IDBKeyRange;
  Object.defineProperty(global, 'crypto', { value: webcrypto, configurable: true });
});
beforeEach(() => { global.indexedDB = new IDBFactory(); localStorage.clear(); });
const scope = { projectId: 'synthetic-project', repoId: 'synthetic-repository' };
const run = (id, extra = {}) => ({ ...scope, id, hazardMethod: 'STPA-Textbook', updatedAt: '2026-01-01T00:00:00.000Z',
  generatedSheets: { Summary: [['Function', 'Hazard'], ['Controller', 'Incorrect controlled state']] }, ...extra });
const contexts = [{ id: 'context-a', scenario: 'Nominal operation', mode: 'Automatic' }];

test('clear and restore preserve chunked results, checkpoints, contexts and review records within the repository scope', async () => {
  const original = run('large', { source: 'Synthetic evidence. '.repeat(20000), userPreprocessing: { 'ROW-1': { values: { Hazard: 'Reviewed state' } } } });
  claimHazardSaveAttempt(original);
  await saveCodeArchitectureHazardRun(original);
  await saveCodeArchitectureHazardRun(run('unrelated', { repoId: 'other-repository' }));
  const db = await openCodeArchitectureHazardDB();
  const checkpoint = { id: 'checkpoint-a', scope: JSON.stringify({ ...scope, method: 'STPA' }), value: { id: 'ROW-1', uca: 'Retained assessment' } };
  await db.put('generationCheckpoints', checkpoint);
  await db.put('generationCheckpoints', { ...checkpoint, id: 'checkpoint-b', scope: JSON.stringify({ ...scope, repoId: 'other-repository' }) });
  const reviewItems = [{ id: 'review-a', sourceRunId: original.id, currentContent: { decision: 'Yes' } }];
  await clearCodeHazardAnalysis({ ...scope, expectedRunId: original.id, contexts, reviewItems, contextRepoId: 'connection-id' });
  expect(await getLatestCodeArchitectureHazardRun(scope)).toBeNull();
  expect(await getLatestCodeArchitectureHazardRun({ ...scope, repoId: 'other-repository' })).toMatchObject({ id: 'unrelated' });
  expect(await db.get('generationCheckpoints', checkpoint.id)).toBeUndefined();
  expect(await db.get('generationCheckpoints', 'checkpoint-b')).toBeDefined();
  expect(await readCodeHazardReset(scope)).toMatchObject({ contexts, reviewCount: 1, runCount: 1 });
  expect((await db.getAllFromIndex(HAZARD_CHUNKS, 'runId', original.id)).length).toBeGreaterThan(0);
  expect((await db.getAllFromIndex(HAZARD_RESET_ENTRIES, 'snapshotId', JSON.stringify([scope.projectId, scope.repoId]))).some(entry => entry.store === HAZARD_CHUNKS)).toBe(false);
  const restored = await restoreCodeHazardAnalysis(scope);
  expect(restored.reviewItems).toEqual(reviewItems);
  expect(restored.contextRepoId).toBe('connection-id');
  expect(await getLatestCodeArchitectureHazardRun(scope)).toMatchObject(original);
  expect(await db.get('generationCheckpoints', checkpoint.id)).toEqual(checkpoint);
  // Auxiliary restoration can be retried without replacing or duplicating runs.
  await expect(restoreCodeHazardAnalysis(scope)).resolves.toMatchObject({ runCount: 1 });
  const latest = await getLatestCodeArchitectureHazardRun(scope);
  await saveCodeArchitectureHazardRun({ ...latest, updatedAt: '2026-01-02T00:00:00.000Z' });
  db.close();
});

test('snapshot failure aborts removal and retains both live results and the previous recovery snapshot', async () => {
  await saveCodeArchitectureHazardRun(run('first'));
  await clearCodeHazardAnalysis({ ...scope, expectedRunId: 'first', contexts });
  await saveCodeArchitectureHazardRun(run('second'));
  const { IDBObjectStore } = require('fake-indexeddb');
  const put = IDBObjectStore.prototype.put;
  const failure = jest.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (...args) {
    if (this.name === HAZARD_RESET_SNAPSHOTS) throw new DOMException('Storage full', 'QuotaExceededError');
    return put.apply(this, args);
  });
  try { await expect(clearCodeHazardAnalysis({ ...scope, expectedRunId: 'second', contexts: [] })).rejects.toThrow('Storage full'); }
  finally { failure.mockRestore(); }
  expect(await getLatestCodeArchitectureHazardRun(scope)).toMatchObject({ id: 'second' });
  expect(await readCodeHazardReset(scope)).toMatchObject({ contexts });
});

test('stale dialogs cannot clear newer results and restoration cannot overwrite a new run', async () => {
  await saveCodeArchitectureHazardRun(run('first'));
  await expect(clearCodeHazardAnalysis({ ...scope, expectedRunId: 'stale' })).rejects.toThrow('changed');
  expect(await getLatestCodeArchitectureHazardRun(scope)).toMatchObject({ id: 'first' });
  await clearCodeHazardAnalysis({ ...scope, expectedRunId: 'first', resetScope: 'results-and-contexts', contexts });
  expect(await readCodeHazardReset(scope)).toMatchObject({ resetScope: 'results-and-contexts', contexts });
  await saveCodeArchitectureHazardRun(run('new'));
  await expect(restoreCodeHazardAnalysis(scope)).rejects.toThrow('New hazard results exist');
  expect(await getLatestCodeArchitectureHazardRun(scope)).toMatchObject({ id: 'new' });
});

test('an incomplete saved payload cannot replace a usable recovery snapshot', async () => {
  await saveCodeArchitectureHazardRun(run('retained'));
  await clearCodeHazardAnalysis({ ...scope, expectedRunId: 'retained', contexts });
  await saveCodeArchitectureHazardRun(run('damaged', { source: 'Synthetic evidence. '.repeat(20000) }));
  const db = await openCodeArchitectureHazardDB();
  const chunks = await db.getAllFromIndex(HAZARD_CHUNKS, 'runId', 'damaged');
  expect(chunks.length).toBeGreaterThan(0);
  await db.delete(HAZARD_CHUNKS, chunks[0].id);
  await expect(clearCodeHazardAnalysis({ ...scope, expectedRunId: 'damaged' })).rejects.toThrow('missing chunks');
  expect(await db.get('runMetadata', 'damaged')).toBeDefined();
  expect(await readCodeHazardReset(scope)).toMatchObject({ contexts });
  db.close();
});

test('permanent repository removal also removes its recovery snapshot', async () => {
  await saveCodeArchitectureHazardRun(run('first'));
  await clearCodeHazardAnalysis({ ...scope, expectedRunId: 'first' });
  await deleteCodeArchitectureHazardRuns(scope);
  expect(await readCodeHazardReset(scope)).toBeNull();
  const db = await openCodeArchitectureHazardDB();
  expect(await db.count(HAZARD_RESET_ENTRIES)).toBe(0);
  db.close();
});

test('dialog counts use paged metadata without loading the analysis payload', () => {
  expect(codeHazardResetCounts({ [PAGED_HAZARD]: { total: 3500 }, userPreprocessing: { a: {}, b: {} } }, contexts, 4))
    .toEqual({ rawRows: 3500, draftRows: 2, safetyIssues: 0, reports: 0, reviewItems: 4, contexts: 1 });
});
test('clearing an ordinal replacement also hides older legacy results and restores both without hydrating ordinal pages',async()=>{
 const {openBoundedHazardStore}=await import('./boundedHazardStore');await saveCodeArchitectureHazardRun(run('old-legacy'));
 const store=await openBoundedHazardStore();try{
 await store.begin({id:'ordinal-reset',identity:'input',scope:'synthetic-reset-scope',total:1,sourceCount:1,metadata:{...scope,hazardMethod:'STPA-Textbook'}});await store.commitSources('ordinal-reset',0,[{}]);await store.commitPage('ordinal-reset',0,[{id:'HA-1',cells:{'Trace ID':'synthetic'}}]);await store.publish('ordinal-reset');
 await clearCodeHazardAnalysis({...scope,expectedRunId:'ordinal-reset',expectedRevision:'ordinal-reset:0:1'});expect(await getLatestCodeArchitectureHazardRun(scope,{paged:true})).toBeNull();
 await restoreCodeHazardAnalysis(scope);expect((await getLatestCodeArchitectureHazardRun(scope,{paged:true})).id).toBe('ordinal-reset');
 const db=await openCodeArchitectureHazardDB();expect(await db.get('hazardAnalysisRuns','old-legacy')).toBeTruthy();db.close();
 }finally{store.close();}
});

test('clear does not read or copy payload chunks and does not wait for disposable cache cleanup', async () => {
  await saveCodeArchitectureHazardRun(run('fast', { source: 'Synthetic evidence. '.repeat(20000) }));
  await saveCodeArchitectureHazardRun(run('elsewhere', { repoId: 'other', source: 'Other evidence. '.repeat(20000) }));
  const cache = require('./hazardWorkingSetCache');
  const cleanup = jest.spyOn(cache, 'deleteWorkingSets').mockImplementation(() => new Promise(() => {}));
  const { IDBObjectStore } = require('fake-indexeddb');
  const originalCursor = IDBObjectStore.prototype.openCursor;
  const cursor = jest.spyOn(IDBObjectStore.prototype, 'openCursor').mockImplementation(function (...args) {
    if (this.name === HAZARD_CHUNKS) throw Error('Clear must not hydrate payload chunks');
    return originalCursor.apply(this, args);
  });
  try {
    await clearCodeHazardAnalysis({ ...scope, expectedRunId: 'fast' });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(cleanup).toHaveBeenCalled();
    expect(await getLatestCodeArchitectureHazardRun(scope)).toBeNull();
    await saveCodeArchitectureHazardRun(run('next'));
    expect((await getLatestCodeArchitectureHazardRun(scope)).id).toBe('next');
  } finally { cursor.mockRestore(); cleanup.mockRestore(); }
});

test('replacing a recovery reference reclaims only the old archived generation', async () => {
  await saveCodeArchitectureHazardRun(run('archive-one', { source: 'First evidence. '.repeat(20000) }));
  await clearCodeHazardAnalysis({ ...scope, expectedRunId: 'archive-one' });
  await saveCodeArchitectureHazardRun(run('archive-two', { source: 'Second evidence. '.repeat(20000) }));
  await clearCodeHazardAnalysis({ ...scope, expectedRunId: 'archive-two' });
  const db = await openCodeArchitectureHazardDB();
  expect(await db.countFromIndex(HAZARD_CHUNKS, 'runId', 'archive-one')).toBe(0);
  expect(await db.countFromIndex(HAZARD_CHUNKS, 'runId', 'archive-two')).toBeGreaterThan(0);
  await restoreCodeHazardAnalysis(scope);
  expect((await getLatestCodeArchitectureHazardRun(scope)).id).toBe('archive-two');
  await deleteCodeArchitectureHazardRuns(scope);
  expect(await db.count(HAZARD_CHUNKS)).toBe(0);
  db.close();
});

test('damaged referenced payload fails restoration atomically', async () => {
  await saveCodeArchitectureHazardRun(run('damage-after-clear', { source: 'Synthetic evidence. '.repeat(20000) }));
  await clearCodeHazardAnalysis({ ...scope, expectedRunId: 'damage-after-clear' });
  const db = await openCodeArchitectureHazardDB();
  const [page] = await db.getAllFromIndex(HAZARD_CHUNKS, 'runId', 'damage-after-clear');
  await db.put(HAZARD_CHUNKS, { ...page, digest: 'invalid' });
  await expect(restoreCodeHazardAnalysis(scope)).rejects.toThrow('damaged chunk');
  expect(await getLatestCodeArchitectureHazardRun(scope)).toBeNull();
  expect(await readCodeHazardReset(scope)).toBeTruthy();
  db.close();
});

test('editing a restored run retains the recovery generation through publication and later reclamation', async () => {
  const original = run('restored-edit', { source: 'Original evidence. '.repeat(20000) });
  await saveCodeArchitectureHazardRun(original);
  const db = await openCodeArchitectureHazardDB();
  const generation = (await db.get('hazardAnalysisRuns', original.id)).payload.generation;
  await clearCodeHazardAnalysis({ ...scope, expectedRunId: original.id });
  await restoreCodeHazardAnalysis(scope);
  await saveCodeArchitectureHazardRun({ ...original, source: 'Edited evidence. '.repeat(20000) });
  await saveCodeArchitectureHazardRun({ ...original, source: 'Edited again. '.repeat(20000) });
  expect(await db.count(HAZARD_CHUNKS, IDBKeyRange.bound(generation + ':', generation + ':\uffff'))).toBeGreaterThan(0);
  await clearCodeHazardAnalysis({ ...scope, expectedRunId: original.id });
  expect(await db.count(HAZARD_CHUNKS, IDBKeyRange.bound(generation + ':', generation + ':\uffff'))).toBe(0);
  await restoreCodeHazardAnalysis(scope);
  expect((await getLatestCodeArchitectureHazardRun(scope)).source).toBe('Edited again. '.repeat(20000));
  db.close();
});
