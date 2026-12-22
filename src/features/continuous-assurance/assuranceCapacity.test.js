import {assuranceLookaheadLimit} from './assuranceCapacity';
import {diagnosticMemory} from '../../lib/diagnosticResources';
jest.mock('../../lib/diagnosticResources',()=>({diagnosticMemory:jest.fn()}));
afterEach(()=>{delete window.xhandleDesktop;});
test('only expand with fresh desktop headroom and suppress speculation under pressure',()=>{
  diagnosticMemory.mockReturnValue({});
  expect(assuranceLookaheadLimit()).toBe(1);
  window.xhandleDesktop={stpaCapacity:()=>16};
  expect(assuranceLookaheadLimit()).toBe(1);
  diagnosticMemory.mockReturnValue({heapUsedBytes:2**30,heapLimitBytes:2**32});
  expect(assuranceLookaheadLimit()).toBe(3);
  diagnosticMemory.mockReturnValue({heapUsedBytes:1.6*2**30,heapLimitBytes:2**32});
  expect(assuranceLookaheadLimit()).toBe(2);
  window.xhandleDesktop.memoryPressure=()=>true;
  expect(assuranceLookaheadLimit()).toBe(0);
  delete window.xhandleDesktop;
  diagnosticMemory.mockReturnValue({heapUsedBytes:3*2**30,heapLimitBytes:2**32});
  expect(assuranceLookaheadLimit()).toBe(0);
});
