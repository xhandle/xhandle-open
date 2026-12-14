import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import useSavedScopeHazards from './useSavedScopeHazards';
import {getCodeArchitectureHazardRunCatalog} from './codeArchitectureHazardStore';
jest.mock('./codeArchitectureHazardStore',()=>({getCodeArchitectureHazardRunCatalog:jest.fn()}));
global.IS_REACT_ACT_ENVIRONMENT=true;
let host,root,current;
function Harness({projectId}){current=useSavedScopeHazards(projectId,true);return <span>{current.runs.map(run=>run.id).join(',')}</span>;}
beforeEach(()=>{host=document.createElement('div');document.body.append(host);root=createRoot(host);jest.clearAllMocks();});
afterEach(()=>{act(()=>root.unmount());host.remove();});
test('project switches immediately hide prior coverage and ignore late reads',async()=>{
 let finish;getCodeArchitectureHazardRunCatalog.mockResolvedValueOnce([{id:'first'}]).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValueOnce([{id:'third'}]);
 await act(async()=>root.render(<Harness projectId="one"/>));expect(host.textContent).toBe('first');
 await act(async()=>root.render(<Harness projectId="two"/>));expect(host.textContent).toBe('');
 await act(async()=>root.render(<Harness projectId="three"/>));expect(host.textContent).toBe('third');
 await act(async()=>finish([{id:'second'}]));expect(host.textContent).toBe('third');
});
test('storage events refresh coverage and read errors remain visible',async()=>{
 getCodeArchitectureHazardRunCatalog.mockResolvedValueOnce([]).mockResolvedValueOnce([{id:'saved'}]).mockRejectedValueOnce(Error('Read failed'));
 await act(async()=>root.render(<Harness projectId="one"/>));
 await act(async()=>window.dispatchEvent(new CustomEvent('xhandle:code-architecture-hazard-analysis:changed',{detail:{projectId:'one'}})));
 expect(host.textContent).toBe('saved');
 await act(async()=>current.retry());expect(current.error).toBe('Read failed');
});
