import 'fake-indexeddb/auto';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord,readRecord} from '../code-architecture-storage/chunkedRecord';
import {runAutomaticArchitectureUpdate} from './automaticArchitectureUpdate';
import {activeSourceRevision} from './sourceVersions';

global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
global.TextEncoder=require('util').TextEncoder;
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
const base='a'.repeat(40),target='b'.repeat(40);
const row={from:'load',fromFile:'src/load.js',action:'store',to:'save',toFile:'src/store.js',traceId:'original',controlActionDetails:'save'};
test.each([false,true])('updates saved rows through version history and blocks unresolved changes (%s)',async review=>{
 const db=await openCbaIndexedDB(),scope='cba:repository:'+review;
 try{
  const original=[row,{...row,action:'retry',traceId:'other'},{...row,lineage:{status:'historical'},traceId:'past'}];
  await putRawRecord(db,STORE,scope,original);
  await putRawRecord(db,STORE,scope+':metadata',{commitSha:base,sourceType:'github'});
  const path=row.fromFile;
  const request=jest.fn(async()=>JSON.stringify({files:[{path,reason:'condition',review}],edits:[
    {row:2,path,line:1,quote:'save()',why:'condition',cells:{4:'save when ready'}}]}));
  const run=runAutomaticArchitectureUpdate({scope,repositoryMode:true,repo:{owner:'example',repo:'example'},
    observation:{baselineSha:base,targetSha:target,total:2,id:1,generation:0},
    openObservations:async()=>({get:async()=>[{path,kind:'modified'},{path:'src/load.test.js',kind:'added'}],close(){}}),
    repositoryTools:{request,read:async ref=>ref===base?'save()':'if(ready)save()'}});
  if(review){
    await expect(run).rejects.toMatchObject({code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED'});
    expect(await readRecord(db,STORE,scope)).toEqual(original);
    expect((await activeSourceRevision(scope)).commitSha).toBe(base);
  }else{
    const result=await run;
    expect(result.revision.commitSha).toBe(target);
    expect(result.counts.modified).toBe(1);
    const updated=await readRecord(db,STORE,scope);
    expect(updated[0]).toMatchObject({traceId:'original',controlActionDetails:'save when ready'});
    expect(updated.slice(1)).toEqual(original.slice(1));
  }
  expect(request).toHaveBeenCalledTimes(review?2:1);
 }finally{db.close();}
});

test('checks direct active callers and resumes a merged comparison without replaying edits',async()=>{
  const scope='cba:repository:resume',db=await openCbaIndexedDB();
  const versions=require('./sourceVersions');
  const original=[row,{...row,fromFile:'src/old.js',lineage:{status:'historical'}},
    {...row,fromFile:'src/upstream.js',toFile:row.fromFile}];
  const request=jest.fn(async input=>{
    const {files}=JSON.parse(input.split('\n').at(-1));
    const edits=files.some(f=>f.path===row.fromFile)?[
      {row:2,path:row.fromFile,line:1,quote:'save()',why:'new precondition',cells:{4:'save when ready'}}]:[];
    return JSON.stringify({files:files.map(({path})=>({path,reason:'checked',review:false})),edits});
  });
  const run=(generation,path=row.toFile)=>runAutomaticArchitectureUpdate({
    scope,repositoryMode:generation===0,repo:{owner:'example',repo:'example'},
    observation:{baselineSha:base,targetSha:target,total:1,id:1,generation},
    openObservations:async()=>({get:async()=>[{path,kind:'modified'}],close(){}}),
    repositoryTools:{request,read:async ref=>ref===base?'save()':'if(ready)save()'}
  });
  const interrupted=jest.spyOn(versions,'completeAutomaticUpdate').mockRejectedValueOnce(Error('simulated interruption'));
  try{
    await putRawRecord(db,STORE,scope,original);
    await putRawRecord(db,STORE,scope+':metadata',{commitSha:base,sourceType:'github'});
    await expect(run(0)).rejects.toThrow('simulated interruption');
    interrupted.mockRestore();
    const {sequence}=await activeSourceRevision(scope);
    expect(sequence).toBe(2);
    const inputs=request.mock.calls.flatMap(([input])=>JSON.parse(input.split('\n').at(-1)).files);
    expect(inputs.map(f=>f.path).sort()).toEqual([row.fromFile,row.toFile]);
    expect(inputs.find(f=>f.path===row.fromFile).prior[0][0]).toBe(2);
    request.mockClear();
    await expect(run(sequence,'src/different.js')).rejects.toThrow('comparison changed');
    const result=await run(sequence);
    expect(result).toMatchObject({files:2,impactedFiles:1,revision:{sequence:4,commitSha:target}});
    expect(request).not.toHaveBeenCalled();
    expect((await readRecord(db,STORE,scope))[0].controlActionDetails).toBe('save when ready');
  }finally{interrupted.mockRestore();db.close();}
});

test('a missed local exchange blocks publication even after two confident empty answers',async()=>{
  const db=await openCbaIndexedDB(),scope='cba:repository:coverage',path=row.fromFile;
  try{
    await putRawRecord(db,STORE,scope,[row]);
    await putRawRecord(db,STORE,scope+':metadata',{commitSha:base,sourceType:'github'});
    const request=jest.fn(async input=>JSON.stringify(input.startsWith('Resolve only')?
      {review:false,line:2,quote:'dispatch()',reason:'checked',edits:[]}:
      {files:[{path,review:false,reason:'checked'}],edits:[]}));
    const run=runAutomaticArchitectureUpdate({scope,repositoryMode:true,repo:{owner:'example',repo:'example'},
      observation:{baselineSha:base,targetSha:target,total:1,id:1,generation:0},
      openObservations:async()=>({get:async()=>[{path,kind:'modified'}],close(){}}),
      repositoryTools:{request,read:async ref=>ref===base?'function load(){save()}':
        'function dispatch(){save()}\nfunction load(){dispatch()}'}});
    await expect(run).rejects.toMatchObject({code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED'});
    expect(request).toHaveBeenCalledTimes(2);
    expect(await readRecord(db,STORE,scope)).toEqual([row]);
    expect((await activeSourceRevision(scope)).commitSha).toBe(base);
  }finally{db.close();}
});

test('repairs recent coverage and functional hierarchy without advancing the Git baseline',async()=>{
  const {repairArchitecture}=require('./savedRepositoryUpdate');
  const {functionalModelIsReady,restoreFunctionalCsvSnapshot}=require('../code-architecture-context/functionalModel');
  const {functionalHierarchyIsReady}=require('../code-architecture-context/functionalHierarchy');
  const {listSourceVersions}=require('./sourceVersions');
  const db=await openCbaIndexedDB(),scope='cba:repository:repair',path=row.fromFile;
  const repo={owner:'example',repo:'example'};
  try{
    await putRawRecord(db,STORE,scope,[row]);
    await putRawRecord(db,STORE,scope+':metadata',{commitSha:base,sourceType:'github'});
    await runAutomaticArchitectureUpdate({scope,repositoryMode:true,repo,
      observation:{baselineSha:base,targetSha:target,total:1,id:1,generation:0},
      openObservations:async()=>({get:async()=>[{path,kind:'modified'}],close(){}}),
      repositoryTools:{request:async()=>JSON.stringify({files:[{path,review:false,reason:'checked'}],edits:[]}),
        read:async ref=>ref===base?'load()':'load(1)'}});
    const options={scope,repo,onProgress:()=>{},
      read:async ref=>ref===base?'function load(){save()}':'function emit(){save()}\nfunction load(){emit()}',
      request:async()=>JSON.stringify({line:2,quote:'emit()',reason:'new dependency',review:false,
        edits:[[0,2,'emit()',{0:'load',2:'Load records',3:'send',4:'Send records',5:'emit',6:path,7:'Emit records',13:'Function Call'}]]})};
    const prior=await activeSourceRevision(scope);
    await expect(repairArchitecture({...options,process:async()=>[]})).rejects.toThrow(/incomplete/);
    expect(await activeSourceRevision(scope)).toEqual(prior);
    expect(await readRecord(db,STORE,scope)).toHaveLength(1);
    const allocation={subsystem:'System',csci:'Records',csc:'Output'};
    const process=async batch=>{
      const augmented=batch.map(r=>({...r,functionalCsvSnapshot:{version:1,kind:'data'}}));
      return restoreFunctionalCsvSnapshot(augmented).map(r=>({...r,functionalAbstraction:{
        ...r.functionalAbstraction,hierarchyVersion:1,
        source:{...r.functionalAbstraction.source,id:r.from,architecture:allocation},
        target:{...r.functionalAbstraction.target,architecture:allocation}
      }}));
    };
    const result=await repairArchitecture({...options,process});
    expect(result.revision).toEqual({sequence:prior.sequence+2,commitSha:target});
    const saved=await readRecord(db,STORE,scope);
    expect(saved).toHaveLength(2);
    expect(saved[1].to).toBe('emit');
    expect(functionalModelIsReady(saved)).toBe(true);
    expect(functionalHierarchyIsReady(saved)).toBe(true);
    expect((await listSourceVersions(scope))[0].kind).toBe('Architecture repair');
    expect(result.counts.unchangedFiles).toBe(0);
    const unused=jest.fn();
    const repeated=await repairArchitecture({...options,process:unused,request:unused});
    expect(unused).not.toHaveBeenCalled();
    expect(repeated.revision).toEqual(result.revision);
  }finally{db.close();}
});

test('caller corrections cannot introduce a duplicate behind the reconciliation check',async()=>{
  const {savedRepositoryUpdate}=require('./savedRepositoryUpdate');
  const scope='cba:repository:collision',path=row.fromFile;
  const evidence={path,commitSha:target,line:3,quote:'save()'};
  const rows=[{...row,sourceEvidence:evidence},{...row,from:'publish',traceId:'second'}];
  const process=jest.fn();
  await expect(savedRepositoryUpdate({scope,repo:{repo:'example'},start:{sequence:0,current:{rows}},
    jobs:new Map([[path,{path,kind:'modified'}]]),changedPaths:new Set([path]),repair:true,
    plan:{baselineSha:base,targetSha:target},onProgress:()=>{},process,request:jest.fn(),
    read:async ref=>ref===base?'function load(){save()}':'function load(){}\nfunction publish(){\n save()\n}'}))
    .rejects.toThrow('duplicate a saved relationship');
  expect(process).not.toHaveBeenCalled();
});
