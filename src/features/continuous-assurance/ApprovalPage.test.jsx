import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import DownstreamReview,{ApprovalPage} from './DownstreamReview';
import {rawRecord,putRawRecord} from '../code-architecture-storage/chunkedRecord';
jest.mock('../code-architecture-storage/chunkedRecord',()=>({rawRecord:jest.fn(async()=>null),putRawRecord:jest.fn()}));
jest.mock('../code-architecture-assurance/codeArchitectureStorage',()=>({openCbaIndexedDB:async()=>({close(){}})}));
global.IS_REACT_ACT_ENVIRONMENT=true;
test('approval lookups only read the visible revision page',async()=>{
  const rows=Array.from({length:51},(_,key)=>({key,label:'item '+key}));
  const host=document.createElement('div'),root=createRoot(host);
  try{
    const show=page=>act(async()=>{root.render(<ApprovalPage key={page} rows={rows} page={page} prefix="v2/"/>);});
    await show(0);
    expect(rawRecord).toHaveBeenCalledTimes(25);
    rawRecord.mockResolvedValueOnce({at:1});
    await show(2);
    expect(rawRecord).toHaveBeenCalledTimes(26);
    expect(rawRecord.mock.calls[25][2]).toBe('v2/50');
    expect(host.textContent).toContain('Reviewed');
  }finally{act(()=>root.unmount());}
});

jest.mock('../code-architecture-hazard-analysis/hazardSchema',()=>({openHazardSchema:async()=>({close(){}})}));
jest.mock('../code-architecture-hazard-analysis/readHazardTransaction',()=>({
  readHazardTransaction:async()=>Array.from({length:26},(_,id)=>({id,repoId:'source',updatedAt:1})),
}));
jest.mock('../design-management/artifacts/artifactRepository',()=>({readArtifactStorage:async()=>{}}));

test('paging waits for a review write and shows failures until retry',async()=>{
  const host=document.createElement('div'),root=createRoot(host);
  let reject;
  putRawRecord.mockImplementationOnce(()=>new Promise((_,fail)=>{reject=fail;}));
  try{
    await act(async()=>{root.render(<DownstreamReview projectId="p" repoId="source" scope="s" generation={2}/>);});
    const mark=host.querySelector('button'),next=[...host.querySelectorAll('button')].at(-1);
    await act(async()=>{mark.click();});
    expect(next.disabled).toBe(true);
    await act(async()=>{next.click();reject(Error('write failed'));});
    expect(host.textContent).toContain('write failed');
    expect(next.disabled).toBe(false);
    await act(async()=>{mark.click();});
    expect(mark.textContent).toBe('Reviewed');
    expect(host.textContent).not.toContain('write failed');
    await act(async()=>{next.click();});
    expect(host.textContent).toContain('analysis · 25');
  }finally{act(()=>root.unmount());}
});

test('design approvals must match the current safety input revision',async()=>{
  const rootHost=document.createElement('div'),root=createRoot(rootHost);
  const row={key:'design',label:'Spec',inputRevision:'next'};
  rawRecord.mockResolvedValueOnce({at:1,inputRevision:'previous'});
  try{
    await act(async()=>root.render(<ApprovalPage rows={[row]} page={0} prefix="scope/v3/"/>));
    const mark=rootHost.querySelector('button');
    expect(mark.disabled).toBe(false);
    await act(async()=>{mark.click();});
    expect(putRawRecord.mock.calls.at(-1).slice(2)).toEqual(['scope/v3/design',expect.objectContaining({inputRevision:'next'})]);
    expect(mark.textContent).toBe('Reviewed');
  }finally{act(()=>root.unmount());}
});
