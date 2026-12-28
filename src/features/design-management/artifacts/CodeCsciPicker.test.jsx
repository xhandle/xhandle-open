import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CodeCsciPicker from './CodeCsciPicker';
import { readCodeCsciCatalog } from './codeCsciSources';
import { BACKUP_DATA_CHANGED_EVENT } from '../../../lib/localBackupEvents';
jest.mock('./codeCsciSources',()=>({readCodeCsciCatalog:jest.fn()}));
let host,root;
beforeEach(()=>{global.IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();});
test('requires explicit selection and bounds a 640-category catalog to 12 choices per page',async()=>{
 const groups=Array.from({length:640},(_,i)=>({key:JSON.stringify(['Synthetic','Item '+i]),label:'Synthetic / Item '+i}));
 readCodeCsciCatalog.mockResolvedValue(groups);const changed=jest.fn();
 await act(async()=>root.render(<CodeCsciPicker source={{projectId:'p',repoId:'r'}} value={[]} onChange={changed}/>));
 expect(host.textContent).toContain('Choose at least one CSCI');
 expect(host.querySelectorAll('input[type=checkbox]')).toHaveLength(12);
 act(()=>host.querySelector('input[type=checkbox]').click());expect(changed).toHaveBeenCalledWith([groups[0].key]);
 act(()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Next CSCIs').click());
 expect(host.textContent).toContain('Synthetic / Item 12');
 const selectAll = [...host.querySelectorAll('button')].find(button => button.textContent === 'Select all CSCIs');
 const deselectAll = [...host.querySelectorAll('button')].find(button => button.textContent === 'Deselect all CSCIs');
 expect(deselectAll.disabled).toBe(true);
 act(() => selectAll.click());
 const keys = groups.map(group => group.key);
 expect(changed).toHaveBeenLastCalledWith(keys);
 await act(async () => root.render(<CodeCsciPicker source={{projectId:'p',repoId:'r'}} value={keys} onChange={changed}/>));
 expect(selectAll.disabled).toBe(true);
 act(() => deselectAll.click());
 expect(changed).toHaveBeenLastCalledWith([]);
});
test('shows loading failures instead of offering an empty source as usable',async()=>{
 readCodeCsciCatalog.mockRejectedValue(new Error('Saved architecture unavailable'));
 await act(async()=>root.render(<CodeCsciPicker source={{projectId:'p',repoId:'r'}} value={[]} onChange={()=>{}}/>));
 expect(host.textContent).toContain('Saved architecture unavailable');
 expect(host.textContent).toContain('Retry CSCI loading');
 expect(host.textContent).not.toContain('Choose at least one CSCI');
});

test('selects every saved CSCI for an unconfigured repository and retains a manual deselection', async () => {
 const groups = ['Sampler', 'Receiver'].map(name => ({ key: JSON.stringify(['Synthetic', name]), label: name }));
 readCodeCsciCatalog.mockResolvedValue(groups);
 const source = { projectId: 'p', repoId: 'r' };
 function Picker() {
  const [value, setValue] = React.useState();
  return <CodeCsciPicker source={source} value={value} onChange={setValue} />;
 }
 await act(async () => root.render(<Picker />));
 expect([...host.querySelectorAll('input[type=checkbox]')].every(input => input.checked)).toBe(true);
 act(() => [...host.querySelectorAll('button')].find(button => button.textContent === 'Deselect all CSCIs').click());
 expect([...host.querySelectorAll('input[type=checkbox]')].every(input => !input.checked)).toBe(true);
 expect(host.textContent).toContain('Choose at least one CSCI.');
});

test('cancels a superseded lookup and clears results when the active architecture changes', async () => {
 const loads = [];
 readCodeCsciCatalog.mockImplementation((source, storage, { signal, onProgress }) => new Promise(resolve => loads.push({ source, signal, onProgress, resolve })));
 const render = repoId => root.render(<CodeCsciPicker source={{projectId:'p',repoId}} onChange={() => {}}/>);
 await act(async () => render('first'));
 await act(async () => render('second'));
 expect(loads[0].signal.aborted).toBe(true);
 act(() => loads[1].onProgress({ stage:'Reading saved CSCI allocations', progressLabel:'128 relationships checked' }));
 expect(host.querySelector('[role=status]').textContent).toContain('128 relationships checked');
 act(() => loads[0].onProgress({ stage:'Stale progress' }));
 expect(host.textContent).not.toContain('Stale progress');
 await act(async () => loads[0].resolve([{key:'old',label:'Stale category'}]));
 expect(host.textContent).not.toContain('Stale category');
 await act(async () => loads[1].resolve([{key:'second',label:'Current category'}]));
 expect(host.textContent).toContain('Current category');
 await act(async () => window.dispatchEvent(new CustomEvent(BACKUP_DATA_CHANGED_EVENT, {
   detail:{db:'xhandle',stores:['copilot_baseline'],architectureSourceKey:'cba:p:second'},
 })));
 expect(host.textContent).toContain('Loading saved CSCIs');
 expect(host.textContent).not.toContain('Current category');
 await act(async () => loads[2].resolve([{key:'edited',label:'Edited category'}]));
 expect(host.textContent).toContain('Edited category');
});
