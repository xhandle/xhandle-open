import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import useOrdinalHazardFreshness from './useOrdinalHazardFreshness';
import {prepareCompactCodeArchitectureHazardInput} from './codeArchitectureHazardUtils';
jest.mock('./codeArchitectureHazardUtils',()=>({prepareCompactCodeArchitectureHazardInput:jest.fn()}));
global.IS_REACT_ACT_ENVIRONMENT=true;
test('saved scope browsing skips unavailable source inputs and resumes freshness checks when available',async()=>{
 const run={architectureSnapshotHash:'a',functionalModelSnapshotHash:'f',operationalContexts:[]};
 let current;
 function Harness({unknown}){current=useOrdinalHazardFreshness(run,{sourceFreshnessUnknown:unknown});return null;}
 const host=document.createElement('div'),root=createRoot(host);
 prepareCompactCodeArchitectureHazardInput.mockResolvedValue({architectureSnapshotHash:'changed',functionalModelSnapshotHash:'f',configuredOperationalContexts:[]});
 try {
  await act(async()=>root.render(<Harness unknown/>));
  expect(current).toMatchObject({unknown:true,stale:false});
  expect(prepareCompactCodeArchitectureHazardInput).not.toHaveBeenCalled();
  await act(async()=>root.render(<Harness unknown={false}/>));
  expect(current.stale).toBe(true);
 } finally {act(()=>root.unmount());}
});
