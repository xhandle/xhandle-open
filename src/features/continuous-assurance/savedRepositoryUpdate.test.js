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
