import 'fake-indexeddb/auto';
import {openCbaIndexedDB, XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord,readRecord,rawRecord} from '../code-architecture-storage/chunkedRecord';
import {completeSupportedRelationships,pythonRelationshipInventory} from '../code-architecture-context/codeRelationshipEvidence';
import {ensureCodeArchitectureTraceIds} from '../code-architecture-hazard-analysis/codeArchitectureHazardUtils';
import {stageSourceChange} from './incrementalSource';
import {activeSourceRevision,listSourceVersions,previewSourceVersion,restoreSourceVersion} from './sourceVersions';
import {runAutomaticArchitectureUpdate} from './automaticArchitectureUpdate';

global.structuredClone = value => require('v8').deserialize(require('v8').serialize(value));
global.TextEncoder = require('util').TextEncoder;
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
const sha = letter => letter.repeat(40);
const code = value => 'def dispatch():\n    publish(' + value + ')\ndef publish(value):\n    pass\n';
const syntaxRows = (path,text) => ensureCodeArchitectureTraceIds(completeSupportedRelationships([],pythonRelationshipInventory(path,text)));
let sequence = 0;

async function fixture({files,changes,rows}) {
  const scope = 'cba:automatic:fixture-' + sequence++;
  const db = await openCbaIndexedDB();
  await putRawRecord(db,STORE,scope,rows);
  await putRawRecord(db,STORE,scope + ':metadata',{commitSha:sha('a'),sourceType:'github',snapshotId:sha('a')});
  const observation = {id:1,source:scope,generation:0,baselineSha:sha('a'),targetSha:sha('b'),total:changes.length};
  const readFile = jest.fn(async ({ref,path,signal}) => {
    if (signal?.aborted) throw new DOMException('Stopped','AbortError');
    if (files[ref]?.[path] === undefined) throw Error('Missing fixture source ' + path);
    return {content:files[ref][path],textDigest:'digest-' + ref};
  });
  const analyze = jest.fn(async ({change,observation}) => ({
    rows:syntaxRows(change.path,files[observation.targetSha][change.path]),manifestKey:'synthetic-scoped-manifest',
  }));
  const stage = jest.fn(args => stageSourceChange({...args,readFile,analyze}));
  const options = {scope,repo:{owner:'example',repo:'control'},observation,stage,
    openObservations:async () => ({get:async (_,key) => changes.slice(key[1] * 50,key[1] * 50 + 50),close(){}})};
  return {scope,db,options,stage,analyze,readFile,observation};
}

test('automatic scoped analysis merges new, modified, deleted and unchanged files into the current baseline',async () => {
  const original = [...syntaxRows('logic.py',code(1)),...syntaxRows('deleted.py',code(1))];
  const sample = await fixture({
    rows:original,changes:[{kind:'modified',path:'logic.py'},{kind:'added',path:'new.py'},
      {kind:'deleted',path:'deleted.py'},{kind:'modified',path:'README.md'}],
    files:{[sha('a')]:{'logic.py':code(1),'deleted.py':code(1)},[sha('b')]:{'logic.py':code(2),'new.py':code(1)}},
  });
  try {
    const result = await runAutomaticArchitectureUpdate(sample.options);
    expect(result.counts).toEqual({new:1,modified:1,removed:1,impacted:0,unchangedFiles:1});
    expect(sample.analyze).toHaveBeenCalledTimes(2);
    expect(sample.analyze.mock.calls.every(([args]) => args.observation.targetSha === sha('b'))).toBe(true);
    const current = await readRecord(sample.db,STORE,sample.scope);
    expect(current.filter(row => row.lineage?.status !== 'historical')).toHaveLength(2);
    expect(current.find(row => row.fromFile === 'logic.py').traceId).toBe(original[0].traceId);
    expect((await activeSourceRevision(sample.scope)).commitSha).toBe(sha('b'));
    expect((await listSourceVersions(sample.scope))[0]).toMatchObject({kind:'Automatic update',automatic:{counts:result.counts}});
    await restoreSourceVersion(sample.scope,await previewSourceVersion(sample.scope,0));
    expect(await readRecord(sample.db,STORE,sample.scope)).toEqual(original);
  } finally {sample.db.close();}
});

test('comment-only edits advance the source baseline without architecture changes or AI calls',async () => {
  const sample = await fixture({rows:syntaxRows('logic.py',code(1)),changes:[{kind:'modified',path:'logic.py'}],
    files:{[sha('a')]:{'logic.py':code(1)},[sha('b')]:{'logic.py':'# editorial comment\n' + code(1)}}});
  try {
    const result = await runAutomaticArchitectureUpdate(sample.options);
    expect(result.counts).toEqual({new:0,modified:0,removed:0,impacted:0,unchangedFiles:1});
    expect(sample.analyze).not.toHaveBeenCalled();
    expect(result.revision.commitSha).toBe(sha('b'));
  } finally {sample.db.close();}
});

test('deletion retires incoming and outgoing legacy relationships and analyzes the impacted caller',async () => {
  const rows = [
    {traceId:'owned',fromFile:'gone.py',toFile:'gone.py',from:'Removed',to:'Removed',action:'Call'},
    {traceId:'incoming',fromFile:'caller.js',toFile:'gone.py',from:'Caller',to:'Removed',action:'Invoke'},
    {traceId:'keep',fromFile:'untouched.py',toFile:'untouched.py',from:'Keep',to:'Keep',action:'Retain'},
  ];
  const sample = await fixture({rows,changes:[{kind:'deleted',path:'gone.py'}],files:{}});
  sample.analyze.mockResolvedValue({rows:[],manifestKey:'synthetic-impact-manifest'});
  try {
    const result = await runAutomaticArchitectureUpdate(sample.options);
    expect(result.counts.removed).toBe(2);
    expect(result.impactedFiles).toBe(1);
    expect(sample.analyze.mock.calls[0][0].change.path).toBe('caller.js');
    const current = await readRecord(sample.db,STORE,sample.scope);
    expect(current.filter(row => row.lineage?.status !== 'historical')).toEqual([rows[2]]);
    expect(current.find(row => row.traceId === 'incoming').lineage.retiredAtCommit).toBe(sha('b'));
  } finally {sample.db.close();}
});

test('interruption retains completed files and resumes without analyzing them twice',async () => {
  const sample = await fixture({rows:[],changes:[{kind:'added',path:'first.py'},{kind:'added',path:'second.py'}],
    files:{[sha('b')]:{'first.py':code(1),'second.py':code(1)}}});
  const abort = new AbortController();
  try {
    await expect(runAutomaticArchitectureUpdate({...sample.options,signal:abort.signal,onProgress:progress => {
      if (progress.phase === 'Architecture updated') abort.abort();
    }})).rejects.toMatchObject({name:'AbortError'});
    expect((await activeSourceRevision(sample.scope)).commitSha).toBe(sha('a'));
    const current = await activeSourceRevision(sample.scope);
    const result = await runAutomaticArchitectureUpdate({...sample.options,observation:{...sample.observation,generation:current.sequence}});
    expect(result.counts.new).toBe(2);
    expect(sample.analyze).toHaveBeenCalledTimes(2);
    expect(result.revision.commitSha).toBe(sha('b'));
  } finally {sample.db.close();}
});

test('a concurrent architecture edit prevents an automatic proposal from overwriting newer work',async () => {
  const sample = await fixture({rows:[],changes:[{kind:'added',path:'new.py'}],files:{[sha('b')]:{'new.py':code(1)}}});
  const newer = [{traceId:'manual',from:'Manual',to:'Current',action:'Preserve'}];
  try {
    await expect(runAutomaticArchitectureUpdate({...sample.options,stage:async args => {
      const proposal = await sample.stage(args);
      if (args.provider) await putRawRecord(sample.db,STORE,sample.scope,newer);
      return proposal;
    }})).rejects.toThrow('Concurrent edit');
    expect(await readRecord(sample.db,STORE,sample.scope)).toEqual(newer);
    expect((await rawRecord(sample.db,STORE,sample.scope + ':metadata')).commitSha).toBe(sha('a'));
  } finally {sample.db.close();}
});

test('changed architecture scopes analysis to its caller and records impacted architecture without spreading unchanged results',async () => {
  const boundary = {traceId:'boundary',fromFile:'caller.js',toFile:'logic.py',from:'Caller',to:'dispatch',action:'Invoke',fromDetails:'Call service',toDetails:'Service'};
  const sample = await fixture({rows:[...syntaxRows('logic.py',code(1)),boundary],
    changes:[{kind:'modified',path:'logic.py'}],files:{[sha('a')]:{'logic.py':code(1)},[sha('b')]:{'logic.py':code(2)}}});
  const analyze = sample.analyze.getMockImplementation();
  sample.analyze.mockImplementation(async args => args.change.path === 'caller.js' ?
    {rows:[(await readRecord(sample.db,STORE,sample.scope)).find(row => row.traceId === 'boundary')],manifestKey:'impact-manifest'} : analyze(args));
  try {
    const result = await runAutomaticArchitectureUpdate(sample.options);
    expect(result.counts).toMatchObject({modified:1,impacted:1});
    expect(result.impactedFiles).toBe(1);
    expect(sample.analyze.mock.calls.map(([args]) => args.change.path)).toEqual(['logic.py','caller.js']);
    const current = await readRecord(sample.db,STORE,sample.scope);
    expect(current.find(row => row.traceId === 'boundary').lineage).toMatchObject({impactedAtCommit:sha('b'),impactAssessedAtCommit:sha('b')});
  } finally {sample.db.close();}
});

test('a later automatic update uses the latest architecture baseline and retains previously introduced architecture',async () => {
  const files = {[sha('a')]:{'logic.py':code(1)},[sha('b')]:{'logic.py':code(1),'new.py':code(1)},[sha('c')]:{'logic.py':code(2),'new.py':code(1)}};
  const sample = await fixture({rows:syntaxRows('logic.py',code(1)),changes:[{kind:'added',path:'new.py'}],files});
  try {
    await runAutomaticArchitectureUpdate(sample.options);
    const latest = await activeSourceRevision(sample.scope);
    const result = await runAutomaticArchitectureUpdate({...sample.options,
      observation:{...sample.observation,generation:latest.sequence,baselineSha:sha('b'),targetSha:sha('c')},
      openObservations:async () => ({get:async () => [{kind:'modified',path:'logic.py'}],close(){}})});
    expect(result.counts).toMatchObject({new:0,modified:1});
    const rows = await readRecord(sample.db,STORE,sample.scope);
    expect(rows.some(row => row.fromFile === 'new.py' && row.lineage?.status !== 'historical')).toBe(true);
    expect(result.revision.commitSha).toBe(sha('c'));
    expect(sample.readFile.mock.calls.some(([args]) => args.ref === sha('b') && args.path === 'logic.py')).toBe(true);
  } finally {sample.db.close();}
});

test('configuration text can introduce architecture through the configured scoped analyzer',async () => {
  const sample = await fixture({rows:[],changes:[{kind:'added',path:'service.yaml'}],files:{}});
  sample.analyze.mockResolvedValue({rows:[{fromFile:'service.yaml',toFile:'service.yaml',from:'Gateway',to:'Worker',action:'Route'}],manifestKey:'configuration-analysis'});
  try {
    const result = await runAutomaticArchitectureUpdate(sample.options);
    expect(sample.analyze.mock.calls[0][0].change.path).toBe('service.yaml');
    expect(result.counts.new).toBe(1);
    expect(result.revision.commitSha).toBe(sha('b'));
  } finally {sample.db.close();}
});

test('indentation that changes control flow triggers scoped AI analysis even when call names stay the same',async () => {
  const before = 'def dispatch(flag):\n    if flag:\n        publish()\n        record()\ndef publish():\n    pass\ndef record():\n    pass\n';
  const after = before.replace('        record()', '    record()');
  const sample = await fixture({rows:syntaxRows('logic.py',before),changes:[{kind:'modified',path:'logic.py'}],
    files:{[sha('a')]:{'logic.py':before},[sha('b')]:{'logic.py':after}}});
  try {
    const result = await runAutomaticArchitectureUpdate(sample.options);
    expect(sample.analyze).toHaveBeenCalledTimes(1);
    expect(result.counts.modified).toBeGreaterThan(0);
  } finally {sample.db.close();}
});

test('interrupted updates persist discovered callers and analyze them on resume',async()=>{
 const boundary={traceId:'resume-boundary',fromFile:'caller.js',toFile:'logic.py',from:'Caller',to:'dispatch',action:'Invoke'};
 const sample=await fixture({rows:[...syntaxRows('logic.py',code(1)),boundary],changes:[{kind:'modified',path:'logic.py'}],files:{[sha('a')]:{'logic.py':code(1)},[sha('b')]:{'logic.py':code(2)}}});
 const analyze=sample.analyze.getMockImplementation(),controller=new AbortController();
 sample.analyze.mockImplementation(async args=>args.change.path==='caller.js'?{rows:[(await readRecord(sample.db,STORE,sample.scope)).find(row=>row.traceId==='resume-boundary')],manifestKey:'synthetic-impact'}:analyze(args));
 try{
  await expect(runAutomaticArchitectureUpdate({...sample.options,signal:controller.signal,onProgress:progress=>{if(progress.phase==='Architecture updated')controller.abort();}})).rejects.toMatchObject({name:'AbortError'});
  expect((await readRecord(sample.db,STORE,sample.scope+':metadata')).assuranceUpdate.pendingImpactCount).toBe(1);
  const revision=await activeSourceRevision(sample.scope);
  const result=await runAutomaticArchitectureUpdate({...sample.options,observation:{...sample.observation,generation:revision.sequence}});
  expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toEqual(['logic.py','caller.js']);
  expect(result.impactedFiles).toBe(1);expect(result.files).toBe(2);expect(result.revision.commitSha).toBe(sha('b'));
 }finally{sample.db.close();}
});

test('a changed remote head cannot silently retain an older partially applied update, even with zero net changes',async()=>{
 const sample=await fixture({rows:[],changes:[{kind:'added',path:'first.py'},{kind:'added',path:'second.py'}],files:{[sha('b')]:{'first.py':code(1),'second.py':code(1)}}});
 const controller=new AbortController();
 try{
  await expect(runAutomaticArchitectureUpdate({...sample.options,signal:controller.signal,onProgress:p=>{if(p.phase==='Architecture updated')controller.abort();}})).rejects.toMatchObject({name:'AbortError'});
  const revision=await activeSourceRevision(sample.scope),saved=await readRecord(sample.db,STORE,sample.scope);
  await expect(runAutomaticArchitectureUpdate({...sample.options,observation:{...sample.observation,generation:revision.sequence,targetSha:sha('c'),total:0}})).rejects.toThrow('partially applied');
  expect(await readRecord(sample.db,STORE,sample.scope)).toEqual(saved);expect((await activeSourceRevision(sample.scope)).commitSha).toBe(sha('a'));
 }finally{sample.db.close();}
});

test('a newer commit with no file differences advances the baseline with an explicit unchanged version',async()=>{
 const sample=await fixture({rows:[],changes:[],files:{}});
 try{
  const result=await runAutomaticArchitectureUpdate(sample.options);
  expect(result.files).toBe(0);expect(result.revision.commitSha).toBe(sha('b'));expect(sample.stage).not.toHaveBeenCalled();
  expect((await listSourceVersions(sample.scope))[0]).toMatchObject({kind:'Automatic update',automatic:{reason:'No file differences between pinned revisions.'}});
 }finally{sample.db.close();}
});

test('unchanged updates recover legacy pinned baselines from saved run provenance',async()=>{
 const sample=await fixture({rows:[],changes:[],files:{}});
 try{
  await putRawRecord(sample.db,STORE,sample.scope+':metadata',{});
  await putRawRecord(sample.db,STORE,sample.scope+':run',{source:{sourceType:'github',snapshotId:sha('a')}});
  const result=await runAutomaticArchitectureUpdate(sample.options);expect(result.revision.commitSha).toBe(sha('b'));
 }finally{sample.db.close();}
});
