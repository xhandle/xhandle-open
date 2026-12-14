import React, {act, useState} from 'react';
import {createRoot} from 'react-dom/client';
import ScenarioSourcePicker from './ScenarioSourcePicker';
import {SCENARIO_CATALOG_KEY} from './scenarioCatalog';
let host,root;
beforeEach(()=>{global.IS_REACT_ACT_ENVIRONMENT=true;localStorage.clear();host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();});
const seed=records=>localStorage.setItem(SCENARIO_CATALOG_KEY,JSON.stringify({version:1,revision:1,records}));
const version=(scenario,number=1)=>({scenario,mode:'Nominal operation',version:number});
const search=async text=>act(async()=>{const input=host.querySelector('input[type=search]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,text);input.dispatchEvent(new Event('input',{bubbles:true}));});
function Harness({initial=[]}) {const [value,onChange]=useState(initial);return <ScenarioSourcePicker value={value} onChange={onChange}/>;}
test('scenario table shows all records and searches without losing selected sources',async()=>{
 seed(Array.from({length:14},(_,i)=>({id:'scenario-'+i,versions:[version('Synthetic scenario '+i)]})));
 await act(async()=>root.render(<Harness/>));
 expect(host.querySelector('table').getAttribute('aria-label')).toBe('Operational scenarios');
 expect(host.querySelectorAll('tbody tr')).toHaveLength(14);
 await act(async()=>host.querySelector('input[type=checkbox]').click());
 await search('scenario 13');
 expect(host.querySelectorAll('tbody tr')).toHaveLength(1);
 await act(async()=>host.querySelector('input[type=checkbox]').click());
 await search('');
 expect(host.querySelector('input[type=checkbox]').checked).toBe(true);
 expect(host.textContent).toContain('2 selected');
 expect(host.querySelectorAll('tbody tr')).toHaveLength(14);
 expect([...host.querySelectorAll('button')].some(button=>/Next scenarios|Previous scenarios/.test(button.textContent))).toBe(false);
 expect([...host.querySelectorAll('input[type=checkbox]')].filter(input=>input.checked)).toHaveLength(2);
});
test('the table displays the selected scenario version until explicitly updated',async()=>{
 seed([{id:'scenario',versions:[version('Original operating scenario'),version('Updated operating scenario',2)]}]);
 await act(async()=>root.render(<Harness initial={[{scenarioId:'scenario',version:1}]}/>));
 expect(host.querySelector('tbody').textContent).toContain('Original operating scenario');
 expect(host.querySelector('tbody').textContent).not.toContain('Updated operating scenario');
 await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Use latest (v2)').click());
 expect(host.querySelector('tbody').textContent).toContain('Updated operating scenario');
 expect(host.querySelector('.selection-version').textContent).toBe('v2');
});
test('missing selected versions are identified without silently changing the selection',async()=>{
 seed([{id:'scenario',versions:[version('Available operating scenario',2)]}]);
 await act(async()=>root.render(<Harness initial={[{scenarioId:'scenario',version:1}]}/>));
 expect(host.querySelector('[role=alert]').textContent).toContain('Selected version unavailable');
 expect(host.querySelector('.selection-version').textContent).toBe('v1');
 expect(host.querySelector('input[type=checkbox]').checked).toBe(true);
 await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Use latest (v2)').click());
 expect(host.querySelector('[role=alert]')).toBeNull();
 expect(host.querySelector('.selection-version').textContent).toBe('v2');
});
