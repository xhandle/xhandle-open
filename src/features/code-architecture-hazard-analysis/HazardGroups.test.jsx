import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import HazardGroups from './HazardGroups';
import {buildRegister} from './useHazardGroups';
import {hazardGroupIndex} from './hazardGroupIndex';
import {completeLink,groupHazards} from './hazardGroupClustering';

const sheet=[
  ['Scenario ID','UCA / SD ID','Hazard','Unsafe Control Action','Operational Context ID'],
  ['OS-01','SD-001','H-001 Missing signal\nH-002 Late command','Publish late','a'],
  ['OS-02','SD-002','H-003 Missing signal.','Omit signal','b'],
  ['OS-02','SD-003','H-003 Missing signal.','Hold signal','b']
];
function fixture(){
  const collector=hazardGroupIndex(sheet[0]);
  sheet.slice(1).forEach(collector.add);
  return buildRegister(collector.finish(),{groups:[[0],[1]],method:'Exact wording'});
}
test('each finding contributes once per parent with full scenario prevalence',()=>{
  const data=fixture();
  expect(data.register[0].rows).toEqual([0,1,2]);
  expect([...data.register[0].counts]).toEqual([['OS-01',1],['OS-02',2]]);
  expect(data.findings[0].hazards).toEqual(['H-001','H-002']);
  const combined=buildRegister(data,{groups:[[0,1]],method:'example'});
  expect(combined.register[0].rows).toHaveLength(3);
});
test('complete linkage prevents similarity chains and accounts for every description',()=>{
  const matrix=Float32Array.from([0,.95,.4,.95,0,.8,.4,.8,0]);
  const groups=completeLink(matrix,3,.76);
  expect(groups).toHaveLength(2);
  expect(groups.flat().sort()).toEqual([0,1,2]);
  expect(groups.find(g=>g.includes(2))).toEqual([2]);
});
test('local inference and both fallbacks preserve all terms',async()=>{
  const terms=fixture().terms;
  const semantic=await groupHazards(terms,async()=>[[1,0],[1,0]]);
  expect(semantic.groups).toHaveLength(1);
  const lexical=await groupHazards(terms,async()=>{throw Error('offline');});
  expect(lexical.groups).toHaveLength(2);
  const large=await groupHazards(Array(4097).fill(terms[0]),jest.fn());
  expect(large.groups).toHaveLength(4097);
});
test('matrix drill-down, evidence, row navigation and scenario-specific filtering',async()=>{
  global.IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div'),root=createRoot(host),onOpen=jest.fn();
  const click=text=>act(()=>[...host.querySelectorAll('button')].find(el=>el.textContent.includes(text)).click());
  try{
    const saved=fixture();
    saved.register[0].title='HYPOTHETICAL: missing signal';
    await act(async()=>root.render(<HazardGroups state={{data:saved}} run={{}} sheet={sheet} onOpen={onOpen}/>));
    click('Overlap matrix');
    act(()=>host.querySelector('[aria-label="OS-02 · Missing signal"]').click());
    expect(host.textContent).not.toContain('SD-001');
    click('SD-002');
    expect(host.textContent).toContain('Omit signal');
    click('Open finding');
    expect(onOpen).toHaveBeenCalledWith(1);
    click('Scenario-specific');
    expect(host.textContent).toContain('Late command');
    expect(host.textContent).not.toContain('Missing signal');
  }finally{act(()=>root.unmount());}
});

test('opposite thresholds and signs remain distinct even when embedding similarity is high',async()=>{
  const collector=hazardGroupIndex(sheet[0]);
  for(const text of ['Speed < 10','Speed > 10','-5 degrees','5 degrees','Speed < 10']){
    collector.add(['OS-01','F',text]);
  }
  const {terms}=collector.finish();
  expect(terms).toHaveLength(4);
  expect(terms[0].rows).toEqual([0,4]);
  expect(terms[2].text).toBe('-5 degrees');
  const result=await groupHazards(terms,async texts=>texts.map(()=>[1]));
  expect(result.groups).toHaveLength(4);
});

test('filters must be satisfied by a single supporting finding, including after a context change',()=>{
  global.IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div'),root=createRoot(host),data=fixture();
  const render=context=>act(()=>root.render(<HazardGroups state={{data}} run={{}} sheet={sheet} context={context}/>));
  try{
    render('a');
    const filter=host.querySelector('[aria-label="Filter hazard groups by scenario"]');
    act(()=>{filter.value='OS-02';filter.dispatchEvent(new Event('change',{bubbles:true}));});
    expect(host.textContent).toContain('No matching groups');
    render('b');
    expect(host.textContent).toContain('Missing signal');
    expect(host.textContent).toContain('2/2');
  }finally{act(()=>root.unmount());}
});
