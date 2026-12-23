import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {FilterableHeaderCell} from './FilterableTableHeader';
global.IS_REACT_ACT_ENVIRONMENT=true;
let root,host,state;
beforeEach(()=>{host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);state={filters:{},searches:{},openIndex:0,filterRefs:{current:{}},setOpenIndex:jest.fn(),setSearches:jest.fn(),getOptions:()=>[],setFilterValues:jest.fn(),toggleFilterValue:jest.fn(),retryOptions:jest.fn()};});
afterEach(()=>{act(()=>root.unmount());host.remove();});
const render=patch=>act(()=>root.render(<table><thead><tr><FilterableHeaderCell label="Hazard" index={0} filterState={{...state,...patch}}/></tr></thead></table>));
test('loading is distinct from an empty result, and discovered choices remain selectable',()=>{
 render({optionsLoading:true});expect(host.textContent).toContain('Loading filter values');expect(host.textContent).not.toContain('No matching values');
 render({optionsLoading:true,getOptions:()=>['Discovered value']});expect(host.textContent).toContain('Loading more filter values');
 act(()=>host.querySelector('input[type=checkbox]').click());expect(state.toggleFilterValue).toHaveBeenCalledWith(0,'Discovered value');
 render({optionsLoading:false});expect(host.textContent).toContain('No matching values');
});
test('failed filter requests offer retry rather than claiming there are no values',()=>{
 render({optionsError:'Unable to read filter values'});expect(host.querySelector('[role=alert]').textContent).toContain('Unable to read');expect(host.textContent).not.toContain('No matching values');
 act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Retry').click());expect(state.retryOptions).toHaveBeenCalledTimes(1);
});

test('scalable filters show pending state and discard superseded source results', async () => {
  async function waitUntilIdle(pending) {
    const deadline = Date.now() + 3000;
    while (pending() && Date.now() < deadline) {
      await act(async () => {await new Promise(resolve => setTimeout(resolve, 10));});
    }
    expect(pending()).toBe(false);
  }
  const {useColumnFilters} = require('./FilterableTableHeader');
  const data = Array.from({length: 6000}, (_, index) => [`Value ${index}`, index % 2 ? 'Odd' : 'Even']);
  let api;
  function Probe({rows}) {api = useColumnFilters(rows, undefined, {scalable: true});return <span>{api.filtering ? 'Filtering' : api.filteredRows.length}</span>;}
  act(() => root.render(<Probe rows={data} />));
  act(() => api.setFilterValues(0, ['Value 5999']));
  expect(api.filtering).toBe(true);
  act(() => api.setFilterValues(0, ['Value 5998']));
  await waitUntilIdle(() => api.filtering);
  expect(api.filteredRows).toEqual([data[5998]]);
  act(() => api.setOpenIndex(0));
  expect(api.optionsLoading).toBe(true);
  await waitUntilIdle(() => api.optionsLoading);
  expect(api.getOptions(0)).toHaveLength(500);expect(api.optionsTruncated).toBe(true);
  act(() => root.render(<Probe rows={data.slice(0, 2000)} />));
  expect(api.filtering).toBe(true);
  await waitUntilIdle(() => api.filtering);
  expect(api.filteredRows).toEqual([]);
});
