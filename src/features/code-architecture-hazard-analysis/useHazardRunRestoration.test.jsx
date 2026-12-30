import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import useHazardRunRestoration, { hazardReadModeForWorkspace } from './useHazardRunRestoration';
import HazardRestorationNotice from './HazardRestorationNotice';
import { createHazardRunRegistry } from './hazardRunRegistry';
import { incompleteHazardSource } from './hazardSourceIntegrity';
import { ARTIFACT_KINDS } from '../code-architecture-assurance/artifactDefinitions';
global.IS_REACT_ACT_ENVIRONMENT = true;
let root, host, api, config, visible, frames;
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => {resolve=a;reject=b;}); return {promise,resolve,reject}; };
function Harness() {
  api = useHazardRunRestoration(config);
  frames.push({ state: api.status, run: api.scopeReady ? visible : null });
  return <HazardRestorationNotice restoration={api} latestRun={visible} />;
}
const render = () => act(async () => root.render(<Harness/>));
const settle = callback => act(async () => { callback(); await Promise.resolve(); });
const changed = () => window.dispatchEvent(new CustomEvent('xhandle:code-architecture-hazard-analysis:changed', {detail:{projectId:config.projectId,repoId:config.repoId}}));
beforeEach(() => {
  host=document.createElement('div');root=createRoot(host);visible=null;frames=[];
  config={projectId:'p',connectionId:'c',repoId:'r',registry:{current:createHazardRunRegistry()},pendingContextSave:{current:null},contextVersion:{current:0},
    read:jest.fn().mockResolvedValue(null),save:jest.fn().mockResolvedValue(),align:run=>run,
    publish:jest.fn(run=>{visible=run;}),getCurrentRun:()=>visible};
});
afterEach(()=>act(()=>root.unmount()));
test('delayed completed run is loading, never empty, until restored',async()=>{
  const d=deferred();config.read.mockReturnValue(d.promise);await render();expect(api.status).toBe('loading');
  const run={id:'large',generatedSheets:{Summary:Array.from({length:26279},()=>['cell'])}};
  await settle(()=>d.resolve(run));expect(api.status).toBe('loaded');expect(visible).toBe(run);expect(frames.some(f=>f.state==='empty')).toBe(false);
});
test('only a successful absent result is empty; retry reads storage only',async()=>{
  config.read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null);await render();expect(api.status).toBe('failed');
  await settle(()=>api.retry());expect(api.status).toBe('empty');expect(config.read).toHaveBeenCalledTimes(2);expect(config.save).not.toHaveBeenCalled();
});
test('failed refresh retains previously loaded results; later retry restores',async()=>{
  const first={id:'first'},second={id:'second'};
  config.read.mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce(second);
  await render();await settle(changed);expect(api.status).toBe('failed');expect(visible).toBe(first);
  await settle(()=>api.retry());expect(visible).toBe(second);expect(api.status).toBe('loaded');
});
test('out-of-order response cannot overwrite newer retry',async()=>{
  const old=deferred(),recent=deferred();config.read.mockReturnValueOnce(old.promise).mockReturnValueOnce(recent.promise);
  await render();await settle(()=>api.retry());await settle(()=>recent.resolve({id:'new'}));await settle(()=>old.resolve({id:'old'}));expect(visible.id).toBe('new');
});
test('switching scopes masks the previous result immediately and ignores departed reads',async()=>{
  config.read.mockResolvedValueOnce({id:'A'});await render();
  const old=deferred();config.read.mockReturnValueOnce(old.promise);await settle(changed);
  const next=deferred();config={...config,projectId:'b',repoId:'b',read:jest.fn(()=>next.promise)};frames=[];await render();
  expect(frames.every(f=>!f.run)).toBe(true);await settle(()=>old.resolve({id:'stale A'}));expect(visible).toBeNull();
  await settle(()=>next.resolve({id:'B'}));expect(visible.id).toBe('B');
});
test('context save failure does not hide the loaded result',async()=>{
  const run={id:'saved'};config.read.mockResolvedValue(run);config.align=r=>({...r,aligned:true});config.save.mockRejectedValue(new Error('quota'));
  await render();expect(visible).toBe(run);expect(api.status).toBe('loaded');expect(api.contextError).toBe('quota');
});
test('slow alignment save publishes original first and cannot overwrite intervening edits',async()=>{
  const run={id:'saved'},d=deferred();config.read.mockResolvedValue(run);config.align=r=>({...r,aligned:true});config.save.mockReturnValue(d.promise);
  await render();expect(visible).toBe(run);visible={...run,edited:true};await settle(()=>d.resolve());expect(visible.edited).toBe(true);
});
test('context version invalidation schedules a fresh read',async()=>{
  const d=deferred();config.read.mockReturnValueOnce(d.promise).mockResolvedValueOnce({id:'fresh'});await render();
  config.contextVersion.current++;await settle(()=>d.resolve({id:'stale'}));expect(visible.id).toBe('fresh');expect(config.read).toHaveBeenCalledTimes(2);
});
test('active generation publication wins over delayed restoration',async()=>{
  const d=deferred();config.read.mockReturnValue(d.promise);await render();const live=config.registry.current.start('p:c');live.run={id:'live'};
  await settle(()=>d.resolve({id:'old'}));expect(visible.id).toBe('live');expect(api.status).toBe('loaded');
});
test('unrelated storage changes do not reload and unmount removes listener',async()=>{
  await render();await settle(()=>window.dispatchEvent(new CustomEvent('xhandle:code-architecture-hazard-analysis:changed',{detail:{projectId:'other'}})));
  expect(config.read).toHaveBeenCalledTimes(1);
});
test('an intervening edit or explicit clear wins over a background read',async()=>{
  const run={id:'saved'};config.read.mockResolvedValueOnce(run);await render();
  const d=deferred();config.read.mockReturnValueOnce(d.promise);await settle(changed);
  visible={...run,edited:true};await settle(()=>d.resolve(run));expect(visible.edited).toBe(true);
  const e=deferred();config.read.mockReturnValueOnce(e.promise);await settle(changed);
  visible=null;await settle(()=>e.resolve(run));expect(visible).toBeNull();expect(api.status).toBe('empty');
});
test('successful context save publishes aligned results and stale failure cannot affect a new scope',async()=>{
  const d=deferred(),run={id:'saved'};config.read.mockResolvedValue(run);config.align=r=>({...r,aligned:true});config.save.mockReturnValue(d.promise);
  await render();await settle(()=>d.resolve());expect(visible.aligned).toBe(true);
  const e=deferred();config.save.mockReturnValue(e.promise);await settle(changed);
  config={...config,projectId:'new',repoId:'new',align:r=>r,read:jest.fn().mockResolvedValue({id:'new'})};await render();
  await settle(()=>e.reject(new Error('old save')));expect(visible.id).toBe('new');expect(api.contextError).toBe('');
});
test('a failed pending context save still permits restoring previous durable results',async()=>{
  const d=deferred();config.pendingContextSave.current={scope:'p:c',promise:d.promise};config.read.mockResolvedValue({id:'durable'});
  await render();expect(api.status).toBe('loading');expect(config.read).not.toHaveBeenCalled();
  await settle(()=>d.reject(new Error('context failed')));expect(visible.id).toBe('durable');expect(api.status).toBe('loaded');
});
test('unmount prevents late publication and removes the reload listener',async()=>{
  const d=deferred();config.read.mockReturnValue(d.promise);await render();
  const calls=config.publish.mock.calls.length;await act(async()=>root.unmount());root=createRoot(document.createElement('div'));
  await settle(()=>{changed();d.resolve({id:'late'});});
  expect(config.read).toHaveBeenCalledTimes(1);expect(config.publish).toHaveBeenCalledTimes(calls);
});
test('disabled view performs no restoration; enabling it restores saved results',async()=>{
 config.enabled=false;config.read.mockResolvedValue({id:'saved'});await render();
 expect(config.read).not.toHaveBeenCalled();
 config={...config,enabled:true};await render();expect(visible.id).toBe('saved');
});
test('leaving a view aborts storage work without clearing a retained saved result',async()=>{
 config.read.mockResolvedValueOnce({id:'saved'});await render();
 const d=deferred();config.read.mockReturnValueOnce(d.promise);await settle(changed);
 const opts=config.read.mock.calls[1][1];config={...config,enabled:false};await render();
 expect(opts.signal.aborted).toBe(true);expect(visible.id).toBe('saved');
 await settle(()=>d.resolve({id:'stale'}));expect(visible.id).toBe('saved');
});
test.each([ARTIFACT_KINDS.SOFTWARE, ARTIFACT_KINDS.SYSTEM, 'traceability-matrix'])('opening %s releases the full result and cancels in-flight restoration', async tab => {
  config.readMode = hazardReadModeForWorkspace('safety', 'remediation');
  expect(config.readMode).toBe('complete');
  config.read.mockResolvedValueOnce({id:'saved'});
  await render();
  expect(visible.id).toBe('saved');

  const refresh = deferred();
  config.read.mockReturnValueOnce(refresh.promise);
  await settle(changed);
  const {signal} = config.read.mock.calls[1][1];
  const readMode = hazardReadModeForWorkspace(tab, 'hazard-analysis');
  config = {...config, enabled:readMode !== 'idle', readMode};
  await render();
  await settle(() => refresh.resolve({id:'late'}));

  expect(signal.aborted).toBe(true);
  expect(visible).toBeNull();
  expect(api.status).toBe('idle');
  expect(config.read).toHaveBeenCalledTimes(2);
});
test('restoration exposes chunk progress and ignores late updates after cancellation',async()=>{
 const d=deferred();config.read.mockReturnValue(d.promise);await render();
 const options=config.read.mock.calls[0][1];await settle(()=>options.onProgress({completed:2,total:4}));expect(api.progress).toBe(50);
 config={...config,enabled:false};await render();await settle(()=>options.onProgress({completed:4,total:4}));expect(api.progress).toBeNull();
 expect(api.status).toBe('idle');
 await settle(()=>d.resolve(null));
});

test('reentry offers the current object for revision-checked reuse', async () => {
  const first = {id: 'saved', generatedSheets: {Summary: [['Function'], ['Existing result']]}};
  config.read.mockResolvedValueOnce(first);
  await render();
  config = {...config, enabled: false}; await render();
  config.read.mockImplementationOnce((filters, options) => Promise.resolve(options.reuseRun));
  config = {...config, enabled: true}; await render();
  expect(config.read.mock.calls[1][1].reuseRun).toBe(first);
  expect(visible).toBe(first);
});
test('focus revalidates changes from another window and disabled tabs wait for reentry', async()=>{
 config.read.mockResolvedValueOnce({id:'old'}).mockResolvedValueOnce({id:'external'});
 await render();await settle(()=>window.dispatchEvent(new Event('focus')));
 expect(visible.id).toBe('external');
 config={...config,enabled:false};await render();
 await settle(()=>window.dispatchEvent(new Event('focus')));
 expect(config.read).toHaveBeenCalledTimes(2);
});
test('focus and visibility leave live generation in charge before its first result exists',async()=>{
 await render();
 const live=config.registry.current.start('p:c');
 live.progress={step:3,total:10,message:'Preparing evidence'};
 config.read.mockRejectedValue(Error('Saved-data read unavailable'));
 await settle(()=>{
  window.dispatchEvent(new Event('blur'));
  window.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
 });
 expect(config.read).toHaveBeenCalledTimes(1);
 expect(live.controller.signal.aborted).toBe(false);
 expect(live.running).toBe(true);
 expect(live.progress.message).toBe('Preparing evidence');
 expect(api.status).toBe('loaded');expect(api.error).toBe('');
 live.run={id:'live-result'};
 await settle(()=>window.dispatchEvent(new Event('focus')));
 expect(visible).toBe(live.run);
 expect(live.controller.signal.aborted).toBe(false);
});
test('focus and visibility preserve in-flight progress and coalesce a follow-up revision check',async()=>{
 const initial=deferred(),check=deferred(),saved={id:'saved'};
 config.read.mockReturnValueOnce(initial.promise).mockReturnValueOnce(check.promise);
 await render();const options=config.read.mock.calls[0][1];
 await settle(()=>options.onProgress({completed:65,total:100}));
 await settle(()=>{
  window.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('focus'));
 });
 expect(config.read).toHaveBeenCalledTimes(1);expect(options.signal.aborted).toBe(false);expect(api.progress).toBe(65);
 await settle(()=>initial.resolve(saved));
 expect(config.read).toHaveBeenCalledTimes(2);expect(api.status).toBe('loaded');expect(visible).toBe(saved);
 const refresh=config.read.mock.calls[1][1];expect(refresh.reuseRun).toBe(saved);
 await settle(()=>refresh.onProgress({completed:1,total:10}));expect(api.status).toBe('loaded');
 await settle(()=>check.resolve(saved));expect(visible).toBe(saved);
});
test('explicit saved-data changes still supersede reads and unmount discards queued focus checks',async()=>{
 const initial=deferred(),next=deferred();config.read.mockReturnValueOnce(initial.promise).mockReturnValueOnce(next.promise);
 await render();const original=config.read.mock.calls[0][1];
 await settle(()=>window.dispatchEvent(new Event('focus')));
 await settle(changed);expect(original.signal.aborted).toBe(true);
 await settle(()=>initial.resolve({id:'obsolete'}));expect(config.read).toHaveBeenCalledTimes(2);
 await settle(()=>window.dispatchEvent(new Event('focus')));
 config={...config,enabled:false};await render();
 await settle(()=>next.resolve({id:'late'}));expect(config.read).toHaveBeenCalledTimes(2);expect(visible).toBeNull();
});
test('legacy upgrade is explicit, focus does not interrupt it, and completion restores results',async()=>{
 const err=Object.assign(new Error('upgrade required'),{code:'HAZARD_TABLE_UPGRADE_REQUIRED',runId:'old'});
 config.read.mockRejectedValueOnce(err).mockResolvedValue({id:'old'});
 const d=deferred();config.upgrade=jest.fn(()=>d.promise);
 await render();expect(api.status).toBe('upgrade-required');expect(config.upgrade).not.toHaveBeenCalled();
 await settle(()=>{void api.upgrade();});expect(api.status).toBe('upgrading');
 await settle(()=>window.dispatchEvent(new Event('focus')));expect(config.read).toHaveBeenCalledTimes(1);
 await settle(()=>d.resolve());expect(api.status).toBe('loaded');expect(visible.id).toBe('old');
});
test('incomplete saved source shows recovery guidance instead of an upgrade loop',async()=>{
 config.read.mockRejectedValue(incompleteHazardSource('old',{found:0,expected:78131}));
 await render();expect(api.status).toBe('failed');expect(host.textContent).toContain('78,131');
 expect(host.textContent).toContain('Restore a backup containing hazard results');
 expect(host.textContent).not.toContain('Upgrade saved table storage');
 expect(host.querySelector('details')).toBeNull();
});
test('missing source discovered by the upgrade worker becomes a load failure with recovery guidance',async()=>{
 config.read.mockRejectedValue(Object.assign(new Error('upgrade required'),{code:'HAZARD_TABLE_UPGRADE_REQUIRED',runId:'old'}));
 config.upgrade=jest.fn().mockRejectedValue(incompleteHazardSource('old'));
 await render();await settle(()=>{void api.upgrade();});
 expect(api.status).toBe('failed');expect(host.textContent).toContain('cannot restore missing data');
 expect(host.textContent).not.toContain('Older saved results need');
});
test.each([new Error(''),Object.assign(new Error('Storage transaction aborted'),{name:'AbortError'})])('upgrade failures show a nonempty reason even when details would previously be blank',async error=>{
 config.read.mockRejectedValue(Object.assign(new Error('upgrade required'),{code:'HAZARD_TABLE_UPGRADE_REQUIRED',runId:'old'}));
 config.upgrade=jest.fn().mockRejectedValue(error);
 await render();await settle(()=>{void api.upgrade();});
 expect(api.status).toBe('upgrade-required');expect(api.error).toBeTruthy();
 expect(host.textContent).toContain('Saved table storage could not be upgraded');
 expect(host.querySelector('[role="alert"]').textContent).toBe(api.error);
});
test('leaving scope aborts upgrade and cannot publish its late result',async()=>{
 config.read.mockRejectedValue(Object.assign(new Error('upgrade required'),{code:'HAZARD_TABLE_UPGRADE_REQUIRED',runId:'old'}));
 const d=deferred();let signal;config.upgrade=jest.fn((id,options)=>{signal=options.signal;return d.promise;});
 await render();await settle(()=>{void api.upgrade();});
 config={...config,projectId:'b',repoId:'b',read:jest.fn().mockResolvedValue({id:'new'})};await render();
 expect(signal.aborted).toBe(true);await settle(()=>d.resolve());expect(visible.id).toBe('new');
});

test('architecture-only navigation is idle without a phantom loading or retry notice',async()=>{
 config.enabled=false;await render();
 expect(api.status).toBe('idle');
 expect(api.scopeReady).toBe(false);
 expect(host.textContent).not.toContain('Loading saved results');
 expect(host.textContent).not.toContain('Retry loading');
 expect(config.read).not.toHaveBeenCalled();
 const pending=deferred();config={...config,enabled:true,read:jest.fn(()=>pending.promise)};
 await render();expect(host.textContent).toContain('Loading saved results');
 await settle(()=>pending.resolve({id:'saved'}));
 expect(api.status).toBe('loaded');expect(host.textContent).toBe('');
});

test('leaving the hazard view hides a pending notice and ignores a late failed read',async()=>{
 const pending=deferred();config.read.mockReturnValue(pending.promise);
 await render();expect(host.textContent).toContain('Loading saved results');
 config={...config,enabled:false};await render();
 expect(api.status).toBe('idle');expect(host.textContent).toBe('');
 await settle(()=>pending.reject(new Error('late read failure')));
 expect(api.status).toBe('idle');expect(host.textContent).toBe('');
});
