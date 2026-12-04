import 'fake-indexeddb/auto';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord} from '../code-architecture-storage/chunkedRecord';
import {captureRepositoryHistory} from './repositoryChangeHistory';
import {manualReviewQueue,assertManualReviewOrder} from './manualReviewQueue';
import {stageSourceChange,proposalKey} from './incrementalSource';
import {mergeReviewedSource,activeSourceRevision,confirmEmptyCommit} from './sourceVersions';
import {protectSourceCheckpoint} from './sourceCheckpoints';
global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
global.TextEncoder=require('util').TextEncoder;
const repo={owner:'example',repo:'control',branch:'main'},sha=n=>String(n).repeat(40);
async function seed(scope,trees,parents={b:['a'],c:['b'],d:['c']}){
 const db=await openCbaIndexedDB();await putRawRecord(db,STORE,scope,[]);await putRawRecord(db,STORE,scope+':metadata',{commitSha:sha('a')});db.close();await protectSourceCheckpoint(scope);
 const commits=Object.keys(parents).map(letter=>({sha:sha(letter),parents:parents[letter].map(p=>({sha:sha(p)})),commit:{message:letter}}));
 await captureRepositoryHistory({scope,repo,baselineSha:sha('a'),targetSha:commits.at(-1).sha,json:async()=>({status:'ahead',total_commits:commits.length,commits}),tree:async(o,r,t,ref)=>trees[ref[0]]});
}
const file=(path,blob)=>({path,sha:blob});
async function mergeFile(scope,target,path,kind='modified'){
 const queue=await manualReviewQueue(scope,repo),observation={source:'ordered',generation:queue.generation,baselineSha:queue.baselineSha,targetSha:sha(target),total:queue.next.comparisons[0].total};
 const change={path,kind};
 const proposal=await stageSourceChange({scope,repo,observation,change,reviewReason:'Reviewed synthetic documentation update'});
 await mergeReviewedSource(scope,proposalKey(scope,observation,change),proposal.id);
}
test('manual commits are replayed oldest first, including a transient addition and deletion',async()=>{
 const scope='cba:ordered:sequence';await seed(scope,{a:[],b:[file('temporary.txt','1')],c:[file('temporary.txt','2')],d:[]});
 let queue=await manualReviewQueue(scope,repo);expect(queue.commits.map(c=>c.sha)).toEqual(['b','c','d'].map(sha));
 await expect(assertManualReviewOrder(scope,repo,{baselineSha:sha('a'),targetSha:sha('d')})).rejects.toThrow('oldest');
 await expect(mergeFile(scope,'c','temporary.txt')).rejects.toThrow('oldest');
 for(const [letter,kind] of [['b','added'],['c','modified'],['d','deleted']]){
  await mergeFile(scope,letter,'temporary.txt',kind);
  expect((await activeSourceRevision(scope)).commitSha).toBe(sha(letter));
 }
 expect((await manualReviewQueue(scope,repo)).total).toBe(0);
});
test('all files in a commit must finish before the next commit is unlocked',async()=>{
 const scope='cba:ordered:files',a=[],b=[file('one.txt','1'),file('two.txt','2')],c=[...b,file('three.txt','3')];
 await seed(scope,{a,b,c},{b:['a'],c:['b']});
 await mergeFile(scope,'b','one.txt','added');expect((await manualReviewQueue(scope,repo)).next.sha).toBe(sha('b'));
 await expect(mergeFile(scope,'c','three.txt','added')).rejects.toThrow('oldest');
 await mergeFile(scope,'b','two.txt','added');expect((await manualReviewQueue(scope,repo)).next.sha).toBe(sha('c'));
});
test('forged file counts and files outside the commit cannot advance the queue',async()=>{
 const scope='cba:ordered:guard';await seed(scope,{a:[],b:[file('one.txt','1'),file('two.txt','2')]},{b:['a']});
 await expect(assertManualReviewOrder(scope,repo,{baselineSha:sha('a'),targetSha:sha('b'),total:1})).rejects.toThrow('file count');
 await expect(mergeFile(scope,'b','other.txt','added')).rejects.toThrow('does not belong');
});
test('empty commits require explicit confirmation and merge commits apply once against their first parent',async()=>{
 const scope='cba:ordered:merge';await seed(scope,{a:[],b:[],c:[file('notes.txt','1')],d:[file('notes.txt','1')]},{b:['a'],c:['a'],d:['b','c']});
 const queue=await manualReviewQueue(scope,repo);expect(queue.commits.map(c=>c.sha)).toEqual(['b','d'].map(sha));
 await confirmEmptyCommit(scope,repo,{baselineSha:sha('a'),targetSha:sha('b')});
 expect((await manualReviewQueue(scope,repo)).next.sha).toBe(sha('d'));
 await mergeFile(scope,'d','notes.txt','added');expect((await manualReviewQueue(scope,repo)).total).toBe(0);
});
test('publication revalidates ordering for an already staged proposal',async()=>{
 const scope='cba:ordered:stale';await seed(scope,{a:[],b:[file('one.txt','1')],c:[file('one.txt','2')]},{b:['a'],c:['b']});
 const observation={source:'ordered',generation:0,baselineSha:sha('a'),targetSha:sha('b'),total:1},change={kind:'added',path:'one.txt'};
 const proposal=await stageSourceChange({scope,repo,observation,change,reviewReason:'Synthetic review'});
 await mergeReviewedSource(scope,proposalKey(scope,observation,change),proposal.id);
 await expect(mergeReviewedSource(scope,proposalKey(scope,observation,change),proposal.id)).rejects.toThrow('oldest');
});

test('a baseline outside the branch sequence blocks merging while retaining captured history for inspection',async()=>{
 const scope='cba:ordered:rewritten';await seed(scope,{a:[],b:[]},{b:['a']});
 const db=await openCbaIndexedDB();await putRawRecord(db,STORE,scope+':metadata',{commitSha:sha('e')});db.close();
 const queue=await manualReviewQueue(scope,repo);expect(queue.error).toContain('outside');expect(queue.root.cursor).toBe(sha('b'));
 await expect(assertManualReviewOrder(scope,repo,{baselineSha:sha('e'),targetSha:sha('b')})).rejects.toThrow('outside');
});

test('manual replay cannot accept an older commit over partially applied automatic changes from a later commit',async()=>{
 const scope='cba:ordered:partial-later';await seed(scope,{a:[],b:[file('one.txt','1')],c:[file('one.txt','2')]},{b:['a'],c:['b']});
 const db=await openCbaIndexedDB();await putRawRecord(db,STORE,scope+':metadata',{commitSha:sha('a'),assuranceBaselineSha:sha('a'),assuranceUpdate:{baselineSha:sha('a'),targetSha:sha('c'),synchronized:false,automaticTotals:{},impactTargets:[],pendingImpactCount:0}});db.close();
 const queue=await manualReviewQueue(scope,repo);expect(queue.error).toContain('partially applied');
 await expect(assertManualReviewOrder(scope,repo,{baselineSha:sha('a'),targetSha:sha('b')})).rejects.toThrow('partially applied');
});

test('manual ordered merges accept a legacy baseline recovered from run provenance',async()=>{
 const scope='cba:ordered:legacy';await seed(scope,{a:[],b:[file('note.txt','1')]},{b:['a']});
 const db=await openCbaIndexedDB();await putRawRecord(db,STORE,scope+':metadata',{});await putRawRecord(db,STORE,scope+':run',{source:{sourceType:'github',snapshotId:sha('a')}});db.close();
 await mergeFile(scope,'b','note.txt','added');expect((await activeSourceRevision(scope)).commitSha).toBe(sha('b'));
});

test('run provenance takes precedence over the original journal anchor for legacy queue baselines',async()=>{
 const scope='cba:ordered:legacy-current';await seed(scope,{a:[],b:[],c:[file('note.txt','1')]},{b:['a'],c:['b']});
 const db=await openCbaIndexedDB();await putRawRecord(db,STORE,scope+':metadata',{});await putRawRecord(db,STORE,scope+':run',{source:{sourceType:'github',snapshotId:sha('b')}});db.close();
 const queue=await manualReviewQueue(scope,repo);expect(queue.baselineSha).toBe(sha('b'));expect(queue.next.sha).toBe(sha('c'));
});
