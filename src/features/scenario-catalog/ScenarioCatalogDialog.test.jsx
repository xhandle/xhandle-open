/* global global */
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import ScenarioCatalogDialog from './ScenarioCatalogDialog';
import {readScenarioCatalog,updateCatalogScenario} from './scenarioCatalog';
import {QUICK_SEARCH_OPEN} from '../../components/quickSearchUtils';
jest.mock('./scenarioUsage',()=>({loadScenarioUsage:jest.fn(async()=>({entries:[],errors:[]}))}));
global.IS_REACT_ACT_ENVIRONMENT=true;
const owners=[{id:'a',name:'Example project',workspaceType:'functional',contexts:[{id:'local',scenario:'Nominal operation',mode:'Automatic'}]},{id:'b',name:'Code project',workspaceType:'code-architecture',contexts:[]}];
let host,root;
global.crypto = require('crypto').webcrypto;
beforeEach(()=>{require('./scenarioUsage').loadScenarioUsage.mockResolvedValue({entries:[],errors:[]});localStorage.clear();host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();});
const button=text=>[...document.querySelectorAll('button')].find(item=>item.textContent.trim()===text);
test('shares a catalog across workspace types with explicit project selection and native Quick Search',async()=>{
 const apply=jest.fn(),close=jest.fn(),search=jest.fn();window.addEventListener(QUICK_SEARCH_OPEN,search);
 try {
  await act(async()=>root.render(<ScenarioCatalogDialog owners={owners} initialOwner={owners[1]} onApply={apply} onClose={close} onOpenUsage={jest.fn()} onGenerate={jest.fn()}/>));
  expect(document.querySelector('[aria-label="Use Nominal operation"]').checked).toBe(false);
  act(()=>button('Find with Quick Search').click());expect(search).toHaveBeenCalledTimes(1);
  act(()=>document.querySelector('[aria-label="Use Nominal operation"]').click());
  await act(async()=>button('Use selected scenarios').click());
  expect(apply).toHaveBeenCalledWith(owners[1],[expect.objectContaining({scenario:'Nominal operation',mode:'Automatic'})]);
  expect(owners[1].contexts).toEqual([]);expect(close).toHaveBeenCalledTimes(1);
 } finally {window.removeEventListener(QUICK_SEARCH_OPEN,search);}
});
test('keeps the old selection after a catalog edit and shows an explicit update action',async()=>{
 await act(async()=>root.render(<ScenarioCatalogDialog owners={owners} initialOwner={owners[0]} onApply={jest.fn()} onClose={jest.fn()} onOpenUsage={jest.fn()} onGenerate={jest.fn()}/>));
 const record=readScenarioCatalog().records[0];
 act(()=>updateCatalogScenario(record.id,1,{id:'edit',scenario:'Nominal operation',mode:'Manual'}));
 expect(button('Using v1 · Select v2')).toBeTruthy();
});
test('opens a manual editor inside the single catalog dialog without starting AI',async()=>{
 const generate=jest.fn();
 await act(async()=>root.render(<ScenarioCatalogDialog owners={owners} onApply={jest.fn()} onClose={jest.fn()} onOpenUsage={jest.fn()} onGenerate={generate}/>));
 act(()=>button('New scenario').click());
 const editor=document.querySelector('.scenario-editor');
 expect(document.querySelectorAll('[role="dialog"]').length).toBe(1);
 expect(document.querySelector('.scenario-catalog').contains(editor)).toBe(true);
 expect(document.querySelector('.xhandle-hazard-context-tray')).toBeNull();
 expect(button('Create with AI')).toBeUndefined();expect(editor.querySelectorAll('input,textarea').length).toBeGreaterThan(1);
 expect(generate).not.toHaveBeenCalled();expect(button('Save to catalog')).toBeTruthy();
 act(()=>button('Back to catalog').click());
 expect(button('Create with AI')).toBeTruthy();expect(document.querySelector('.scenario-editor')).toBeNull();
});


test('AI creation stays inside the catalog and Escape returns to browsing',async()=>{
 const close=jest.fn();
 await act(async()=>root.render(<ScenarioCatalogDialog owners={owners} onApply={jest.fn()} onClose={close} onOpenUsage={jest.fn()} onGenerate={jest.fn()}/>));
 act(()=>button('Create with AI').click());
 expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
 expect(button('Generate suggestions')).toBeTruthy();
 expect(document.body.textContent).not.toContain('Unspecified scenario');
 act(()=>button('Back to catalog').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
 expect(button('New scenario')).toBeTruthy();expect(close).not.toHaveBeenCalled();
});
test('table and cards share project selections and retain table browsing after editing',async()=>{
 await act(async()=>root.render(<ScenarioCatalogDialog owners={owners} initialOwner={owners[1]} onApply={jest.fn()} onClose={jest.fn()} onOpenUsage={jest.fn()} onGenerate={jest.fn()}/>));
 act(()=>button('Table').click());
 expect(document.querySelectorAll('table tbody tr')).toHaveLength(1);
 expect(button('Table').getAttribute('aria-pressed')).toBe('true');
 act(()=>document.querySelector('[aria-label="Use Nominal operation"]').click());
 act(()=>button('Cards').click());
 expect(document.querySelector('[aria-label="Use Nominal operation"]').checked).toBe(true);
 act(()=>button('Table').click());
 act(()=>document.querySelector('[aria-label="Where Nominal operation is used"]').click());
 expect(document.querySelector('.scenario-detail h3').textContent).toBe('Nominal operation');
 act(()=>document.querySelector('[aria-label="Edit Nominal operation"]').click());
 expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
 act(()=>button('Back to catalog').click());
 expect(document.querySelector('table')).toBeTruthy();
 expect(localStorage.getItem('xhandle:scenario-catalog-view')).toBe('table');
});

test.each(['cards','table'])('selects across pages in %s without updating pinned versions or applying automatically',async view=>{
 localStorage.setItem('xhandle:scenario-catalog-view',view);
 const extra={...owners[1],contexts:Array.from({length:13},(_,i)=>({id:'s'+i,scenario:'Condition '+i,mode:'Automatic'}))};
 const apply=jest.fn();
 await act(async()=>root.render(<ScenarioCatalogDialog owners={[owners[0],extra]} initialOwner={owners[0]} onApply={apply} onClose={jest.fn()}/>));
 const record=readScenarioCatalog().records.find(item=>item.versions.some(v=>v.scenario==='Nominal operation'));
 act(()=>updateCatalogScenario(record.id,1,{id:'edit',scenario:'Nominal operation',mode:'Manual'}));
 act(()=>button('Select all').click());
 expect(apply).not.toHaveBeenCalled();
 expect(button('Select all').disabled).toBe(true);
 expect(document.body.textContent).toContain('14 selected for this project');
 act(()=>button('Next').click());
 expect(document.querySelectorAll('.scenario-catalog-main input[type=checkbox]:checked')).toHaveLength(2);
 await act(async()=>button('Use selected scenarios').click());
 expect(apply.mock.calls[0][1]).toHaveLength(14);
 expect(apply.mock.calls[0][1]).toContainEqual(expect.objectContaining({scenario:'Nominal operation',mode:'Automatic'}));
});

test('unselect all clears every page only after applying and respects a locked project',async()=>{
 const owner={...owners[0],contexts:Array.from({length:14},(_,i)=>({id:'c'+i,scenario:'Case '+i,mode:'Manual'}))};
 const apply=jest.fn();
 const render=project=>act(async()=>root.render(<ScenarioCatalogDialog owners={[project]} initialOwner={project} onApply={apply} onClose={jest.fn()}/>));
 await render({...owner,locked:true});
 expect(button('Unselect all').disabled).toBe(true);
 await render(owner);
 act(()=>button('Unselect all').click());
 expect(button('Unselect all').disabled).toBe(true);
 expect(button('Select all').disabled).toBe(false);
 expect(apply).not.toHaveBeenCalled();
 await act(async()=>button('Use selected scenarios').click());
 expect(apply).toHaveBeenCalledWith(owner,[]);
});
