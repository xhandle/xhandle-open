import {safetyBorder,diagramTargets,safetyAncestors,markSafetyNodes,projectSafetyLabels,safetyCollector} from './diagramSafety';
import {functionalCatalogKey,functionalCatalogTraceId} from '../features/code-architecture-context/functionalModel';
const rows=[{fromFunction:'Control',fromNodeId:'a',toFunction:'Act',toNodeId:'b',traceId:'call',functionalModel:{sourceTraceIds:['raw']}},
 {fromFunction:'Control',fromNodeId:'c',traceId:'other'}];
test('applies issue references to original summary rows after filtering',()=>{
 const summary=[['Function (From)','Function (To)','Safety Classification'],
   ['Plan','Monitor','Safety — Related'],['Ignore','Exclude','Mission/Reliability']];
 expect([...projectSafetyLabels(summary,[3,5],[{sourceIndexes:[4,6]}])]).toEqual([['plan','Safety Related'],['monitor','Safety Related'],['ignore','Mission/Reliability'],['exclude','Mission/Reliability']]);
 expect(projectSafetyLabels(summary,[3,5],[{sourceIndex:1}]).size).toBe(0);
});
test('only cited safety findings connect code nodes, without matching identical names across sources',()=>{
 const {consume,matched}=safetyCollector(diagramTargets(rows,'source'));
 const add=consume(['UCA / SD ID','Source Trace IDs','Safety Significance','Function (From)','Guide Phrase Applicable']);
 add(['a','["other","call"]','Safety — Direct','Control']);
 add(['b','','Safety — Related','Control']);
 add(['c','raw','Mission/Reliability','Control']);
 add(['d','raw','Needs Review','Control']);
 add(['e','raw','Safety — Direct','Control','No']);
 expect([...matched.values()]).toEqual(['Mission/Reliability','Mission/Reliability']);
 add(['f','["another","other"]; ["source","raw"]','Safety — Direct','Control']);
 expect([...matched]).toEqual([['a','Safety Critical'],['b','Safety Critical']]);
});
test('links a functional finding back to its detailed code endpoints',()=>{
 const row={...rows[0],functionalAbstraction:{source:{id:'source'},target:{id:'target'},action:'Send',kind:'interaction'}};
 const {consume,matched}=safetyCollector(diagramTargets([row],'source'));
 const trace=functionalCatalogTraceId(row,functionalCatalogKey(row));
 consume(['Trace ID','Safety Classification'])([JSON.stringify(['source',trace]),'Safety — Related']);
 expect([...matched]).toEqual([['a','Safety Related'],['b','Safety Related']]);
});
test('display flags are transient and exclude notes and groups',()=>{
 const nodes=['bidirectional','note','groupBox'].map(type=>({type,data:{label:'Plan'}}));
 expect(markSafetyNodes(nodes,()=>true).map(n=>!!n.data.safetyIssue)).toEqual([true,false,false]);
 expect(markSafetyNodes(nodes,()=>false)).toEqual(nodes);
 expect(nodes[0].data.safetyIssue).toBeUndefined();
});

test('only visible linked functions mark their own parent chain',()=>{
  const group=(id,parentNode)=>({id,parentNode,type:'groupBox',data:{label:'Shared name'}});
  const fn=(id,parentNode,data={})=>({id,parentNode,type:'bidirectional',data});
  const nodes=[group('system'),group('left','system'),group('right','system'),
    fn('linked','left'),fn('hidden','right'),fn('external','right',{boundaryEndpoint:true}),fn('other','right')];
  const visible=new Map(nodes.map(n=>[n.id,n.id!=='hidden']));
  const groups=safetyAncestors(nodes,visible,new Set(['linked','hidden','external','missing']));
  expect(groups).toEqual(new Map([['left','Safety'],['system','Safety']]));
  expect(safetyAncestors(nodes,visible,new Set())).toEqual(new Map());
  expect(nodes.every(n=>!n.data.safetyIssue)).toBe(true);
});

test('the strongest visible classification wins on shared nodes and ancestors regardless of order',()=>{
  const group={type:'groupBox',id:'parent'};
  const nodes=[group,...['a','b','c'].map(id=>({type:'bidirectional',id,parentNode:'parent'}))];
  const visible=new Map(nodes.map(n=>[n.id,true]));
  for(const order of [['Mission-Reliability','Safety Related','Safety Critical'],['Safety Critical','Safety Related','Mission-Reliability']]){
    const {consume,matched}=safetyCollector(diagramTargets(rows));
    const add=consume(['Trace ID','Safety Classification']);
    order.forEach(value=>add(['call',value]));
    add(['other','Mission-Reliability']);
    expect(safetyBorder(matched.get('c'))).toBe('3px solid #facc15');
    expect(matched.get('a')).toBe('Safety Critical');
    const groups=safetyAncestors(nodes,visible,new Map([...matched].reverse()));
    expect(groups.get('parent')).toBe('Safety Critical');
  }
});
