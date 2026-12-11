import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import OrdinalHazardPanel from './OrdinalHazardPanel';
import {openBoundedHazardStore} from './boundedHazardStore';
import {ordinalRunDescriptor} from './boundedHazardRunAdapter';
global.IS_REACT_ACT_ENVIRONMENT = true;
jest.mock('./useOrdinalHazardFreshness', () => () => ({checking:false, stale:false}));
jest.mock('./boundedHazardStore', () => ({openBoundedHazardStore:jest.fn()}));

test('column filter remains open across pending queries, multiple selections, and empty matches', async () => {
 const headers=['Guide Phrase','Safety Constraint'];
 const run=ordinalRunDescriptor({id:'filter-fixture',committed:2,total:2,revision:0,state:'complete',metadata:{headers,projectId:'fixture',repoId:'fixture'}});
 let resolveQuery;
 const store={close:jest.fn(),filterOptions:jest.fn(async()=>({options:['Alpha','Beta']})),
  prepareQuery:jest.fn().mockResolvedValueOnce({count:2,headers}).mockImplementation((_id,input)=>new Promise(resolve=>{resolveQuery=()=>resolve({count:0,headers});})),
  queryPage:jest.fn(async query=>({headers,rows:query.count?[{id:'HA-1',cells:{'Guide Phrase':'Alpha','Safety Constraint':'Synthetic constraint'}}]:[],rowIndices:query.count?[0]:[]}))};
 openBoundedHazardStore.mockResolvedValue(store);
 const host=document.createElement('div');document.body.appendChild(host);const root=createRoot(host);
 const tick=async()=>act(async()=>new Promise(resolve=>setTimeout(resolve,180)));
 try {
  await act(async()=>root.render(<OrdinalHazardPanel latestRun={run} analysisBlocked/>));await tick();
  await act(async()=>host.querySelector('[title="Filter Guide Phrase"]').click());
  const choices=()=>[...host.querySelectorAll('input[type="checkbox"]')];
  expect(choices()).toHaveLength(2);
  const first=choices()[0];
  await act(async()=>first.click());await tick();
  expect(choices()[0]).toBe(first);expect(first.checked).toBe(true);
  expect(host.querySelector('table[aria-busy="true"]')).not.toBeNull();
  await act(async()=>choices()[1].click());await tick();
  expect(store.prepareQuery.mock.calls.at(-1)[1].filters).toEqual({'Guide Phrase':['Alpha','Beta']});
  await act(async()=>resolveQuery());
  expect(choices()).toHaveLength(2);expect(choices().every(input=>input.checked)).toBe(true);
  expect(host.textContent).toContain('No hazard rows match');
  await act(async()=>document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})));
  expect(choices()).toHaveLength(0);
 } finally {act(()=>root.unmount());host.remove();}
});
