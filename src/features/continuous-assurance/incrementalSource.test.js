import 'fake-indexeddb/auto';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord,readRecord} from '../code-architecture-storage/chunkedRecord';
import {protectSourceCheckpoint} from './sourceCheckpoints';
import {stageSourceChange,proposalKey,loadProposal} from './incrementalSource';
import {listSourceVersions,mergeReviewedSource,previewSourceVersion,restoreSourceVersion} from './sourceVersions';

global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
global.TextEncoder=require('util').TextEncoder;

test('review, stale merge protection, publication, restart and reversal of a pinned update',async()=>{
  const db=await openCbaIndexedDB(), scope='cba:synthetic:incremental';
  const change={kind:'modified',path:'src/controller.py'};
  const observation={id:7,targetSha:'b'.repeat(40),generation:0};
  const original=[{traceId:'saved',rowRef:10,fromFile:'src/other.py',from:'Keep',to:'Keep',architecture:{csci:'Control'}}];
  const args={scope,repo:{},observation,change,readFile:async()=>({content:'def dispatch():\n    publish()\ndef publish():\n    pass\n',textDigest:'fixture'})};
  try{
    await putRawRecord(db,STORE,scope,original);await protectSourceCheckpoint(scope);
    const proposal=await stageSourceChange(args),key=proposalKey(scope,observation,change);
    expect(proposal.counts).toEqual({added:1,modified:0,retired:0});
    expect(await readRecord(db,STORE,scope)).toEqual(original);
    const replacement=await stageSourceChange(args);
    await expect(mergeReviewedSource(scope,key,proposal.id)).rejects.toThrow('current proposal');
    expect((await loadProposal(replacement.pagesKey+0))[0].from).toContain('dispatch');
    await mergeReviewedSource(scope,key,replacement.id);
    const rows=await readRecord(db,STORE,scope);
    expect(rows[0]).toEqual(original[0]);expect(rows[1].rowRef).toBe(11);
    await expect(mergeReviewedSource(scope,key,replacement.id)).rejects.toThrow('Concurrent edit');
    expect((await listSourceVersions(scope))[0].kind).toBe('Merged');
    const deletion={kind:'deleted',path:change.path};
    const next={...observation,id:8,generation:2,targetSha:'c'.repeat(40)};
    const retired=await stageSourceChange({...args,observation:next,change:deletion});
    expect(retired.counts.retired).toBe(1);
    await mergeReviewedSource(scope,proposalKey(scope,next,deletion),retired.id);
    expect((await readRecord(db,STORE,scope))[1]).toMatchObject({traceId:rows[1].traceId,lineage:{status:'historical'}});
    await restoreSourceVersion(scope,await previewSourceVersion(scope,0));
    expect(await readRecord(db,STORE,scope)).toEqual(original);
  }finally{db.close();}
});

test('provider work stays within the pinned file and missing review evidence prevents publication',async()=>{
 const scope='cba:synthetic:provider',db=await openCbaIndexedDB(),change={kind:'added',path:'src/a.cpp'};
 const observation={id:2,source:'sample',baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40),total:1};
 const analyze=jest.fn(async()=>({rows:[{fromFile:change.path,toFile:change.path,from:'Caller',to:'Handler',action:'Call'}],manifestKey:'staged-manifest'}));
 try{
   await putRawRecord(db,STORE,scope,[]);await protectSourceCheckpoint(scope);
   const args={scope,repo:{id:'sample'},change,observation,provider:true,analyze};
   const proposal=await stageSourceChange(args),key=proposalKey(scope,observation,change);
   expect(analyze.mock.calls[0][0]).toMatchObject({change,observation});
   await putRawRecord(db,STORE,proposal.pagesKey+'0',[]);
   await expect(mergeReviewedSource(scope,key,proposal.id)).rejects.toThrow('evidence changed');
   expect(await readRecord(db,STORE,scope)).toEqual([]);
   const valid=await stageSourceChange(args);
   await mergeReviewedSource(scope,key,valid.id);
   const meta=await readRecord(db,STORE,scope+':metadata');
   expect(meta.assuranceBaselineSha).toBe(observation.targetSha);
   expect(meta.assuranceUpdate).toMatchObject({synchronized:true,reviewedCount:1,manifestKey:'staged-manifest'});
 }finally{db.close();}
});

test('reviewing one file retains the previous repository baseline until every changed path is approved',async()=>{
 const scope='cba:synthetic:partial',db=await openCbaIndexedDB();
 const observation={source:'sample',id:1,generation:0,total:2,baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40)};
 try{
   await putRawRecord(db,STORE,scope,[]);await protectSourceCheckpoint(scope);
   for(const [index,path] of ['notes.txt','overview.txt'].entries()){
     const observed={...observation,generation:index*2},change={kind:'modified',path};
     const proposal=await stageSourceChange({scope,repo:{},observation:observed,change,reviewReason:'Reviewed editorial change'});
     await mergeReviewedSource(scope,proposalKey(scope,observed,change),proposal.id);
     expect((await readRecord(db,STORE,scope+':metadata')).assuranceBaselineSha).toBe(index===0?observation.baselineSha:observation.targetSha);
   }
 } finally{db.close();}
});

test('relationship comparisons identify additions, removals and edits without pairing different trace IDs',async()=>{
 const {compareRelationships}=require('./compareVersionRows');
 const rows=ids=>ids.map(([traceId,action])=>({traceId,from:'in',to:'out',action}));
 const comparison={current:{rows:rows([['a','unchanged'],['b','old'],['c','removed']])},target:{rows:rows([['a','unchanged'],['b','new'],['d','added']])}};
 const result=[];
 for await(const row of compareRelationships(comparison))result.push([row.id,row.kind]);
 expect(result).toEqual([['b','Modified'],['d','Added'],['c','Removed']]);
});
