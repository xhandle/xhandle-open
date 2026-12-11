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

test.each(['changed','reverted','canceled','unavailable'])('reconciles a moved head after interruption: %s',async scenario=>{
 const files={[sha('a')]:{},[sha('b')]:{'first.py':code(1),'second.py':code(1)},
   [sha('c')]:scenario==='reverted'?{}:{'first.py':code(2),'second.py':code(1)}};
 const sample=await fixture({rows:[],changes:[{kind:'added',path:'first.py'},{kind:'added',path:'second.py'}],files});
 const controller=new AbortController();
 const inventory=jest.fn(async(owner,repo,token,ref)=>{
   if(scenario==='unavailable')throw Error('Synthetic network failure');
   return Object.entries(files[ref]).map(([path,content])=>({path,sha:content,mode:'100644',entryKind:'file'}));
 });
 try{
  await expect(runAutomaticArchitectureUpdate({...sample.options,signal:controller.signal,onProgress:p=>{if(p.phase==='Architecture updated')controller.abort();}})).rejects.toMatchObject({name:'AbortError'});
  const revision=await activeSourceRevision(sample.scope),saved=await readRecord(sample.db,STORE,sample.scope);
  const recoveryController=new AbortController(),phaseEvents=[];
  const options={...sample.options,inventory,signal:recoveryController.signal,
   observation:{...sample.observation,generation:revision.sequence,targetSha:sha('c'),total:scenario==='reverted'?0:2},
   onProgress:p=>{phaseEvents.push(p);if(scenario==='canceled'&&p.phase==='Architecture updated')recoveryController.abort();}};
  if(scenario==='unavailable'){
   await expect(runAutomaticArchitectureUpdate(options)).rejects.toThrow('Synthetic network failure');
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
  expect(result.revision.commitSha).toBe(sha('c'));
  expect(phaseEvents).toEqual(expect.arrayContaining([expect.objectContaining({updateStage:'recovery',updateTargetSha:sha('b'),latestTargetSha:sha('c')})]));
  if(!['canceled','reverted'].includes(scenario))expect(phaseEvents).toEqual(expect.arrayContaining([expect.objectContaining({updateStage:'latest',updateTargetSha:sha('c'),latestTargetSha:sha('c')})]));
  const calls=sample.analyze.mock.calls.map(([args])=>[args.change.path,args.observation.targetSha]);
  expect(calls.filter(([path,ref])=>path==='first.py'&&ref===sha('b'))).toHaveLength(1);
  expect(calls.filter(([path,ref])=>path==='second.py'&&ref===sha('b'))).toHaveLength(1);
  expect(calls.filter(([path,ref])=>path==='second.py'&&ref===sha('c'))).toHaveLength(0);
  const active=(await readRecord(sample.db,STORE,sample.scope)).filter(row=>row.lineage?.status!=='historical');
  expect(active).toHaveLength(scenario==='reverted'?0:2);
  if(scenario!=='reverted')expect(calls).toContainEqual(['first.py',sha('c')]);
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

test('default automatic stage overlaps independent added files but publishes in scheduler order',async()=>{
  const providerModule=require('./incrementalSource');
  const acquisition=require('../code-architecture-context/codeSourceAcquisition');
  const sample=await fixture({rows:syntaxRows('baseline.py',code(1)),changes:[{kind:'added',path:'first.js'},{kind:'added',path:'second.js'}],files:{}});
  let release;const gate=new Promise(resolve=>{release=resolve;});let active=0,peak=0;
  const calls=[];
  const provider=jest.spyOn(providerModule,'analyzeWithProvider').mockImplementation(async({change,onProgress})=>{
    onProgress?.({message:'Chunk saved',completedChunks:2,totalChunks:5,lastSavedAt:1234,retryCount:1});
    calls.push(change.path);active++;peak=Math.max(peak,active);if(active===2)release();await gate;active--;
    return {rows:[{fromFile:change.path,toFile:change.path,from:'run',to:'deliver',action:'Call'}],manifestKey:'synthetic-'+change.path};
  });
  const read=jest.spyOn(acquisition,'readGitHubSnapshotFile').mockResolvedValue({content:'export function run(){deliver();}',textDigest:'synthetic'});
  const published=[],events=[];
  try{
    await runAutomaticArchitectureUpdate({...sample.options,stage:stageSourceChange,onProgress:value=>{events.push(value);if(value.phase==='Architecture updated')published.push(value.path);}});
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({completedChunks:2,totalChunks:5,lastSavedAt:1234,retryCount:1,completed:0,total:2})]));
    expect(peak).toBe(2);expect(calls.sort()).toEqual(['first.js','second.js']);
    expect(published).toEqual(['first.js','second.js']);
    expect((await activeSourceRevision(sample.scope)).commitSha).toBe(sha('b'));
    const rows=await readRecord(sample.db,STORE,sample.scope);
    expect(rows.filter(row=>row.lineage?.status!=='historical').map(row=>row.fromFile).sort()).toEqual(['baseline.py','first.js','second.js']);
  }finally{release();provider.mockRestore();read.mockRestore();sample.db.close();}
});
