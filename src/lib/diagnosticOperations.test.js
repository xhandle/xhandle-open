import {diagnosticCheckpoint,diagnosticError,withDiagnosticOperation,withDiagnosticSync,installDiagnosticErrorCapture} from './diagnosticOperations';
afterEach(()=>{delete window.xhandleDesktop;jest.restoreAllMocks();});
test('optional diagnostics preserve results and the original thrown error',async()=>{
 const error=new Error('original');expect(withDiagnosticSync('test.sync',{},()=>42)).toBe(42);
 await expect(withDiagnosticOperation('test.async',{},()=>Promise.reject(error))).rejects.toBe(error);
 const recordDiagnostic=jest.fn(()=>{throw Error('logger failed');});window.xhandleDesktop={recordDiagnostic};
 expect(withDiagnosticSync('test.sync',{},()=>42)).toBe(42);await expect(withDiagnosticOperation('test.async',{},()=>Promise.reject(error))).rejects.toBe(error);
});
test('operation boundaries record counts and bounded error causes, never returned data',async()=>{
 const recordDiagnostic=jest.fn();window.xhandleDesktop={recordDiagnostic};
 const source={prompt:'private prompt',sourceRows:5000};
 const rows=await withDiagnosticOperation('requirements.derive',source,async()=>[{secret:'private result'}]);
 expect(rows).toHaveLength(1);expect(recordDiagnostic.mock.calls[0][0]).toMatchObject({stage:'start',counts:{sourceRows:5000}});
 expect(recordDiagnostic.mock.calls[1][0]).toMatchObject({stage:'complete',counts:{sourceRows:5000,resultRows:1}});
 expect(JSON.stringify(recordDiagnostic.mock.calls)).not.toMatch(/private prompt|private result/);
 const cause=new Error('disk full'),error=new Error('save failed',{cause});error.code='SAVE_FAILED';
 await expect(withDiagnosticOperation('requirements.save',{},()=>Promise.reject(error))).rejects.toBe(error);
 expect(recordDiagnostic.mock.calls.at(-1)[0].error.map(e=>e.message)).toEqual(['save failed','disk full']);
 error.cause=error;expect(diagnosticError(error)).toHaveLength(1);
});
test('high-frequency checkpoints are sampled but failures are retained',()=>{
 const recordDiagnostic=jest.fn();window.xhandleDesktop={recordDiagnostic};
 for(let i=0;i<1000;i++)diagnosticCheckpoint('requirements.frequent','progress',{batchEnd:i},{sampled:true});
 expect(recordDiagnostic).toHaveBeenCalledTimes(1);
 diagnosticCheckpoint('requirements.frequent','error',{}, {sampled:true,error:new Error('failed')});expect(recordDiagnostic).toHaveBeenCalledTimes(2);
 window.xhandleDesktop.diagnosticsEnabled=false;diagnosticCheckpoint('requirements.disabled','start');expect(recordDiagnostic).toHaveBeenCalledTimes(2);
});
test('main-world error hooks preserve full stacks and rejection causes',()=>{
 const reportFailure=jest.fn(),target=new EventTarget();target.xhandleDesktop={reportFailure};
 const dispose=installDiagnosticErrorCapture(target),error=new Error('native allocation failed',{cause:new Error('underlying reason')});
 target.dispatchEvent(new ErrorEvent('error',{message:'Uncaught error',error}));
 const rejection=new Event('unhandledrejection');rejection.reason=error;target.dispatchEvent(rejection);
 expect(reportFailure.mock.calls[0][0].error[0].stack).toContain('native allocation failed');expect(reportFailure.mock.calls[1][0].error[1].message).toBe('underlying reason');
 dispose();target.dispatchEvent(new ErrorEvent('error',{error}));expect(reportFailure).toHaveBeenCalledTimes(2);
});
test('cancellation and falsy thrown values preserve control flow and correct event types',async()=>{
 const recordDiagnostic=jest.fn();window.xhandleDesktop={recordDiagnostic};
 await expect(withDiagnosticOperation('test.falsy',{},()=>Promise.reject(null))).rejects.toBeNull();
 expect(recordDiagnostic.mock.calls.at(-1)[0]).toMatchObject({stage:'error',error:[{name:'NonErrorThrownValue',message:'null'}]});
 const canceled=new Error('Canceled');canceled.name='AbortError';
 await expect(withDiagnosticOperation('test.abort',{},()=>Promise.reject(canceled))).rejects.toBe(canceled);
 expect(recordDiagnostic.mock.calls.at(-1)[0].stage).toBe('canceled');
});
test('console capture forwards original arguments, ignores object payloads, and restores the original method',()=>{
 jest.useFakeTimers();
 const reportFailure=jest.fn(),original=jest.fn(()=>42),target=new EventTarget();target.console={error:original};target.xhandleDesktop={reportFailure};
 const dispose=installDiagnosticErrorCapture(target),error=new Error('caught failure');
 expect(target.console.error('Stage failed',error,{prompt:'private content'})).toBe(42);
 expect(original).toHaveBeenCalledWith('Stage failed',error,{prompt:'private content'});expect(reportFailure.mock.calls[0][0]).toMatchObject({source:'console',message:'Stage failed'});
 expect(JSON.stringify(reportFailure.mock.calls)).not.toContain('private content');
 for(let i=0;i<100;i++)target.console.error('Flood '+i);expect(reportFailure).toHaveBeenCalledTimes(10);
  jest.advanceTimersByTime(1000);expect(reportFailure).toHaveBeenCalledTimes(11);expect(reportFailure.mock.calls.at(-1)[0].message).toBe('Flood 99');expect(reportFailure.mock.calls.at(-1)[0].error).toEqual([]);
 dispose();expect(target.console.error).toBe(original);jest.useRealTimers();
  target.console=Object.freeze({error:original});expect(()=>installDiagnosticErrorCapture(target)()).not.toThrow();
});
test('throttled console capture snapshots strings instead of retaining mutable Error objects',()=>{
 jest.useFakeTimers();const reportFailure=jest.fn(),target=new EventTarget();target.console={error:()=>{}};target.xhandleDesktop={reportFailure};
 const dispose=installDiagnosticErrorCapture(target);for(let i=0;i<10;i++)target.console.error('burst');
 const error=new Error('observed failure');target.console.error('Queued failure',error);error.message='changed later';
 jest.advanceTimersByTime(1000);expect(reportFailure.mock.calls.at(-1)[0].error[0].message).toBe('observed failure');dispose();jest.useRealTimers();
});

test('operation IDs correlate progress and completion with before/after heap observations',()=>{
 const {beginDiagnosticOperation}=require('./diagnosticOperations');const recordDiagnostic=jest.fn();window.xhandleDesktop={recordDiagnostic};
 const original=Object.getOwnPropertyDescriptor(performance,'memory');
 try{
  Object.defineProperty(performance,'memory',{configurable:true,value:{usedJSHeapSize:1000,totalJSHeapSize:2000,jsHeapSizeLimit:10000}});
  const operation=beginDiagnosticOperation('hazard.scope.load',{sourceRows:100,prompt:'discard'});
  operation.progress({completed:25,total:100});performance.memory.usedJSHeapSize=1500;operation.finish('complete',{resultRows:50});operation.finish('error');
  const calls=recordDiagnostic.mock.calls.map(([event])=>event);expect(calls).toHaveLength(3);expect(new Set(calls.map(event=>event.id)).size).toBe(1);
  expect(calls[0].memory.heapUsedBytes).toBe(1000);expect(calls[2].memory.heapUsedBytes).toBe(1500);expect(calls[2].stage).toBe('complete');expect(JSON.stringify(calls)).not.toContain('discard');
 }finally{if(original)Object.defineProperty(performance,'memory',original);else delete performance.memory;}
});
test('numeric resource leases snapshot counts without retaining caller objects and release cleanly',()=>{
 const {diagnosticResource,diagnosticResourceSnapshot,diagnosticCounts}=require('./diagnosticResources');window.xhandleDesktop={recordDiagnostic:jest.fn()};
 const counts={retainedRows:75000,snapshotBytes:1024,prompt:'discard',rows:[{private:'discard'}]};const lease=diagnosticResource('hazard.scope',counts);counts.retainedRows=1;
 try{
  const summary=diagnosticResourceSnapshot();expect(summary.counts.retainedRows).toBe(75000);expect(JSON.stringify(summary)).not.toContain('discard');
  lease.update({retainedRows:100});expect(diagnosticResourceSnapshot().counts.retainedRows).toBe(100);
  expect(diagnosticCounts({get sourceRows(){throw Error('getter');},resultRows:1})).toEqual({resultRows:1});
 }finally{lease.release();}expect(diagnosticResourceSnapshot().counts.retainedRows).toBe(0);
});
test('periodic reports include loaded guard flags and uninstall cancels reporting',()=>{
 jest.useFakeTimers();const recordDiagnostic=jest.fn();window.xhandleDesktop={recordDiagnostic};
 const {installResourceDiagnosticCapture}=require('./diagnosticOperations'),{registerDiagnosticGuard}=require('./diagnosticResources');
 registerDiagnosticGuard('snapshotBudgetBytes',134217728);registerDiagnosticGuard('private','discard');
 const stop=installResourceDiagnosticCapture();try{
  expect(recordDiagnostic.mock.calls.at(-1)[0].guards.snapshotBudgetBytes).toBe(134217728);expect(recordDiagnostic.mock.calls.at(-1)[0].guards.private).toBeUndefined();
  jest.advanceTimersByTime(10000);expect(recordDiagnostic).toHaveBeenCalledTimes(3);stop();jest.advanceTimersByTime(10000);expect(recordDiagnostic).toHaveBeenCalledTimes(3);
 }finally{stop();jest.useRealTimers();}
});
test('a hostile result getter cannot turn successful application work into a diagnostic failure',()=>{
 window.xhandleDesktop={recordDiagnostic:jest.fn()};const getter=jest.fn(()=>{throw Error('unavailable');});const result=Object.defineProperty({},'rows',{get:getter});
 expect(withDiagnosticSync('test.result',{},()=>result)).toBe(result);expect(getter).not.toHaveBeenCalled();
});
