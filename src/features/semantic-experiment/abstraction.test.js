import { assignments,combine } from './abstraction';
jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub',()=>()=>null);
const e={from:'a',to:'b',kind:'data',action:'Read',basis:'previous source classification'};
const edges=[{...e,refs:[1,2]},{...e,refs:[2,3]},{...e,refs:[4]}];
const proposal=[[1,2],'Read samples','Repeated measurements'];
test('consolidation preserves all unique citations and original membership',()=>{
  expect(combine(edges,[proposal]).map(x=>[x.original,x.refs])).toEqual([[[1,2],[1,2,3]],[[3],[4]]]);
});
test('rejects overlapping, reversed, mixed and channel merges',()=>{
  expect(()=>combine(edges,[proposal,proposal])).toThrow();
  for(const patch of [{from:'b',to:'a'},{kind:'service'},{channel:'/input'},{basis:'conditional channel'}]){
    expect(()=>combine([edges[0],{...edges[1],...patch}],[proposal])).toThrow();
  }
});
test('catalog requires an exact partition respecting parent capability',()=>{
  const o={groups:[['Capture',[1,2]]]};
  expect(assignments(o,[1,2]).size).toBe(2);
  expect(()=>assignments(o,[1,2,3])).toThrow();
  expect(()=>assignments(o,[1,2],new Map([[1,'Input'],[2,'Storage']]))).toThrow();
});
