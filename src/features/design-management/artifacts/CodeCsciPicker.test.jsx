import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CodeCsciPicker from './CodeCsciPicker';
import { readCodeCsciCatalog } from './codeCsciSources';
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
});
test('shows loading failures instead of offering an empty source as usable',async()=>{
 readCodeCsciCatalog.mockRejectedValue(new Error('Saved architecture unavailable'));
 await act(async()=>root.render(<CodeCsciPicker source={{projectId:'p',repoId:'r'}} value={[]} onChange={()=>{}}/>));
 expect(host.textContent).toContain('Saved architecture unavailable');
 expect(host.textContent).toContain('Retry CSCI loading');
});
