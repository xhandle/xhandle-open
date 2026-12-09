import 'fake-indexeddb/auto';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord,readRecord} from '../code-architecture-storage/chunkedRecord';
import {protectSourceCheckpoint} from './sourceCheckpoints';
import {stageSourceChange,proposalKey} from './incrementalSource';
import {mergeReviewedSource,activeSourceRevision} from './sourceVersions';
global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
global.TextEncoder=require('util').TextEncoder;
test('cross-file addition reuses saved identity and the next file update succeeds',async()=>{
 const scope='cba:synthetic:endpoint-investigation',db=await openCbaIndexedDB();
 const original=[{fromFile:'src/service.js',from:'handle',fromNodeId:'existing-handler',toFile:'src/service.js',to:'save',toNodeId:'existing-save',action:'calls',traceId:'original',rowRef:1}];
 const observation={id:1,generation:0,total:2,baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40)};
 try{
  await putRawRecord(db,STORE,scope,original); await protectSourceCheckpoint(scope);
  const change={kind:'added',path:'src/client.js'};
  const args={scope,repo:{},observation,change,provider:true,automatic:true,deferBaselineAdvance:true,analyze:async()=>({rows:[{fromFile:'src/client.js',from:'send',toFile:'src/service.js',to:'handle',action:'calls'}]})};
  const proposal=await stageSourceChange(args);
  await mergeReviewedSource(scope,proposalKey(scope,observation,change),proposal.id);
  const rows=await readRecord(db,STORE,scope);
  expect(rows[1].toNodeId).toBe(rows[0].fromNodeId);
  const revision=await activeSourceRevision(scope);
  const next=await stageSourceChange({...args,observation:{...observation,generation:revision.sequence},change:{kind:'modified',path:'src/service.js'},analyze:async()=>({rows:[{fromFile:'src/service.js',from:'handle',toFile:'src/service.js',to:'newTarget',action:'calls'}]})});
  const nextObservation={...observation,generation:revision.sequence};
  await mergeReviewedSource(scope,proposalKey(scope,nextObservation,{path:'src/service.js'}),next.id);
  const updated=await readRecord(db,STORE,scope);
  expect(updated.filter(row=>row.lineage?.status!=='historical' && row.from==='handle')[0].fromNodeId).toBe('existing-handler');

 }finally{db.close();}
});

test.each([false,true])('conflicting saved endpoints: historical=%s',async historical=>{
 const scope='cba:synthetic:endpoint-conflict-'+historical,db=await openCbaIndexedDB();
 const base={fromFile:'src/service.js',from:'handle',toFile:'src/service.js',to:'save',action:'calls'};
 const original=[{...base,fromNodeId:'original',traceId:'one'},{...base,fromNodeId:'other',traceId:'two',lineage:{status:historical?'historical':'current'}}];
 const observation={id:1,generation:0,total:1,baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40)};
 const change={kind:'added',path:'src/client.js'};
 try{
  await putRawRecord(db,STORE,scope,original);await protectSourceCheckpoint(scope);
  const attempt=stageSourceChange({scope,repo:{},observation,change,provider:true,automatic:true,analyze:async()=>({rows:[{fromFile:change.path,from:'send',toFile:'src/service.js',to:'handle',action:'calls'}]})});
  if(historical){
   const proposal=await attempt;
   await mergeReviewedSource(scope,proposalKey(scope,observation,change),proposal.id);
   expect((await readRecord(db,STORE,scope)).at(-1).toNodeId).toBe('original');
  }else{
   await expect(attempt).rejects.toMatchObject({code:'ARCHITECTURE_ENDPOINT_IDENTITY_CONFLICT',sourcePath:change.path,message:expect.stringContaining('Reconcile the endpoint identities')});
   expect(await readRecord(db,STORE,scope)).toEqual(original);
   expect((await activeSourceRevision(scope)).sequence).toBe(0);
  }
 }finally{db.close();}
});

test.each([false,true])('self-reference baseline supports merge, restore and retry: legacy=%s',async legacy=>{
 const {ensureCodeArchitectureTraceIds}=require('../code-architecture-hazard-analysis/codeArchitectureHazardUtils');
 const {previewSourceVersion,restoreSourceVersion}=require('./sourceVersions');
 const db=await openCbaIndexedDB(),scope='cba:synthetic:self-reference-repair-'+legacy;
 const [self]=ensureCodeArchitectureTraceIds([{fromFile:'src/helper.js',toFile:'src/helper.js',from:'helper',to:'helper',action:'Return',classificationPolicyVersion:3}]);
 expect(self.fromNodeId).toBe(self.toNodeId);
 expect(ensureCodeArchitectureTraceIds([self])[0]).toEqual(self);
 if(legacy)Object.assign(self,{fromNodeId:'source-id',toNodeId:'target-id'});
 const original=[self];
 const change={kind:'added',path:'src/caller.js'},observation={id:1,generation:0,total:1,baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40)};
 const args={scope,repo:{},automatic:true,provider:true,change,observation,analyze:async()=>({rows:[{fromFile:change.path,from:'caller',toFile:self.toFile,to:self.to,action:'calls',classificationPolicyVersion:3}]})};
 try{
  await putRawRecord(db,STORE,scope,original);await protectSourceCheckpoint(scope);
  for(let attempt=0;attempt<2;attempt++){
   const revision=await activeSourceRevision(scope);
   const observed={...observation,generation:revision.sequence};
   const proposal=await stageSourceChange({...args,observation:observed});
   expect(proposal.result.metadata.assuranceUpdate.endpointIdentityAliases).toHaveLength(legacy?1:0);
   await mergeReviewedSource(scope,proposalKey(scope,observed,change),proposal.id);
   const saved=await readRecord(db,STORE,scope);
   expect(saved[0]).toEqual(self);
   expect(saved[1].toNodeId).toBe(self.fromNodeId);
   if(!attempt){
    await restoreSourceVersion(scope,await previewSourceVersion(scope,0));
    expect(await readRecord(db,STORE,scope)).toEqual(original);
   }
  }
 }finally{db.close();}
});
