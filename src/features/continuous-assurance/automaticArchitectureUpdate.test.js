import {assessSourceDiff} from './sourceDiffTriage';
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
  await putRawRecord(db,STORE,scope+':run',{sourceFileTypes:['.py','.js','.yaml']});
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
  const options = {scope,repo:{owner:'example',repo:'control'},observation,stage,assessDiff:args=>assessSourceDiff({...args,readFile,request:async()=>JSON.stringify({decision:'analyze',behaviorChanged:true,interfacesChanged:false,dependenciesChanged:false,uncertain:false,reason:'Synthetic behavior change.'})}),
    openObservations:async () => ({get:async (_,key) => changes.slice(key[1] * 50,key[1] * 50 + 50),close(){}})};
  return {scope,db,options,stage,analyze,readFile,observation};
}

test('automatic scoped analysis merges new, modified, deleted and unchanged files into the current baseline',async () => {
  const original = [...syntaxRows('logic.py',code(1)),...syntaxRows('deleted.py',code(1))];
  const sample = await fixture({
    rows:original,changes:[{kind:'modified',path:'logic.py'},{kind:'added',path:'new.py'},
      {kind:'deleted',path:'deleted.py'},{kind:'modified',path:'README.md'},{kind:'modified',path:'notes.rst'}],
    files:{[sha('a')]:{'logic.py':code(1),'deleted.py':code(1)},[sha('b')]:{'logic.py':code(2),'new.py':code(1)}},
  });
  try {
    const result = await runAutomaticArchitectureUpdate(sample.options);
    expect(result.plan.exclusions).toContainEqual({path:'README.md',reason:'markdown'});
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

test.each(['changed','reverted','canceled','unavailable','missing-history','returned'])('reconciles a moved head after interruption: %s',async scenario=>{
 const files={[sha('a')]:{},[sha('b')]:{'first.py':code(1),'second.py':code(1)},
   [sha('c')]:scenario==='reverted'?{}:{'first.py':code(2),'second.py':code(1)}};
 const sample=await fixture({rows:[],changes:[{kind:'added',path:'first.py'},{kind:'added',path:'second.py'}],files});
 const controller=new AbortController();
 const inventory=jest.fn(()=>{throw Error('Unexpected intermediate snapshot request');});
 try{
  await expect(runAutomaticArchitectureUpdate({...sample.options,signal:controller.signal,onProgress:p=>{if(p.phase==='Architecture updated')controller.abort();}})).rejects.toMatchObject({name:'AbortError'});
  const revision=await activeSourceRevision(sample.scope),saved=await readRecord(sample.db,STORE,sample.scope);
  const recoveryController=new AbortController(),phaseEvents=[];
  const empty=['reverted','returned'].includes(scenario);
  if(scenario==='missing-history')await putRawRecord(sample.db,STORE,sample.scope+':assurance:version:1',null);
  const options={...sample.options,inventory,signal:recoveryController.signal,
   openObservations:scenario==='unavailable'?async()=>({get:async()=>undefined,close(){}}):sample.options.openObservations,
   observation:{...sample.observation,generation:revision.sequence,targetSha:sha(scenario==='returned'?'a':'c'),total:empty?0:2},
   onProgress:p=>{phaseEvents.push(p);if(scenario==='canceled'&&p.phase==='Architecture updated')recoveryController.abort();}};
  if(['unavailable','missing-history'].includes(scenario)){
   await expect(runAutomaticArchitectureUpdate(options)).rejects.toThrow(/page is missing|Cannot verify/);
   expect(await readRecord(sample.db,STORE,sample.scope)).toEqual(saved);
   expect(await activeSourceRevision(sample.scope)).toEqual(revision);
   return;
  }
  let result;
  if(scenario==='canceled'){
   await expect(runAutomaticArchitectureUpdate(options)).rejects.toMatchObject({name:'AbortError'});
   const latest=await activeSourceRevision(sample.scope);
   result=await runAutomaticArchitectureUpdate({...options,signal:undefined,onProgress:undefined,observation:{...options.observation,generation:latest.sequence}});
  }else result=await runAutomaticArchitectureUpdate(options);
  expect(result.revision.commitSha).toBe(options.observation.targetSha);
  expect(result.revision).toEqual(await activeSourceRevision(sample.scope));
  expect(inventory).not.toHaveBeenCalled();
  expect(phaseEvents.every(event=>event.updateStage==='aggregate'&&event.updateTargetSha===options.observation.targetSha)).toBe(true);
  expect((await listSourceVersions(sample.scope)).some(version=>version.kind==='Automatic update'&&version.commitSha===sha('b'))).toBe(false);
  const calls=sample.analyze.mock.calls.map(([args])=>[args.change.path,args.observation.targetSha]);
  expect(calls.filter(([path,ref])=>path==='first.py'&&ref===sha('b'))).toHaveLength(1);
  expect(calls.filter(([path,ref])=>path==='second.py'&&ref===sha('b'))).toHaveLength(0);
  expect(calls.filter(([path,ref])=>path==='second.py'&&ref===sha('c'))).toHaveLength(empty?0:1);
  const active=(await readRecord(sample.db,STORE,sample.scope)).filter(row=>row.lineage?.status!=='historical');
  expect(active).toHaveLength(empty?0:2);
  if(!empty)expect(calls).toContainEqual(['first.py',sha('c')]);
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

test.each(['Error','AbortError'])('automatic update records %s failures without swallowing them',async name=>{
 const sample=await fixture({rows:[],changes:[{kind:'added',path:'new.py'}],files:{}});
 const error=Object.assign(new Error('Synthetic update failure'),{name,code:'SYNTHETIC_FAILURE'});
 const recordDiagnostic=jest.fn();
 const previous=window.xhandleDesktop;
 window.xhandleDesktop={recordDiagnostic};
 try{
  await expect(runAutomaticArchitectureUpdate({...sample.options,stage:async()=>{throw error;}})).rejects.toBe(error);
  expect(recordDiagnostic).toHaveBeenCalledWith(expect.objectContaining({operation:'architecture.automatic-update',stage:'start'}));
  expect(recordDiagnostic).toHaveBeenCalledWith(expect.objectContaining({operation:'architecture.automatic-update',stage:name==='AbortError'?'canceled':'error',error:expect.arrayContaining([expect.objectContaining({code:'SYNTHETIC_FAILURE'})])}));
 }finally{window.xhandleDesktop=previous;sample.db.close();}
});

test('JavaScript comment-only diffs preserve architecture without analysis or dependency expansion',async()=>{
 const boundary={traceId:'boundary-js',fromFile:'caller.js',from:'caller',toFile:'service.js',to:'run',action:'Invoke'};
 const sample=await fixture({rows:[boundary],changes:[{kind:'modified',path:'service.js'}],files:{[sha('a')]:{'service.js':'export function run(){return 1;}'},[sha('b')]:{'service.js':'// Ordinary explanation\nexport function run() { return 1; }'}}});
 try{
  const result=await runAutomaticArchitectureUpdate(sample.options);
  expect(result.files).toBe(1);expect(sample.analyze).not.toHaveBeenCalled();
  expect(await readRecord(sample.db,STORE,sample.scope)).toEqual([boundary]);
  expect((await readRecord(sample.db,STORE,sample.scope+':metadata')).assuranceUpdate.diffAssessment.method).toBe('equivalent-source-syntax-v1');
  expect(result.revision.commitSha).toBe(sha('b'));
 }finally{sample.db.close();}
});

test('new files outside baseline types are recorded without reads or AI; eligible new files are analyzed',async()=>{
 const sample=await fixture({rows:[],changes:[{kind:'added',path:'new.rb'},{kind:'added',path:'new.py'}],files:{[sha('b')]:{'new.py':code(1)}}});
 try{
  const result=await runAutomaticArchitectureUpdate(sample.options);
  expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toEqual(['new.py']);
  expect(sample.readFile.mock.calls.some(([args])=>args.path==='new.rb')).toBe(false);
  expect(sample.stage.mock.calls[0][0].diffAssessment).toMatchObject({decision:'outside-scope',evidence:{fileType:'.rb',baselineFileTypes:['.js','.py','.yaml']}});
  expect(result.files).toBe(2);expect(result.counts.unchangedFiles).toBe(1);expect(result.revision.commitSha).toBe(sha('b'));
 }finally{sample.db.close();}
});

test('new caller relationships do not trigger reanalysis of every outgoing dependency',async()=>{
 const sample=await fixture({rows:[{traceId:'saved-service',fromFile:'service.js',toFile:'service.js',from:'serve',to:'store',action:'Call'}],changes:[{kind:'added',path:'client.js'}],files:{}});
 sample.analyze.mockResolvedValue({rows:[{fromFile:'client.js',toFile:'service.js',from:'request',to:'serve',action:'Call'}],manifestKey:'synthetic-new-caller'});
 try{
  const result=await runAutomaticArchitectureUpdate(sample.options);
  expect(result.files).toBe(1);expect(result.impactedFiles).toBe(0);expect(sample.analyze).toHaveBeenCalledTimes(1);
  expect(result.revision.commitSha).toBe(sha('b'));
 }finally{sample.db.close();}
});

test('legacy pending outbound references are pruned on resume while real incoming callers remain',async()=>{
 const boundary={traceId:'incoming-real',fromFile:'caller.js',toFile:'logic.py',from:'Caller',to:'dispatch',action:'Invoke'};
 const sample=await fixture({rows:[...syntaxRows('logic.py',code(1)),boundary],changes:[{kind:'modified',path:'logic.py'}],files:{[sha('a')]:{'logic.py':code(1)},[sha('b')]:{'logic.py':code(2)}}});
 const originalAnalyze=sample.analyze.getMockImplementation(),controller=new AbortController();
 sample.analyze.mockImplementation(async args=>args.change.path==='caller.js'?{rows:[(await readRecord(sample.db,STORE,sample.scope)).find(row=>row.traceId===boundary.traceId)],manifestKey:'synthetic-caller'}:originalAnalyze(args));
 try{
  await expect(runAutomaticArchitectureUpdate({...sample.options,signal:controller.signal,onProgress:p=>{if(p.phase==='Architecture updated')controller.abort();}})).rejects.toMatchObject({name:'AbortError'});
  const {stageRecord}=require('../code-architecture-storage/chunkedRecord');
  const metadata=await readRecord(sample.db,STORE,sample.scope+':metadata');
  metadata.assuranceUpdate.impactTargets=await stageRecord(sample.db,STORE,sample.scope+':assurance:impact-targets',['caller.js','unaffected-dependency.js']);
  metadata.assuranceUpdate.impactTargetCount=2;metadata.assuranceUpdate.pendingImpactCount=2;
  await putRawRecord(sample.db,STORE,sample.scope+':metadata',metadata);
  const revision=await activeSourceRevision(sample.scope);
  const result=await runAutomaticArchitectureUpdate({...sample.options,observation:{...sample.observation,generation:revision.sequence}});
  expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toEqual(['logic.py','caller.js']);
  expect(result.files).toBe(2);expect(result.revision.commitSha).toBe(sha('b'));
 }finally{sample.db.close();}
});


test.each([false,true])('review: a comment-only caller needs dependency review, reversed=%s',async reverse=>{
 const boundary={traceId:'review-order',fromFile:'caller.js',toFile:'logic.py',from:'Caller',to:'dispatch',action:'Invoke'};
 const sample=await fixture({rows:[...syntaxRows('logic.py',code(1)),boundary],changes:[{kind:'modified',path:'caller.js'},{kind:'modified',path:'logic.py'}],files:{[sha('a')]:{'caller.js':'function Caller(){dispatch();}','logic.py':code(1)},[sha('b')]:{'caller.js':'// comment\nfunction Caller(){dispatch();}','logic.py':code(2)}}});
 if(reverse)sample.options.openObservations=async()=>({get:async()=>[{kind:'modified',path:'logic.py'},{kind:'modified',path:'caller.js'}],close(){}});
 const original=sample.analyze.getMockImplementation();
 sample.analyze.mockImplementation(async args=>args.change.path==='caller.js'?{rows:[boundary],manifestKey:'synthetic'}:original(args));
 try{
  const result=await runAutomaticArchitectureUpdate(sample.options);
  expect(result.revision.commitSha).toBe(sha('b'));
  expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toContain('caller.js');
  const saved=await readRecord(sample.db,STORE,sample.scope);
  expect(saved.find(row=>row.traceId==='review-order').lineage.impactAssessedAtCommit).toBe(sha('b'));
 }finally{sample.db.close();}
});

test('review: baseline shell source must receive diff triage',async()=>{
 const sample=await fixture({rows:[],changes:[{kind:'modified',path:'run.sh'}],files:{[sha('a')]:{'run.sh':'echo ready\n'},[sha('b')]:{'run.sh':'# comment\necho ready\n'}}});
 sample.options.assessDiff=jest.fn(sample.options.assessDiff);
 try{await runAutomaticArchitectureUpdate(sample.options);expect(sample.options.assessDiff).toHaveBeenCalledTimes(1);}finally{sample.db.close();}
});

test('a previously skipped caller remains pending across cancellation and resume',async()=>{
 const boundary={traceId:'pending-caller',fromFile:'caller.js',toFile:'logic.py',from:'Caller',to:'dispatch',action:'Invoke'};
 const sample=await fixture({rows:[...syntaxRows('logic.py',code(1)),boundary],changes:[{kind:'modified',path:'caller.js'},{kind:'modified',path:'logic.py'}],files:{[sha('a')]:{'caller.js':'function Caller(){dispatch();}','logic.py':code(1)},[sha('b')]:{'caller.js':'// comment\nfunction Caller(){dispatch();}','logic.py':code(2)}}});
 const original=sample.analyze.getMockImplementation(),controller=new AbortController();
 sample.analyze.mockImplementation(args=>args.change.path==='caller.js'?Promise.resolve({rows:[boundary],manifestKey:'synthetic'}):original(args));
 try{
  await expect(runAutomaticArchitectureUpdate({...sample.options,signal:controller.signal,onProgress:p=>{if(p.phase==='Architecture updated'&&p.path==='logic.py')controller.abort();}})).rejects.toMatchObject({name:'AbortError'});
  const metadata=await readRecord(sample.db,STORE,sample.scope+':metadata');
  expect(metadata.assuranceUpdate.pendingImpactCount).toBe(1);
  expect(metadata.assuranceUpdate.reviewedCount).toBe(1);
  const revision=await activeSourceRevision(sample.scope);
  expect(revision.commitSha).toBe(sha('a'));
  const result=await runAutomaticArchitectureUpdate({...sample.options,observation:{...sample.observation,generation:revision.sequence}});
  expect(result.revision.commitSha).toBe(sha('b'));
  expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toEqual(['logic.py','caller.js']);
 }finally{sample.db.close();}
});

test('unstable dependency cycles stop without advancing the baseline',async()=>{
 const rows=[{traceId:'cycle-a',fromFile:'a.js',from:'A',toFile:'b.js',to:'B',action:'Call'}, {traceId:'cycle-b',fromFile:'b.js',from:'B',toFile:'a.js',to:'A',action:'Call'}];
 const sample=await fixture({rows,changes:[{kind:'modified',path:'a.js'}],files:{[sha('a')]:{'a.js':'function A(){B(1);}'},[sha('b')]:{'a.js':'function A(){B(2);}'}}});
 let calls=0;
 sample.analyze.mockImplementation(async({change})=>({rows:rows.filter(row=>row.fromFile===change.path).map(row=>({...row,fromDetails:'Assessment '+(++calls)})),manifestKey:'synthetic-cycle'}));
 try{
  await expect(runAutomaticArchitectureUpdate(sample.options)).rejects.toMatchObject({code:'ARCHITECTURE_DEPENDENCY_REVIEW_UNSTABLE'});
  expect((await activeSourceRevision(sample.scope)).commitSha).toBe(sha('a'));
  expect((await readRecord(sample.db,STORE,sample.scope+':metadata')).assuranceUpdate.pendingImpactCount).toBeGreaterThan(0);
 }finally{sample.db.close();}
});

test('retired caller relationships are marked assessed and do not requeue after resume',async()=>{
 const boundary={traceId:'retired-caller',fromFile:'caller.js',toFile:'logic.py',from:'Caller',to:'dispatch',action:'Invoke'};
 const sample=await fixture({rows:[...syntaxRows('logic.py',code(1)),boundary],changes:[{kind:'modified',path:'logic.py'}],files:{[sha('a')]:{'logic.py':code(1)},[sha('b')]:{'logic.py':code(2)}}});
 const original=sample.analyze.getMockImplementation(),controller=new AbortController();
 sample.analyze.mockImplementation(args=>args.change.path==='caller.js'?Promise.resolve({rows:[],manifestKey:'synthetic-retirement'}):original(args));
 try{
  await expect(runAutomaticArchitectureUpdate({...sample.options,signal:controller.signal,onProgress:p=>{if(p.phase==='Architecture updated'&&p.path==='caller.js')controller.abort();}})).rejects.toMatchObject({name:'AbortError'});
  const retired=(await readRecord(sample.db,STORE,sample.scope)).find(row=>row.traceId===boundary.traceId);
  expect(retired.lineage).toMatchObject({status:'historical',impactAssessedAtCommit:sha('b')});
  const revision=await activeSourceRevision(sample.scope);
  await runAutomaticArchitectureUpdate({...sample.options,observation:{...sample.observation,generation:revision.sequence}});
  expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toEqual(['logic.py','caller.js']);
 }finally{sample.db.close();}
});

test('coalesces more than three changed dependencies before reviewing their shared caller',async()=>{
 const dependencies=['alpha.js','beta.js','gamma.js','delta.js','epsilon.js'];
 const boundary=dependencies.map((path,index)=>({traceId:'fan-in-'+index,fromFile:'caller.js',from:'Caller',toFile:path,to:'service',action:'Call'}));
 const owned=dependencies.map((path,index)=>({traceId:'service-'+index,fromFile:path,from:'service',toFile:path,to:'local',action:'Call',fromDetails:'Before'}));
 const changes=[{kind:'modified',path:'caller.js'},...dependencies.map(path=>({kind:'modified',path}))];
 const files={};
 for(const commit of [sha('a'),sha('b')])files[commit]=Object.fromEntries(changes.map(({path})=>[path,'function run(){return '+(commit===sha('a')?1:2)+';}']));
 const sample=await fixture({rows:[...boundary,...owned],changes,files});
 sample.analyze.mockImplementation(async({change})=>({rows:change.path==='caller.js'?boundary:owned.filter(row=>row.fromFile===change.path).map(row=>({...row,fromDetails:'After'})),manifestKey:'synthetic-fan-in'}));
 try{
  const result=await runAutomaticArchitectureUpdate(sample.options);
  expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toEqual([...dependencies,'caller.js']);
  expect(result.files).toBe(6);expect(result.revision.commitSha).toBe(sha('b'));
  expect((await readRecord(sample.db,STORE,sample.scope+':metadata')).assuranceUpdate.pendingImpactCount).toBe(0);
 }finally{sample.db.close();}
});

test.each([[2,'added'],[3,'added'],[4,'added'],[4,'modified']])('default automatic stage overlaps %i independent %s files but publishes in scheduler order',async (count,kind)=>{
  const paths=['first.js','second.js','third.js','z-last.js'].slice(0,count);
  const providerModule=require('./incrementalSource');
  const acquisition=require('../code-architecture-context/codeSourceAcquisition');
  const sample=await fixture({rows:syntaxRows('baseline.py',code(1)),changes:paths.map(path=>({kind,path})),files:{}});
  const capacity=jest.spyOn(require('./assuranceCapacity'),'assuranceLookaheadLimit').mockReturnValue(count-1);
  const releases=new Map(),finished=[];
  const calls=[];
  const provider=jest.spyOn(providerModule,'analyzeWithProvider').mockImplementation(async({change,onProgress})=>{
    onProgress?.({message:'Chunk saved',completedChunks:2,totalChunks:5,lastSavedAt:1234,retryCount:1});
    calls.push(change.path);
    // Each earlier file waits for its successor. All files must overlap.
    const gate=new Promise(resolve=>releases.set(change.path,resolve));
    if(releases.size===count)releases.get(paths.at(-1))();
    await gate;
    finished.push(change.path);
    releases.get(paths[paths.indexOf(change.path)-1])?.();
    return {rows:[{fromFile:change.path,toFile:change.path,from:'run',to:'deliver',action:'Call'}],manifestKey:'synthetic-'+change.path};
  });
  const read=jest.spyOn(acquisition,'readGitHubSnapshotFile').mockResolvedValue({content:'export function run(){deliver();}',textDigest:'synthetic'});
  const published=[],events=[];
  try{
    await runAutomaticArchitectureUpdate({...sample.options,stage:stageSourceChange,assessDiff:async({change,observation})=>({decision:'analyze',evidence:{path:change.path,baselineSha:observation.baselineSha,targetSha:observation.targetSha}}),onProgress:value=>{events.push(value);if(value.phase==='Architecture updated')published.push(value.path);}});
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({completedChunks:2,totalChunks:5,lastSavedAt:1234,retryCount:1,completed:0,total:count})]));
    expect(finished).toEqual([...paths].reverse());expect(calls.sort()).toEqual(paths);
    expect(published).toEqual(paths);
    expect((await activeSourceRevision(sample.scope)).commitSha).toBe(sha('b'));
    const rows=await readRecord(sample.db,STORE,sample.scope);
    expect(rows.filter(row=>row.lineage?.status!=='historical').map(row=>row.fromFile).sort()).toEqual(['baseline.py',...paths]);
  }finally{capacity.mockRestore();provider.mockRestore();read.mockRestore();sample.db.close();}
});

test('a moved target restores the latest completed baseline and skips superseded files across multiple merges',async()=>{
 const files={[sha('a')]:{},[sha('b')]:{'keep.py':code(1)},[sha('c')]:{'keep.py':code(1),'obsolete.py':code(2),'temporary.py':code(2),'pending.py':code(3)},
   [sha('d')]:{'keep.py':code(1),'latest.py':code(4)}};
 const sample=await fixture({rows:[],files,changes:[{kind:'added',path:'keep.py'}]});
 const options=async(target,paths)=>({...sample.options,
   observation:{...sample.observation,baselineSha:sha('b'),targetSha:sha(target),generation:(await activeSourceRevision(sample.scope)).sequence,total:paths.length},
   openObservations:async()=>({get:async()=>paths.map(path=>({kind:'added',path})),close(){}})});
 try{
   await runAutomaticArchitectureUpdate(sample.options);
   const baseline=await readRecord(sample.db,STORE,sample.scope);
   const stop=new AbortController();
   await expect(runAutomaticArchitectureUpdate({...await options('c',['obsolete.py','temporary.py','pending.py']),
     signal:stop.signal,onProgress:event=>{if(event.completed===2)stop.abort();}})).rejects.toMatchObject({name:'AbortError'});
   sample.analyze.mockClear();
   const result=await runAutomaticArchitectureUpdate(await options('d',['latest.py']));
   expect(result.revision.commitSha).toBe(sha('d'));
   expect(result.plan).toMatchObject({added:1,previousTarget:sha('c'),baselineSha:sha('b')});
   expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toEqual(['latest.py']);
   const rows=await readRecord(sample.db,STORE,sample.scope);
   expect(rows.map(row=>row.fromFile)).toEqual(['keep.py','latest.py']);
   expect(rows[0]).toEqual(baseline[0]);
 }finally{sample.db.close();}
});

test('resumed automatic analysis records paired npm promotion evidence and continues to source',async()=>{
 const paths=['package-lock.json','package.json','next.py'];
 const changes=[{kind:'added',path:'intro.rst'},...paths.slice(0,2).map(path=>({path,kind:'modified',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'})),{path:paths[2],kind:'added'}];
 const sample=await fixture({rows:[],changes,files:{[sha('b')]:{'next.py':code(1)}}});
 const acquisition=require('../code-architecture-context/codeSourceAcquisition');
 const read=jest.spyOn(acquisition,'readGitHubSnapshotFile').mockImplementation(async({ref,path})=>{
   const before=ref===sha('a'),dependencies=before?{}:{unit:'1.0.0'};
   const pkg={version:'1.0.0',integrity:'synthetic',resolved:'https://example.invalid/unit',...(before?{dev:true}:{})};
   return {content:JSON.stringify(path==='package.json'?{dependencies}:{lockfileVersion:3,packages:{
     '':{dependencies},'node_modules/unit':pkg,'node_modules/other':{description:'x'.repeat(70000)}}})};
 });
 try{
   const stop=new AbortController();
   await expect(runAutomaticArchitectureUpdate({...sample.options,signal:stop.signal,onProgress:p=>{if(p.phase==='Architecture updated')stop.abort();}})).rejects.toMatchObject({name:'AbortError'});
   const revision=await activeSourceRevision(sample.scope);
   const result=await runAutomaticArchitectureUpdate({...sample.options,observation:{...sample.observation,generation:revision.sequence}});
   expect(result.plan.resumed).toBe(1);
   expect(result.revision.commitSha).toBe(sha('b'));
   expect(read).toHaveBeenCalledTimes(4);
   expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toEqual(['next.py']);
   for(const path of paths.slice(0,2)){
     const saved=await rawRecord(sample.db,STORE,sample.scope+':assurance:approved-impact:'+JSON.stringify(path));
     expect(saved).toMatchObject({method:'npm-dependency-promotion-v1',path,decision:'no-impact'});
   }
 }finally{read.mockRestore();sample.db.close();}
});

test('a test-only comparison advances the pinned baseline without source reads or analysis',async()=>{
 const changes=['unit.test.js','src/view.spec.jsx','scripts/diagnostics/worker.test.cjs','tests/helper.ts','__tests__/module.js','test_unit.py','src/worker_test.go'].map((path,i)=>({kind:i%2?'modified':'added',path}));
 const sample=await fixture({rows:syntaxRows('logic.py',code(1)),changes,files:{}});
 try{
  const result=await runAutomaticArchitectureUpdate(sample.options);
  expect(result).toMatchObject({files:0,detectedFiles:changes.length,plan:{excludedTests:changes.length},revision:{commitSha:sha('b')}});
  expect(sample.stage).not.toHaveBeenCalled();
  expect(sample.readFile).not.toHaveBeenCalled();
  expect(sample.analyze).not.toHaveBeenCalled();
 }finally{sample.db.close();}
});

test('automatic reviews skip test callers and keep similarly named application files',async()=>{
 const boundary={traceId:'test-call',fromFile:'client.test.js',from:'test',toFile:'logic.py',to:'dispatch',action:'Call'};
 const sample=await fixture({rows:[...syntaxRows('logic.py',code(1)),boundary],changes:[
  {kind:'added',path:'extra.test.js'},{kind:'modified',path:'client.test.js'},{kind:'modified',path:'logic.py'},{kind:'added',path:'contest.py'}],
  files:{[sha('a')]:{'logic.py':code(1)},[sha('b')]:{'logic.py':code(2),'contest.py':code(3)}}});
 try{
  const result=await runAutomaticArchitectureUpdate(sample.options);
  expect(result).toMatchObject({files:2,detectedFiles:4,plan:{excludedTests:2,additional:0}});
  expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toEqual(['logic.py','contest.py']);
  expect(sample.readFile.mock.calls.some(([args])=>args.path.includes('.test.'))).toBe(false);
  expect(await readRecord(sample.db,STORE,sample.scope)).toContainEqual(boundary);
 }finally{sample.db.close();}
});

test.each(['tests/logic.py','scripts/diagnostics/logic.py','dist/logic.py'])('moving source into excluded path %s retires old relationships without reading it',async path=>{
 const sample=await fixture({rows:syntaxRows('logic.py',code(1)),changes:[{kind:'renamed',previousPath:'logic.py',path}],files:{}});
 try{
  const result=await runAutomaticArchitectureUpdate(sample.options);
  expect(result.counts.removed).toBe(1);
  expect(sample.analyze).not.toHaveBeenCalled();
  expect(sample.readFile).not.toHaveBeenCalled();
 }finally{sample.db.close();}
});

test('resume preserves previous reviews of tests without counting them against remaining source work',async()=>{
 const changes=[{kind:'added',path:'unit.test.js'},{kind:'added',path:'service.py'}];
 const sample=await fixture({rows:[],changes,files:{[sha('b')]:{'service.py':code(1)}}});
 try{
  const {protectSourceCheckpoint}=require('./sourceCheckpoints');
  const {mergeReviewedSource}=require('./sourceVersions');
  const {proposalKey}=require('./incrementalSource');
  await protectSourceCheckpoint(sample.scope,{baselineSha:sha('a')});
  const proposal=await stageSourceChange({...sample.options,change:changes[0],automatic:true,provider:true,deferBaselineAdvance:true,
    analyze:async()=>({rows:[],manifestKey:'synthetic-prior-test'})});
  await mergeReviewedSource(sample.scope,proposalKey(sample.scope,sample.observation,changes[0]),proposal.id);
  const revision=await activeSourceRevision(sample.scope);
  const result=await runAutomaticArchitectureUpdate({...sample.options,observation:{...sample.observation,generation:revision.sequence}});
  expect(result).toMatchObject({files:1,detectedFiles:2,plan:{excludedTests:1,resumed:0},revision:{commitSha:sha('b')}});
  expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toEqual(['service.py']);
 }finally{sample.db.close();}
});

test('development outputs are accounted for without source reads for added and modified files',async()=>{
 const paths=['scripts/diagnostics/check.cjs','tools/validation/probe.py','benchmarks/speed.py','fixtures/sample.js','dist/app.js','output/report.json','src/__pycache__/item.pyc'];
 const changes=paths.map((path,i)=>({kind:i%2?'modified':'added',path}));
 const sample=await fixture({rows:syntaxRows('logic.py',code(1)),changes,files:{}});
 try{
  const result=await runAutomaticArchitectureUpdate(sample.options);
  expect(result).toMatchObject({files:0,detectedFiles:paths.length,plan:{excludedNonProduction:paths.length,excludedTests:0},revision:{commitSha:sha('b')}});
  expect(result.plan.exclusions.map(item=>item.path)).toEqual(paths);
  expect(sample.readFile).not.toHaveBeenCalled();expect(sample.analyze).not.toHaveBeenCalled();expect(sample.stage).not.toHaveBeenCalled();
 }finally{sample.db.close();}
});

test.each(['ARCHITECTURE_IMPACT_REVIEW_REQUIRED','ARCHITECTURE_GROUNDING_REVIEW_REQUIRED'])('defers %s and transitive callers, commits independent work, and retries without repeating it',async reviewCode=>{
  const sample=await fixture({rows:[{traceId:'dependency',fromFile:'caller.py',toFile:'blocked.yaml',from:'Caller',to:'Configuration',action:'Read'}],
    changes:[{kind:'modified',path:'blocked.yaml'},{kind:'added',path:'independent.py'},{kind:'modified',path:'caller.py'}],
    files:{[sha('b')]:{'independent.py':code(1)}}});
  const stage=jest.fn(async args=>{
    if(args.change.path==='blocked.yaml')throw Object.assign(Error('Synthetic review needed'),{code:reviewCode});
    return sample.stage(args);
  });
  try{
    await expect(runAutomaticArchitectureUpdate({...sample.options,stage,assessDiff:async()=>({decision:'analyze'})})).rejects.toMatchObject({
      code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED',completed:1,total:3,
      deferredFiles:expect.arrayContaining([{path:'blocked.yaml',reason:'Synthetic review needed'},{path:'caller.py',reason:'Waiting for review of blocked.yaml',dependency:'blocked.yaml'}]),
    });
    expect(stage.mock.calls.map(([args])=>args.change.path)).not.toContain('caller.py');
    const current=await activeSourceRevision(sample.scope);
    expect(current.commitSha).toBe(sha('a'));
    expect((await readRecord(sample.db,STORE,sample.scope)).some(row=>row.fromFile==='independent.py')).toBe(true);
    stage.mockClear();
    await expect(runAutomaticArchitectureUpdate({...sample.options,stage,assessDiff:async()=>({decision:'analyze'}),observation:{...sample.observation,generation:current.sequence}})).rejects.toMatchObject({completed:1,total:3});
    expect(stage.mock.calls.map(([args])=>args.change.path)).toEqual(['blocked.yaml']);
  }finally{sample.db.close();}
});

async function unchangedFixture(){
  const changes=[{kind:'added',path:'guide.rst'},{kind:'modified',path:'notes.txt'},{kind:'added',path:'other.rb'}];
  const rows=syntaxRows('logic.py',code(1));
  const sample=await fixture({files:{},changes,rows});
  const storage=require('../code-architecture-storage/chunkedRecord');
  const saved=await storage.stageRecord(sample.db,STORE,sample.scope,rows);
  await putRawRecord(sample.db,STORE,sample.scope,saved);
  return {...sample,changes,saved};
}

test('unchanged files share one merge and retain separate evidence, history and restart progress',async()=>{
  const sample=await unchangedFixture();
  const stop=new AbortController();
  const storage=require('../code-architecture-storage/chunkedRecord');
  const scans=jest.spyOn(storage,'iterateRecordDescriptorBatches');
  const versions=require('./sourceVersions');
  const merge=jest.spyOn(versions,'mergeReviewedSource');
  try{
    await expect(runAutomaticArchitectureUpdate({...sample.options,signal:stop.signal,onProgress:p=>{
      if(p.phase==='Architecture updated')stop.abort();
    }})).rejects.toMatchObject({name:'AbortError'});
    expect(merge).toHaveBeenCalledTimes(1);
    expect(merge.mock.calls[0][3]).toHaveLength(2);
    expect(scans).not.toHaveBeenCalled();
    expect(await rawRecord(sample.db,STORE,sample.scope)).toEqual(sample.saved);
    const revision=await activeSourceRevision(sample.scope);
    expect(revision.sequence).toBe(6);
    for(const [i,{path}] of sample.changes.entries()){
      const {target}=await previewSourceVersion(sample.scope,2*i+2);
      expect(target.summary.file).toBe(path);
      expect(target.metadata.assuranceUpdate.reviewedCount).toBe(i+1);
    }
    const evidence=await rawRecord(sample.db,STORE,sample.scope+':assurance:approved-impact:'+JSON.stringify('other.rb'));
    expect(evidence.decision).toBe('outside-scope');
    const result=await runAutomaticArchitectureUpdate({...sample.options,observation:{...sample.observation,generation:revision.sequence}});
    expect(result.plan.resumed).toBe(3);
    expect(result.counts.unchangedFiles).toBe(3);
    expect(sample.analyze).not.toHaveBeenCalled();
  }finally{merge.mockRestore();scans.mockRestore();sample.db.close();}
});

test('cancellation before a batch publishes leaves the original version intact',async()=>{
  const sample=await unchangedFixture();
  const stop=new AbortController();
  try{
    await expect(runAutomaticArchitectureUpdate({...sample.options,signal:stop.signal,onProgress:p=>{
      if(p.phase==='Saving 3 unchanged file reviews')stop.abort();
    }})).rejects.toMatchObject({name:'AbortError'});
    expect((await activeSourceRevision(sample.scope)).sequence).toBe(0);
    expect(await rawRecord(sample.db,STORE,sample.scope+':metadata')).not.toHaveProperty('assuranceUpdate');
    expect((await runAutomaticArchitectureUpdate(sample.options)).counts.unchangedFiles).toBe(3);
  }finally{sample.db.close();}
});

test('transitive changes through an unchanged adapter publish once per path and reuse the updated graph',async()=>{
  const paths=['client.js','adapter.js','service.js'];
  const rows=paths.map((fromFile,i)=>({traceId:'edge-'+i,fromFile,toFile:paths[i+1]||fromFile,from:'run',to:'action',action:'Call',fromDetails:'before'}));
  const changes=[paths[0],paths[2]].map(path=>({kind:'modified',path}));
  const sample=await fixture({files:{},rows,changes});
  const {stageRecord}=require('../code-architecture-storage/chunkedRecord');
  await putRawRecord(sample.db,STORE,sample.scope,await stageRecord(sample.db,STORE,sample.scope,rows));
  const indexed=[];
  sample.analyze.mockImplementation(async({change})=>({rows:rows.filter(row=>row.fromFile===change.path).map(row=>({...row,fromDetails:'after'}))}));
  try{
    const result=await runAutomaticArchitectureUpdate({...sample.options,assessDiff:async({change,observation})=>({decision:'analyze',evidence:{path:change.path,baselineSha:observation.baselineSha,targetSha:observation.targetSha}}),
      stage:args=>{
        indexed.push(args.rowIndex.relationships?.root);
        return sample.stage(args);
      }});
    expect(sample.analyze.mock.calls.map(([args])=>args.change.path)).toEqual([...paths].reverse());
    expect(indexed.every(Boolean)).toBe(true);
    expect(new Set(indexed).size).toBe(3);
    expect(result.files).toBe(3);
    expect(result.revision.commitSha).toBe(sha('b'));
    expect((await readRecord(sample.db,STORE,sample.scope)).map(row=>row.traceId)).toEqual(rows.map(row=>row.traceId));
  }finally{sample.db.close();}
});

test('a failed functional refresh can resume without repeating file analysis or advancing the baseline',async()=>{
  const rows=syntaxRows('logic.py',code(1)).map(row=>({...row,functionalAbstraction:{version:1}}));
  const sample=await fixture({rows,changes:[{kind:'modified',path:'logic.py'}],
    files:{[sha('a')]:{'logic.py':code(1)},[sha('b')]:{'logic.py':code(2)}}});
  const sync=jest.spyOn(require('./functionalSync'),'synchronizeFunctionalRows').mockRejectedValueOnce(Error('Refresh failed'));
  try {
    await expect(runAutomaticArchitectureUpdate(sample.options)).rejects.toThrow('Refresh failed');
    expect((await activeSourceRevision(sample.scope)).commitSha).toBe(sha('a'));
    const current=await activeSourceRevision(sample.scope);
    sync.mockImplementationOnce(async rows=>({rows,functional:{active:1,processed:1}}));
    const result=await runAutomaticArchitectureUpdate({...sample.options,observation:{...sample.observation,generation:current.sequence}});
    expect(sync).toHaveBeenCalledTimes(2);
    expect(sample.analyze).toHaveBeenCalledTimes(1);
    expect(result.revision.commitSha).toBe(sha('b'));
  } finally {sync.mockRestore();sample.db.close();}
});
