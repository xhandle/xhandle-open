import 'fake-indexeddb/auto';
import {captureRepositoryHistory,readChangeHistory,readCommitChanges,beginAnalysisHistory} from './repositoryChangeHistory';
import {compareInventories} from './repositoryAssessment';
import {resolveGitHubRevision} from '../code-architecture-context/codeSourceAcquisition';
jest.mock('../code-architecture-context/codeSourceAcquisition',()=>({...jest.requireActual('../code-architecture-context/codeSourceAcquisition'),resolveGitHubRevision:jest.fn()}));
global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
const revision=n=>n.toString(16).padStart(40,'0');
const repo={owner:'example',repo:'control',branch:'main'};
const file=(path,sha)=>({path,sha,mode:'100644',entryKind:'file'});
const commit=(n,parents=[n-1])=>({sha:revision(n),parents:parents.map(n=>({sha:revision(n)})),commit:{message:'Synthetic commit '+n,committer:{date:'2026-01-01T00:00:00Z'}}});
function fixture(scope,commits,trees,status='ahead'){
 return {scope,repo,baselineSha:revision(1),targetSha:commits.at(-1)?.sha || revision(2),
 json:jest.fn(async url=>{const page=Number(new URL(url).searchParams.get('page'));return {status,total_commits:commits.length,commits:commits.slice((page-1)*100,page*100)};}),
 tree:jest.fn(async(o,r,t,sha)=>{if(!trees[sha])throw Error('Missing tree');return trees[sha];})};
}
test('retains add, repeated modification and deletion even when the net difference is empty',async()=>{
 const trees={[revision(1)]:[],[revision(2)]:[file('transient.py','a')],[revision(3)]:[file('transient.py','b')],[revision(4)]:[]};
 const input=fixture('history-sequence',[commit(2),commit(3),commit(4)],trees);
 expect(compareInventories(trees[revision(1)],trees[revision(4)])).toEqual([]);
 await captureRepositoryHistory(input);
 const {root,entries}=await readChangeHistory(input.scope,repo);
 expect(root.cursor).toBe(revision(4));expect(entries.filter(e=>e.type==='commit')).toHaveLength(3);
 const changes=await Promise.all([2,3,4].map(n=>readCommitChanges(input.scope,repo,revision(n),revision(n-1),0)));
 expect(changes.map(rows=>rows[0].kind)).toEqual(['added','modified','deleted']);
 expect(changes[1][0]).toMatchObject({beforeBlobSha:'a',afterBlobSha:'b'});
 await captureRepositoryHistory(input);expect((await readChangeHistory(input.scope,repo)).root.entries).toBe(root.entries);
});
test('reads every commit page and complete file trees beyond comparison file caps',async()=>{
 const commits=Array.from({length:260},(_,i)=>commit(i+2));
 const input=fixture('history-pages',commits,{});
 input.tree=jest.fn(async(o,r,t,sha)=>sha===revision(1)?[]:Array.from({length:351},(_,i)=>file('file-'+i,'blob')));
 await captureRepositoryHistory(input);expect(input.json).toHaveBeenCalledTimes(3);
 expect((await readChangeHistory(input.scope,repo)).root.entries).toBe(261);
 expect(await readCommitChanges(input.scope,repo,revision(2),revision(1),7)).toHaveLength(1);
 const first=await readChangeHistory(input.scope,repo);expect(first.entries).toHaveLength(25);
 const next=await readChangeHistory(input.scope,repo,first.entries.at(-1).index);expect(next.entries[0].index).toBe(first.entries.at(-1).index-1);
 expect((await readChangeHistory(input.scope,repo,0)).entries).toEqual([]);
});
test('merge history is parent ordered and keeps separate parent deltas',async()=>{
 const trees=Object.fromEntries([1,2,3,4].map(n=>[revision(n),[file('file.py','blob-'+n)]]));
 const input=fixture('history-merge',[commit(4,[2,3]),commit(3,[1]),commit(2,[1])],trees);input.targetSha=revision(4);
 await captureRepositoryHistory(input);
 const entries=(await readChangeHistory(input.scope,repo)).entries.filter(e=>e.type==='commit').reverse();
 expect(entries.at(-1).sha).toBe(revision(4));expect(entries.at(-1).comparisons).toHaveLength(2);
 expect((await readCommitChanges(input.scope,repo,revision(4),revision(3),0))[0].beforeBlobSha).toBe('blob-3');
});
test('failed reads keep the cursor and retries deduplicate committed entries',async()=>{
 const trees=Object.fromEntries([1,2,3].map(n=>[revision(n),[file('file.py','blob-'+n)]]));
 const input=fixture('history-retry',[commit(2),commit(3)],trees),read=input.tree;
 input.tree=jest.fn(async(...args)=>{if(args[3]===revision(3))throw Error('Temporary failure');return read(...args);});
 await expect(captureRepositoryHistory(input)).rejects.toThrow('Temporary failure');
 expect((await readChangeHistory(input.scope,repo)).root).toMatchObject({cursor:revision(1),lastError:'Temporary failure'});
 input.tree=read;await captureRepositoryHistory(input);
 expect((await readChangeHistory(input.scope,repo)).entries.filter(e=>e.type==='commit')).toHaveLength(2);
});
test('unavailable history records an explicit gap and preserves known events',async()=>{
 const input=fixture('history-gap',[],{});input.json=async()=>{throw Object.assign(Error('Not found'),{status:404});};
 await expect(captureRepositoryHistory(input)).rejects.toThrow('Not found');
 const {root,entries}=await readChangeHistory(input.scope,repo);expect(root.cursor).toBe(revision(1));expect(root.gaps).toBe(1);expect(entries[0].type).toBe('history-gap');
});
test('rewinding a branch is retained without deleting its previous journal',async()=>{
 const trees={[revision(1)]:[],[revision(2)]:[file('file.py','blob')]};
 const input=fixture('history-rewrite',[commit(2)],trees);await captureRepositoryHistory(input);
 input.targetSha=revision(1);input.json=async()=>({status:'behind',total_commits:0,commits:[]});await captureRepositoryHistory(input);
 const {entries}=await readChangeHistory(input.scope,repo);expect(entries[0].type).toBe('branch-rewrite');expect(entries.some(e=>e.type==='commit')).toBe(true);
});
test('analysis sessions retain their original start on resume and capture on completion',async()=>{
 resolveGitHubRevision.mockResolvedValue(revision(1));
 const session=await beginAnalysisHistory({scope:'history-lifecycle',repo,baselineSha:revision(1),startedAt:1000});
 await session.finish('cancelled');
 const resumed=await beginAnalysisHistory({scope:'history-lifecycle',repo,baselineSha:revision(1),sessionId:session.id,startedAt:2000});
 expect(resumed.startedAt).toBe(1000);await resumed.finish('completed');
 const {entries}=await readChangeHistory('history-lifecycle',repo);
 expect(entries.filter(e=>e.type.startsWith('analysis-')).map(e=>e.type)).toEqual(['analysis-completed','analysis-resumed','analysis-cancelled','analysis-started']);
});

test('long captures coalesce polling and completion queues one final handoff capture',async()=>{
 let release,tick;
 const timer=jest.spyOn(global,'setInterval').mockImplementation(callback=>{tick=callback;return 123;});
 const clear=jest.spyOn(global,'clearInterval').mockImplementation(()=>{});
 const captureHistory=jest.fn().mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;})).mockResolvedValue(null);
 try{
  const session=await beginAnalysisHistory({scope:'history-coalescing',repo,baselineSha:revision(1),captureHistory});
  expect(timer).toHaveBeenCalledWith(expect.any(Function),900000);
  for(let i=0;i<5;i++)tick();expect(captureHistory).toHaveBeenCalledTimes(1);
  expect(captureHistory).toHaveBeenCalledWith(expect.objectContaining({background:true}));
  await session.finish('completed');expect(clear).toHaveBeenCalledWith(123);
  release();await new Promise(resolve=>setTimeout(resolve,10));
  expect(captureHistory).toHaveBeenCalledTimes(2);
 }finally{timer.mockRestore();clear.mockRestore();}
});

test('completion is durably recorded while a slow history capture runs, and the final handoff captures newer commits',async()=>{
 let tick,release,requested,head=revision(2);
 const gated=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{requested=resolve;});
 const timer=jest.spyOn(global,'setInterval').mockImplementation(callback=>{tick=callback;return 456;});
 const clear=jest.spyOn(global,'clearInterval').mockImplementation(()=>{});
 const input={scope:'history-slow-handoff',repo,baselineSha:revision(1),
  json:async url=>({status:'ahead',total_commits:1,commits:[commit(url.includes('...'+revision(2))?2:3)]}),
  tree:async(o,r,t,sha)=>{if(sha===revision(2)){requested();await gated;}return sha===revision(1)?[]:[file('notes.txt',sha)];}};
 const captureHistory=()=>captureRepositoryHistory({...input,targetSha:head});
 let finished;
 try{
  const session=await beginAnalysisHistory({...input,captureHistory});tick();await started;head=revision(3);
  finished=session.finish('completed');
  await Promise.race([finished,new Promise((_,reject)=>setTimeout(()=>reject(Error('Completion waited for network capture')),300))]);
  const during=await readChangeHistory(input.scope,repo);expect(during.root.activeAnalysis).toBeNull();expect(during.entries.some(e=>e.type==='analysis-completed')).toBe(true);
  release();
  for(let n=0;n<100;n++){const result=await readChangeHistory(input.scope,repo);if(result.root.cursor===revision(3)&&!result.root.capturePending)break;await new Promise(resolve=>setTimeout(resolve,10));}
  const after=await readChangeHistory(input.scope,repo);expect(after.root.cursor).toBe(revision(3));expect(after.root.activeAnalysis).toBeNull();expect(after.entries.filter(e=>e.type==='commit')).toHaveLength(2);
 }finally{release();await finished;timer.mockRestore();clear.mockRestore();}
});
