import {createAnalysisLookahead,independentLookahead} from './analysisLookahead';
const args=path=>({scope:'synthetic',observation:{targetSha:'b'.repeat(40)},change:{path,kind:'added'}});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('independent analysis overlaps foreground work and is consumed once',async()=>{
  const gate=deferred(),started=deferred();let active=0,peak=0;
  const analyze=jest.fn(async({change})=>{active++;peak=Math.max(peak,active);if(change.path==='next'){started.resolve();await gate.promise;}active--;return change.path;});
  const pool=createAnalysisLookahead({prepare:async()=>({boundary:'same'}),analyze});
  pool.start(args('next'));await started.promise;
  expect(await pool.consume(args('current'))).toBe('current');
  gate.resolve();expect(await pool.consume(args('next'))).toBe('next');
  expect(peak).toBe(2);expect(analyze).toHaveBeenCalledTimes(2);await pool.close();
});
test('changed boundary context discards speculative result',async()=>{
  let boundary='old';const analyze=jest.fn(async({preparedContext})=>preparedContext.boundary);
  const pool=createAnalysisLookahead({prepare:async()=>({boundary}),analyze});
  pool.start(args('next'));await Promise.resolve();await Promise.resolve();boundary='new';
  expect(await pool.consume(args('next'))).toBe('new');expect(analyze).toHaveBeenCalledTimes(2);await pool.close();
});
test('stop aborts and drains pending work and forbids consumption',async()=>{
  const parent=new AbortController(),started=deferred();let aborted=false;
  const pool=createAnalysisLookahead({signal:parent.signal,prepare:async()=>({}),analyze:({signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>{aborted=true;reject(new DOMException('Stopped','AbortError'));},{once:true});started.resolve();
  })});
  pool.start(args('next'));await started.promise;parent.abort();await pool.close();
  expect(aborted).toBe(true);await expect(pool.consume(args('next'))).rejects.toMatchObject({name:'AbortError'});
});
test('speculative failure is handled and surfaced when consumed',async()=>{
  const pool=createAnalysisLookahead({prepare:async()=>({}),analyze:async()=>{throw Error('provider unavailable');}});
  pool.start(args('next'));await expect(pool.consume(args('next'))).rejects.toThrow('provider unavailable');await pool.close();
});
test('only one lookahead slot is admitted',async()=>{
  const analyze=jest.fn(async()=>({}));const pool=createAnalysisLookahead({prepare:async()=>({}),analyze});
  pool.start(args('one'));pool.start(args('two'));await pool.consume(args('one'));expect(analyze).toHaveBeenCalledTimes(1);await pool.close();
});
test('dependency chains and cycles cannot be prefetched out of order',()=>{
  const dependencies=new Map([['caller',new Set(['middle'])],['middle',new Set(['leaf'])],['cycle1',new Set(['cycle2'])],['cycle2',new Set(['cycle1'])]]);
  expect(independentLookahead('caller',['caller','middle','leaf'],dependencies)).toBeUndefined();
  expect(independentLookahead('caller',['caller','middle','leaf','independent'],dependencies)).toBe('independent');
  expect(independentLookahead('independent',['cycle1','cycle2','independent'],dependencies)).toBeUndefined();
});

test('two slots drain independently, respect falling capacity and reject stale job keys',async()=>{
  let limit=2;
  const started=deferred();
  const analyze=jest.fn(async({change})=>{if(analyze.mock.calls.length===2)started.resolve();return change.kind;});
  const pool=createAnalysisLookahead({limit:()=>limit,prepare:async()=>({}),analyze});
  pool.start(args('one'));pool.start(args('two'));pool.start(args('three'));
  expect(pool.progress.pending).toBe(2);
  await started.promise;
  limit=0;
  expect(await pool.consume(args('two'))).toBe('added');
  pool.start(args('three'));
  const changed=args('one');changed.change.kind='modified';
  expect(await pool.consume(changed)).toBe('modified');
  expect(pool.progress).toEqual({started:2,pending:0,reused:1,discarded:1});
  await pool.close();
});

test('deep chains are iterative and noneligible pending dependencies block a candidate',()=>{
  const deps=new Map(Array.from({length:12000},(_,i)=>[i,new Set([i+1])]));
  const {independentCandidates}=require('./analysisLookahead');
  expect([...independentCandidates('now',[0,12000,'free'],deps,[0,'free'])]).toEqual(['free']);
  expect(independentLookahead(0,[0,12000,'free'],deps)).toBe('free');
});

test.each([0,1])('recheck a reduced limit of %i after preparing evidence and retain foreground fallback',async limit=>{
  let capacity=2;
  const gate=deferred(),analyze=jest.fn(async({change})=>change.path);
  const pool=createAnalysisLookahead({limit:()=>capacity,prepare:async()=>{await gate.promise;return {};},analyze});
  pool.start(args('one'));pool.start(args('two'));
  capacity=limit;gate.resolve();
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(analyze).toHaveBeenCalledTimes(limit);
  expect(pool.progress.pending).toBe(limit);
  expect(await pool.consume(args('one'))).toBe('one');
  expect(await pool.consume(args('two'))).toBe('two');
  expect(analyze).toHaveBeenCalledTimes(2);
  await pool.close();
});

test('modified files skip extraction on no impact and cannot reuse a stale verdict',async()=>{
  const prepare=jest.fn(async()=>({})),analyze=jest.fn(async()=>({}));
  const pool=createAnalysisLookahead({prepare,analyze});
  const item={...args('file.js'),change:{kind:'modified',path:'file.js'},baseRows:{root:'first'}};
  const verdict={decision:'no-impact'};
  pool.start(item,async()=>verdict);
  expect(await pool.assessment(item)).toBe(verdict);
  expect(await pool.assessment({...item,baseRows:{root:'second'}})).toBeUndefined();
  expect(await pool.assessment({...item,change:{...item.change,impacted:true}})).toBeUndefined();
  await pool.promote(item.change.path,false);
  expect(pool.available).toBe(1);
  expect(prepare).not.toHaveBeenCalled();
  expect(analyze).not.toHaveBeenCalled();
  await pool.close();
});

test('promoting a pending file refills only its slot and drains concurrent requests on stop',async()=>{
  const started=deferred(),active=new Set();
  const pool=createAnalysisLookahead({limit:()=>3,prepare:async()=>({}),analyze:({change,signal})=>new Promise(resolve=>{
    active.add(change.path);
    signal.addEventListener('abort',()=>{active.delete(change.path);resolve();},{once:true});
    if(active.size===4)started.resolve();
  })});
  for(const path of ['one','two','three'])pool.start(args(path));
  expect(pool.available).toBe(0);
  await pool.promote('one',true);
  expect(pool.available).toBe(1);
  pool.start(args('four'));pool.start(args('five'));
  await started.promise;
  expect([...active].sort()).toEqual(['four','one','three','two']);
  await pool.close();
  expect(active.size).toBe(0);
});
