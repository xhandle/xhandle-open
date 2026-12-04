import 'fake-indexeddb/auto';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord,rawRecord} from '../code-architecture-storage/chunkedRecord';
import {protectSourceCheckpoint,originalSourceCheckpoint} from './sourceCheckpoints';
global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
test('legacy source capture persists independently of a live edit and cannot be overwritten',async()=>{
 const scope='cba:example:source', db=await openCbaIndexedDB();
 try{
  await expect(protectSourceCheckpoint(scope)).rejects.toThrow('no saved architecture');
  await putRawRecord(db,STORE,scope,[{traceId:'first'}]);
  const saved=await protectSourceCheckpoint(scope);
  await putRawRecord(db,STORE,scope,[{traceId:'second'}]);
  await expect(protectSourceCheckpoint(scope)).rejects.toBeDefined();
  expect(await originalSourceCheckpoint(scope)).toEqual(saved);
  expect((await rawRecord(db,STORE,scope+':assurance:original-source-checkpoint')).rows).toEqual([{traceId:'first'}]);
 }finally{db.close();}
});

test('restore preserves both states, rejects stale confirmation and supports reversal after reopen',async()=>{
 const {listSourceVersions,previewSourceVersion,restoreSourceVersion}=require('./sourceVersions');
 const scope='cba:example:restore',db=await openCbaIndexedDB();
 try{
  await putRawRecord(db,STORE,scope,[{traceId:'original'}]);
  await protectSourceCheckpoint(scope);
  await putRawRecord(db,STORE,scope,[{traceId:'edited'}]);
  const stale=await previewSourceVersion(scope,0);
  await putRawRecord(db,STORE,scope,[{traceId:'latest'}]);
  await expect(restoreSourceVersion(scope,stale)).rejects.toThrow('changed');
  await restoreSourceVersion(scope,await previewSourceVersion(scope,0));
  expect(await rawRecord(db,STORE,scope)).toEqual([{traceId:'original'}]);
  expect((await listSourceVersions(scope)).map(v=>v.kind)).toEqual(['Restored','Before restoration','Original']);
  await restoreSourceVersion(scope,await previewSourceVersion(scope,1));
  expect(await rawRecord(db,STORE,scope)).toEqual([{traceId:'latest'}]);
  expect(await listSourceVersions(scope)).toHaveLength(5);
 }finally{db.close();}
});

test('version comparisons survive paging and an intervening restore invalidates identical live data', async () => {
  const {listSourceVersions,previewSourceVersion,restoreSourceVersion} = require('./sourceVersions');
  const scope = 'cba:example:history';
  const db = await openCbaIndexedDB();
  try {
    await putRawRecord(db,STORE,scope,[]);
    await protectSourceCheckpoint(scope);
    await putRawRecord(db,STORE,scope,[{traceId:'edited'}]);
    const initial = await previewSourceVersion(scope,0);
    await restoreSourceVersion(scope,initial);
    await restoreSourceVersion(scope,await previewSourceVersion(scope,1));
    await expect(restoreSourceVersion(scope,initial)).rejects.toThrow('changed');
    const historic = await previewSourceVersion(scope,0,1);
    expect([historic.currentCount,historic.targetCount]).toEqual([1,0]);
    await expect(restoreSourceVersion(scope,historic)).rejects.toThrow('comparison');
    expect((await listSourceVersions(scope,3,2)).map(v=>v.id)).toEqual([2,1]);
    expect((await listSourceVersions(scope,1,2)).map(v=>v.id)).toEqual([0]);
  } finally {db.close();}
});

test('original revision recovers the pinned GitHub commit from saved run provenance', async () => {
  const {activeSourceRevision} = require('./sourceVersions');
  const scope = 'cba:example:pinned-revision';
  const db = await openCbaIndexedDB();
  try {
    await putRawRecord(db, STORE, scope + ':run', {
      source: {sourceType: 'github', snapshotId: 'a'.repeat(40)},
      inputManifest: [],
    });
    expect(await activeSourceRevision(scope)).toEqual({sequence: 0, commitSha: 'a'.repeat(40)});
    await putRawRecord(db, STORE, scope + ':metadata', {commitSha: 'b'.repeat(40)});
    expect(await activeSourceRevision(scope)).toEqual({sequence: 0, commitSha: 'b'.repeat(40)});
  } finally {db.close();}
});

test('local content fingerprints cannot become a repository commit baseline', async () => {
  const {activeSourceRevision} = require('./sourceVersions');
  const scope = 'cba:example:local-revision';
  const db = await openCbaIndexedDB();
  try {
    await putRawRecord(db, STORE, scope + ':metadata', {sourceType: 'local', snapshotId: 'c'.repeat(40)});
    await putRawRecord(db, STORE, scope + ':run', {source: {sourceType: 'local', snapshotId: 'c'.repeat(40)}});
    expect(await activeSourceRevision(scope)).toEqual({sequence: 0, commitSha: ''});
  } finally {db.close();}
});
