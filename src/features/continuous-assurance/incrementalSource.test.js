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

test('endpoint cache preserves order, previous paths and evidence outside the prompt sample',async()=>{
  const {stageRecord}=require('../code-architecture-storage/chunkedRecord');
  const {scopedProviderContext}=require('./incrementalSource');
  const {contextIdentity}=require('./analysisLookahead');
  const scope='synthetic-context',db=await openCbaIndexedDB();
  const rows=Array.from({length:145},(_,i)=>({fromFile:i<50?'src/a.js':'src/b.js',toFile:i===80?'src/old.js':'src/c.js',from:'f'+i,to:'g',action:'send'}));
  for(const i of [1,49,80,142])rows[i].fromDetails='e'.repeat(4096);
  const endpoints=new Map();
  try{
    const baseRows=await stageRecord(db,STORE,scope,rows);
    const args={scope,baseRows,endpoints,repo:{},change:{path:'src/a.js'}};
    const first=await scopedProviderContext(args);
    expect(first.ownedRows).toEqual(rows.slice(0,50));
    expect(endpoints.size).toBeGreaterThan(0);
    const again=await scopedProviderContext(args);
    expect(again).toEqual(first);
    again.ownedRows[49].action='changed';
    expect(await contextIdentity(again)).not.toBe(await contextIdentity(first));
    const renamed=await scopedProviderContext({...args,change:{path:'src/new.js',previousPath:'src/old.js'}});
    expect(renamed.analysisContext.text).toContain('f80');
    expect(renamed.analysisContext.text).not.toContain('f81');
  }finally{db.close();}
});

test('cold and warm projections fetch each matching root once per batch',async()=>{
  const {stageRecord}=require('../code-architecture-storage/chunkedRecord');
  const {scopedProviderContext}=require('./incrementalSource');
  const scope='synthetic-dense',db=await openCbaIndexedDB(),endpoints=new Map();
  const rows=Array.from({length:64},(_,i)=>({fromFile:'src/b.js',toFile:'src/c.js',from:'f'+i,to:'g',action:'send',fromDetails:'x'.repeat(4000)}));
  const spy=jest.spyOn(IDBObjectStore.prototype,'get');
  try{
    const baseRows=await stageRecord(db,STORE,scope,rows);
    const args={scope,baseRows,endpoints,repo:{},change:{path:'src/c.js'}};
    for(let pass=0;pass<2;pass++){
      spy.mockClear();
      const context=await scopedProviderContext(args);
      expect(context.analysisContext.text).toContain('f0');
      expect(endpoints.size).toBe(64);
      expect(spy.mock.calls.filter(([key])=>endpoints.has(key))).toHaveLength(64);
    }
  }finally{spy.mockRestore();db.close();}
});
