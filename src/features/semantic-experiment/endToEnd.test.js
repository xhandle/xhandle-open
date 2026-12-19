import {bindInterfaces,reviewProbes,runEndToEnd} from './endToEnd';
jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub',()=>()=>null);

test('fresh analysis refuses an earlier model or prescribed hierarchy',async()=>{
  for(const extra of [{domainCatalog:{}},{baseline:{}},{abstraction:{}},{ledger:[{decision:[1,'I']}]}]){
    await expect(runEndToEnd({ledger:[],...extra},{})).rejects.toThrow(/unclassified/);
  }
});

test('binds source endpoints to fresh owners and includes only outstanding disputes',()=>{
  const scan={sites:[{ref:1,caller:2,targets:[3],context:'read()'}],interfaces:{
    ports:[{role:1,useRole:2},{role:3},{role:2}],links:[[0,1],[0,2]],
    gaps:[{ref:2,source:1,targets:[2,3],support:[],reason:'Repeated'}]}};
  const baseline={roles:[{key:'a',callers:[1,2]},{key:'b',callers:[3]}],ledger:[{ref:1,decision:[1,'R']}]};
  const io=bindInterfaces(scan,baseline);
  expect(io.links).toEqual([[0,1]]);
  expect(io.ports[0]).toEqual({role:'a',useRole:'a'});
  expect(io.gaps[1]).toMatchObject({ref:1,source:'a',targets:['b']});
  expect(scan.interfaces.ports[0].role).toBe(1);
  expect(()=>bindInterfaces(scan,{...baseline,roles:[]})).toThrow(/Unallocated/);
});

test('additional probes include comparable local siblings and unresolved calls',()=>{
  const gaps=[1,2,3,4].map(ref=>({ref,caller:ref<3?'read':'write',source:'a',reason:'Distinct local operation',support:[5]}));
  const prior={roles:[{key:'a',name:'Sample'}],decisions:[[1,'A','NEW','service','Read'],[2,'I'],[3,'I'],[4,'R']]};
  const probes=reviewProbes({interfaces:{gaps},probeContext:{2:{context:'read()'}}},prior);
  expect(probes.map(g=>g.ref)).toEqual([2,4]);
  expect(probes[0]).toMatchObject({siblings:['Read'],context:'read()',allowLocal:true});
});

test('rechecks independent declared outputs when every sibling was classified internal',()=>{
  const gaps=['result.left = left()', 'result.right = right()', 'result.other == check()'].map((excerpt,i)=>({
    ref:i+1,source:'a',caller:'compute',reason:'Distinct local operation',support:[i+10],excerpt
  }));
  const prior={roles:[{key:'a',name:'Sample'}],decisions:gaps.map(g=>[g.ref,'I'])};
  expect(reviewProbes({interfaces:{gaps},probeContext:{}},prior).map(g=>g.ref)).toEqual([1,2]);
});
