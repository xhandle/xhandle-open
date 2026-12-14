import {scanCsciOverview,csciDefinition} from './csciOverview';
const a={subsystem:'Synthetic',csci:'Producer',descriptions:{csci:'Publishes synthetic observations.'}};
const b={subsystem:'Synthetic',csci:'Consumer'};
const row=(from=a,to=b,action='Publish observation')=>({from:'Produce',to:'Consume',fromArchitecture:from,toArchitecture:to,action});
test('preserves direction, aggregates cross-CSCI connections and counts internal relationships once',async()=>{
  const result=await scanCsciOverview([row(),row(),row(b,a,'Acknowledge'),row(a,a,'Prepare')]);
  expect(result.groups.map(group=>[JSON.parse(group.key)[1],group.count,group.incoming,group.outgoing])).toEqual([['Producer',4,1,2],['Consumer',3,2,1]]);
  expect(result.interfaces).toHaveLength(2);
  expect(result.interfaces[0]).toMatchObject({count:2,examples:['Publish observation']});
  expect(csciDefinition(result.groups[0])).toBe('Publishes synthetic observations.');
  expect(csciDefinition(result.groups[1])).toBe('Needs definition');
});
test('keeps identical names in different subsystems separate and surfaces conflicting definitions',async()=>{
  const result=await scanCsciOverview([row(),row({...a,descriptions:{csci:'Different saved definition'}}),row({...a,subsystem:'Other'})]);
  expect(result.groups).toHaveLength(3);expect(csciDefinition(result.groups[0])).toMatch(/needs review/);
});
test('missing endpoint allocation stays unassigned rather than inventing an interface',async()=>{
  const result=await scanCsciOverview([{from:'Only source',architecture:a},{from:'Source',to:'Target'}]);
  expect(result.groups).toHaveLength(2);expect(result.interfaces).toHaveLength(0);
});
test('large scan retains all 640 categories and 128000 relationships with bounded examples and cancellation',async()=>{
  const allocations=Array.from({length:640},(_,i)=>({subsystem:'Synthetic',csci:'Item '+i}));
  const rows=Array.from({length:128000},(_,i)=>row(allocations[i%640],allocations[(i+1)%640],'Action '+i));
  const result=await scanCsciOverview(rows);
  expect(result.groups).toHaveLength(640);expect(result.interfaces).toHaveLength(640);
  expect(result.interfaces.reduce((sum,edge)=>sum+edge.count,0)).toBe(128000);
  expect(result.interfaces.every(edge=>edge.examples.length===8)).toBe(true);
  const controller=new AbortController();controller.abort();expect(await scanCsciOverview(rows,{signal:controller.signal})).toBeNull();
});

test('legacy caller allocations resolve interfaces by file and symbol without copying caller ownership', async()=>{
 const source={subsystem:'Client',csci:'Client Software'},target={subsystem:'Service',csci:'Service Software'};
 const result=await scanCsciOverview([
  {from:'send',fromFile:'client.js',to:'handle',toFile:'service.js',architecture:source,action:'Send request'},
  {from:'handle',fromFile:'service.js',to:'unknown',toFile:'external.js',architecture:target},
  {from:'handle',fromFile:'other.js',architecture:source},
 ]);
 expect(result.interfaces).toHaveLength(1);
 expect(result.interfaces[0]).toMatchObject({source:JSON.stringify(['Client','Client Software']),target:JSON.stringify(['Service','Service Software']),count:1});
});
test('conflicting legacy ownership does not invent an interface',async()=>{
 const result=await scanCsciOverview([
  {from:'send',fromFile:'client.js',to:'handle',toFile:'service.js',architecture:{subsystem:'A',csci:'Client'}},
  {from:'handle',fromFile:'service.js',architecture:{subsystem:'B',csci:'First'}},
  {from:'handle',fromFile:'service.js',architecture:{subsystem:'B',csci:'Second'}},
 ]);
 expect(result.interfaces).toHaveLength(0);
});
