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
