import {diagnosticError} from '../../lib/diagnosticOperations';
import {withHazardDiagnostic,attachHazardContext} from './hazardDiscoveryDiagnostics';
afterEach(()=>{delete window.xhandleDesktop;});
test('retains storage failure type and latest scan position without exporting private payloads',async()=>{
 const recordDiagnostic=jest.fn();window.xhandleDesktop={recordDiagnostic};
 const error=new DOMException('synthetic-private-path and content','QuotaExceededError');
 await expect(withHazardDiagnostic('hazard.catalog.scan-metadata',async progress=>{progress({sourceRows:256});throw error;})).rejects.toBe(error);
 const last=recordDiagnostic.mock.calls.at(-1)[0];
 expect(last).toMatchObject({operation:'hazard.catalog.scan-metadata',stage:'error',counts:{sourceRows:256}});
 expect(last.durationMs).toBeGreaterThanOrEqual(0);expect(last.error[0].name).toBe('QuotaExceededError');
 expect(JSON.stringify(recordDiagnostic.mock.calls)).not.toContain('synthetic-private');
});
test('logging failures cannot change discovery results',async()=>{
 window.xhandleDesktop={recordDiagnostic(){throw Error('logger unavailable');}};
 await expect(withHazardDiagnostic('hazard.catalog.read-source',async()=>42)).resolves.toBe(42);
});

test('shared trace remains bounded after many operations and includes the current stalled stage',async()=>{
 for(let i=0;i<100;i++)await withHazardDiagnostic('hazard.catalog.read-source',async progress=>{progress({sourceRows:i});});
 let finish;const pending=withHazardDiagnostic('hazard.catalog.scan-metadata',async progress=>{progress({sourceRows:150000});await new Promise(resolve=>{finish=resolve;});});
 const chain=diagnosticError(attachHazardContext(new Error('Picker stayed empty.')));
 expect(chain.length).toBeLessThanOrEqual(4);expect(chain.every(entry=>entry.message.length<=2000)).toBe(true);
 expect(JSON.stringify(chain)).toContain('150000');expect(JSON.stringify(chain)).toContain('hazard.catalog.scan-metadata');
 finish();await pending;
});
