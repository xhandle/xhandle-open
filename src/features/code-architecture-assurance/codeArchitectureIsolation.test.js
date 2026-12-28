import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { serialize, deserialize } from 'v8';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import { openCbaIndexedDB, readFirstCbaRowsFromIndexedDB, readCbaRowsFromIndexedDB, writeCbaRowsToIndexedDB,
  prepareArchitecturePublication, recoverArchitecturePublication, readArchitectureCheckpoint, recordArchitectureInterruption, readLatestArchitectureCheckpoint, readPublishedArchitectureState } from './codeArchitectureStorage';
import { putRawRecord } from '../code-architecture-storage/chunkedRecord';
const fs=require('fs'), parser=require('@babel/parser'), traverse=require('@babel/traverse').default;
const source=fs.readFileSync('src/App.js','utf8');
let lookup;
traverse(parser.parse(source,{sourceType:'module',plugins:['jsx']}),{FunctionDeclaration({node}){
  if(node.id?.name==='readCodeArchitectureRowsForRepo') lookup=source.slice(node.start,node.end);
}});
const A='cba:A:repoA', B='cba:B:repoB', store='copilot_baseline';
const rowsA=[{from:'A function',lineage:{scope:A}}], rowsB=[{from:'B function',lineage:{scope:B}}];
const original={indexedDB:global.indexedDB,IDBKeyRange:global.IDBKeyRange,structuredClone:global.structuredClone,encoder:global.TextEncoder,crypto:global.crypto};
beforeEach(()=>{
 global.indexedDB=new IDBFactory();global.IDBKeyRange=IDBKeyRange;global.structuredClone=v=>deserialize(serialize(v));global.TextEncoder=TextEncoder;
 global.crypto=webcrypto;localStorage.clear();
});
afterEach(()=>{
 global.indexedDB=original.indexedDB;global.IDBKeyRange=original.IDBKeyRange;global.structuredClone=original.structuredClone;global.TextEncoder=original.encoder;
 global.crypto=original.crypto;
});
async function raw(key,value){const db=await openCbaIndexedDB();try{await putRawRecord(db,store,key,value);}finally{db.close();}}
function loadB(){
 const env={codeArchitectureRowsKey:(p,r)=>`cba:${p}:${r}`,codeArchitectureReposMatch:()=>false,readFirstCbaRowsFromIndexedDB};
 const fn=new Function(...Object.keys(env),`return (${lookup});`)(...Object.values(env));
 return fn({id:'B',repos:[]},{id:'repoB',owner:'shared',repo:'repo'},B);
}
test('missing differs from explicitly empty legacy and chunked primary records',async()=>{
 await raw(A,rowsA);
 expect(await readFirstCbaRowsFromIndexedDB([B])).toMatchObject({found:false,rows:[]});
 await raw(B,[]);
 expect(await readFirstCbaRowsFromIndexedDB([B,A])).toMatchObject({key:B,found:true,rows:[]});
 expect(await writeCbaRowsToIndexedDB(B,[])).toBe(true);
 expect(await readFirstCbaRowsFromIndexedDB([B,A])).toMatchObject({key:B,found:true,rows:[]});
});
test('App recovery ignores foreign metadata aliases and global repository fallback',async()=>{
 await raw(A,rowsA);await raw('cba:shared/repo',rowsA);
 localStorage.setItem('cbaMeta:B:repoB',JSON.stringify({indexedDB:{key:A},storageKey:A}));
 expect(await loadB()).toMatchObject({rows:[],found:false});
});
test('known historical cross-project lineage is rejected without rewriting stored data',async()=>{
 await raw(B,rowsA);
 await expect(loadB()).rejects.toThrow(/another project/);
 expect(await readCbaRowsFromIndexedDB(B)).toEqual(rowsA);
});
test('publication and recovery only update their own scope',async()=>{
 await raw(A,rowsA);await raw(B,[]);
 const checkpoint=`functional-decomposition-checkpoint:${B}:test`;
 await prepareArchitecturePublication(B,rowsB,{fingerprint:'b'.repeat(64)},{selectedFiles:1},checkpoint,[]);
 await expect(recoverArchitecturePublication(A,checkpoint)).rejects.toThrow(/does not belong/);
 await recoverArchitecturePublication(B,checkpoint);
 expect(await readCbaRowsFromIndexedDB(A)).toEqual(rowsA);
 expect(await readCbaRowsFromIndexedDB(B)).toEqual(rowsB);
});
test('conflicting edits retain completed checkpoint and both projects',async()=>{
 await raw(A,rowsA);await raw(B,[]);
 const checkpoint=`functional-decomposition-checkpoint:${B}:conflict`;
 await prepareArchitecturePublication(B,rowsB,{fingerprint:'c'.repeat(64)},{selectedFiles:1},checkpoint,[]);
 const edited=[{from:'B human edit'}];await raw(B,edited);
 await expect(recoverArchitecturePublication(B,checkpoint)).rejects.toMatchObject({code:'SOURCE_PUBLICATION_CONFLICT'});
 expect(await readCbaRowsFromIndexedDB(B)).toEqual(edited);
 expect(await readCbaRowsFromIndexedDB(A)).toEqual(rowsA);
 expect((await readArchitectureCheckpoint(checkpoint)).rows).toEqual(rowsB);
});

test('run-level interruptions survive reload without replacing partial or publication-ready checkpoints', async () => {
 const key=`functional-decomposition-checkpoint:${B}:interrupted`;
 const partial={scope:B,phase:'extraction',completedPaths:['a.py'],totalFiles:2,failedFiles:[],rows:rowsB,updatedAt:'2026-11-20T12:00:00Z'};
 await raw(key,partial);
 const interruption={status:'failed',message:'Source content changed.',path:'b.py',at:'2026-11-20T12:01:00Z'};
 await recordArchitectureInterruption(B,key,interruption);
 expect(await readArchitectureCheckpoint(key)).toMatchObject({...partial,interruption});
 expect(await readLatestArchitectureCheckpoint(B)).toMatchObject({key,completed:1,total:2,failedFiles:[],interruption});
 await expect(recordArchitectureInterruption(A,key,interruption)).rejects.toThrow(/does not belong/);
 await recordArchitectureInterruption(B,key,null);
 expect((await readArchitectureCheckpoint(key)).interruption).toBeUndefined();
 await raw(B,[]);
 await prepareArchitecturePublication(B,rowsB,{fingerprint:'f'.repeat(64)},{selectedFiles:2},key,[]);
 await recordArchitectureInterruption(B,key,interruption);
 expect((await readArchitectureCheckpoint(key)).phase).toBe('ready-to-publish');
 await recoverArchitecturePublication(B,key);
 expect(await readArchitectureCheckpoint(key)).toBeUndefined();
 expect(await readLatestArchitectureCheckpoint(B)).toBeNull();
});

test('scoped automatic checkpoints do not appear as recovery work for the parent architecture',async()=>{
 const scoped=B+':assurance:analysis:synthetic';
 const key='functional-decomposition-checkpoint:'+scoped+':retry';
 await raw(key,{scope:scoped,phase:'extraction',completedPaths:[],failedFiles:[{path:'logic.cpp',message:'Incomplete response'}],rows:[],totalFiles:1,updatedAt:'2026-11-20T12:00:00Z'});
 expect(await readLatestArchitectureCheckpoint(B)).toBeNull();
 expect(await readLatestArchitectureCheckpoint(scoped)).toMatchObject({key,total:1});
});

test('end-to-end recovery selects its own architecture checkpoint and retains the run ID after publication', async () => {
 const key = `functional-decomposition-checkpoint:${B}:end-to-end`;
 const newer = `functional-decomposition-checkpoint:${B}:other`;
 const partial = { scope:B, phase:'extraction', completedPaths:['fixture.py'], totalFiles:2, rows:rowsB };
 await raw(key, {...partial, followOnRunId:'workflow-1', updatedAt:'2026-11-20T12:00:00Z'});
 await raw(newer, {...partial, updatedAt:'2026-11-20T12:01:00Z'});
 expect(await readLatestArchitectureCheckpoint(B)).toMatchObject({key:newer});
 expect(await readLatestArchitectureCheckpoint(B, {followOnRunId:'workflow-1'})).toMatchObject({key, publicationReady:false});
 await raw(B, []);
 await prepareArchitecturePublication(B, rowsB, {scope:B, fingerprint:'b'.repeat(64)}, {followOnRunId:'workflow-1'}, key, []);
 expect(await readLatestArchitectureCheckpoint(B, {followOnRunId:'workflow-1'})).toMatchObject({key, publicationReady:true});
 await recoverArchitecturePublication(B, key, undefined, {summaryOnly:true});
 expect(await readPublishedArchitectureState(B, {summaryOnly:true})).toMatchObject({
  hasAnalysis:true, metadata:{followOnRunId:'workflow-1'},
 });
});

test('a full analysis after continuous updates creates a current source version and preserves the previous architecture',async()=>{
 const {protectSourceCheckpoint}=require('../continuous-assurance/sourceCheckpoints');
 const {completeUnchangedSource,activeSourceRevision,listSourceVersions,previewSourceVersion,restoreSourceVersion}=require('../continuous-assurance/sourceVersions');
 await raw(B,rowsB);await raw(B+':metadata',{commitSha:'a'.repeat(40)});await protectSourceCheckpoint(B);
 await completeUnchangedSource(B,{sequence:0,baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40)});
 const key=`functional-decomposition-checkpoint:${B}:fresh-analysis`,next=[{from:'New analysis'}];
 await prepareArchitecturePublication(B,next,{fingerprint:'e'.repeat(64),scope:B},{commitSha:'c'.repeat(40)},key,rowsB);
 await recoverArchitecturePublication(B,key);
 expect(await activeSourceRevision(B)).toEqual({sequence:4,commitSha:'c'.repeat(40)});
 expect((await listSourceVersions(B))[0]).toMatchObject({kind:'Analyzed',rowCount:1});
 await restoreSourceVersion(B,await previewSourceVersion(B,3));
 expect((await activeSourceRevision(B)).commitSha).toBe('b'.repeat(40));
 expect(await readCbaRowsFromIndexedDB(B)).toEqual(rowsB);
});
