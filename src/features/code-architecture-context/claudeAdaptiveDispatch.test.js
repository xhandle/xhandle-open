import { createAdaptiveClaudeDispatcher, claudeRetryAfterMs } from './claudeAdaptiveDispatch';
import { withAnalysisRequestDeadline } from './functionalAnalysisResponse';
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const response = (status = 200, values = {}, payload = {}) => ({ response: { status, ok: status >= 200 && status < 300,
  headers: { get: name => values[name] ?? null } }, payload });
const quota = (kind, remaining, resetAt, limit = 100000) => ({
  [`anthropic-ratelimit-${kind}-limit`]: String(limit), [`anthropic-ratelimit-${kind}-remaining`]: String(remaining),
  [`anthropic-ratelimit-${kind}-reset`]: new Date(resetAt).toISOString() });
beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(new Date('2026-01-01T00:00:00Z')); });
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

test('ramps from one to six in flight, has no fixed start delay and preserves results', async () => {
  const run = createAdaptiveClaudeDispatcher(), release = [];
  let active = 0, peak = 0, calls = 0;
  const jobs = Array.from({length:30}, (_,i) => run({}, () => {
    calls++; active++; peak = Math.max(peak, active);
    return new Promise(resolve => release.push(() => { active--; resolve(response(200, {}, {index:i})); }));
  }));
  await flush(); expect(calls).toBe(1);
  for (let round = 0; round < 30 && calls < 30; round++) { release.splice(0).forEach(done => done()); await flush(); }
  release.splice(0).forEach(done => done()); await flush();
  expect((await Promise.all(jobs)).map(value => value.payload.index)).toEqual(Array.from({length:30},(_,i)=>i));
  expect(peak).toBe(6); expect(run.state()).toMatchObject({active:0,queued:0,concurrency:6});
  expect(jest.getTimerCount()).toBe(0);
});

test.each(['requests','input-tokens','output-tokens','tokens'])('waits for %s capacity before starting the network deadline', async kind => {
  const run = createAdaptiveClaudeDispatcher(), start = Date.now();
  await run({}, async () => response(200, quota(kind, 0, start + 5000)));
  let started;
  const job = run({}, () => { started = Date.now(); return withAnalysisRequestDeadline(() => new Promise(()=>{}), undefined, 100); });
  const caught = job.catch(error => error); await flush();
  jest.advanceTimersByTime(4999); await flush(); expect(started).toBeUndefined();
  jest.advanceTimersByTime(1); await flush(); expect(started).toBe(start + 5000);
  jest.advanceTimersByTime(99); await flush(); expect(run.state().active).toBe(1);
  jest.advanceTimersByTime(1); await flush(); expect((await caught).code).toBe('FUNCTIONAL_REQUEST_TIMEOUT');
});

test.each([429,503,529])('shares %s Retry-After across requests and honors delays longer than a minute', async status => {
  const run = createAdaptiveClaudeDispatcher(), start = Date.now(), controller = new AbortController();
  await run({}, async () => response(status, {'retry-after':'120'}));
  let calls = 0;
  const next = run({}, async () => { calls++; return response(); });
  const cancelled = run({signal:controller.signal}, async () => { throw Error('Cancelled job dispatched'); });
  const caught = cancelled.catch(error => error); controller.abort(); await flush();
  expect(await caught).toBeTruthy(); expect(run.state().queued).toBe(1);
  jest.advanceTimersByTime(119999); await flush(); expect(calls).toBe(0);
  jest.advanceTimersByTime(1); await flush(); await next; expect(calls).toBe(1); expect(Date.now()).toBe(start + 120000);
});

test('does not increase remaining capacity from an out-of-order snapshot', async () => {
  const run = createAdaptiveClaudeDispatcher(), reset = Date.now() + 5000;
  await run({}, async () => response(200, quota('requests',10,reset,10)));
  let finishA, finishB;
  const a = run({}, () => new Promise(resolve=>{finishA=resolve;}));
  const b = run({}, () => new Promise(resolve=>{finishB=resolve;}));
  await flush(); finishA(response(200,quota('requests',0,reset,10))); await a; await flush();
  finishB(response(200,quota('requests',8,reset,10))); await b; await flush();
  let calls=0;const next=run({},async()=>{calls++;return response();});await flush();expect(calls).toBe(0);
  jest.advanceTimersByTime(5000);await flush();await next;expect(calls).toBe(1);
});

test('auth failures do not create an indefinite retry loop or shared cooldown', async () => {
  const run=createAdaptiveClaudeDispatcher();let calls=0;
  const jobs=Array.from({length:3},()=>run({},async()=>{calls++;return response(401);}));
  expect((await Promise.all(jobs)).every(value=>value.response.status===401)).toBe(true);
  expect(calls).toBe(3);expect(run.state().pausedUntil).toBe(0);expect(jest.getTimerCount()).toBe(0);
});

test('malformed capacity metadata is ignored and HTTP-date Retry-After is supported', async () => {
  const run=createAdaptiveClaudeDispatcher();
  await run({},async()=>response(200,{'anthropic-ratelimit-tokens-limit':'NaN','anthropic-ratelimit-tokens-remaining':'-5','anthropic-ratelimit-tokens-reset':'invalid'}));
  await run({},async()=>response());expect(run.state().queued).toBe(0);
  expect(claudeRetryAfterMs(new Date(Date.now()+180000).toUTCString())).toBe(180000);
  expect(claudeRetryAfterMs('invalid')).toBe(0);
});

test('reconciles actual output usage so reservations do not permanently consume quota', async () => {
  const run=createAdaptiveClaudeDispatcher(), reset=Date.now()+5000;
  await run({maxTokens:60},async()=>response(200,quota('output-tokens',100,reset,100)));
  let finish;
  const first=run({maxTokens:60},()=>new Promise(resolve=>{finish=resolve;}));await flush();
  let calls=0;const next=run({maxTokens:60},async()=>{calls++;return response();});await flush();expect(calls).toBe(0);
  finish(response(200,quota('output-tokens',95,reset,100),{raw:{usage:{input_tokens:1,output_tokens:5}}}));
  await first;await flush();await next;expect(calls).toBe(1);expect(jest.getTimerCount()).toBe(0);
});

test('reports quota waiting separately from a backend connectivity outage', async () => {
  const run=createAdaptiveClaudeDispatcher(), onStatus=jest.fn();
  await run({},async()=>response(429,{'retry-after':'2'}));
  const next=run({onStatus},async()=>response());await flush();
  expect(onStatus).toHaveBeenCalledWith('Waiting for Claude capacity; retrying in 2s.');
  jest.advanceTimersByTime(2000);await flush();await next;
  expect(onStatus).toHaveBeenCalledWith('Claude capacity available; continuing analysis…');
});

test.each([8,16])('only opted-in STPA work can use %i slots',async slots=>{
  const run=createAdaptiveClaudeDispatcher({scenarioCeiling:16});
  const burst=async options=>{
    let active=0,peak=0;
    const jobs=Array.from({length:192},()=>run(options,async()=>{
      peak=Math.max(peak,++active);
      await Promise.resolve();
      active--;
      return response();
    }));
    await Promise.all(jobs);
    return peak;
  };
  expect(await burst({scenarioConcurrency:slots})).toBe(slots);
  expect(await burst({})).toBe(6);
});
