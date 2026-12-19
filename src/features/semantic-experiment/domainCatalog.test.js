import { allocateDomains } from './domainCatalog';

const role=(key,callers=[],system='Application')=>({key,callers,path:[system,'Group','Adapter']});
const catalog={domains:{Shared:['src/'],Input:['src/in/']},components:{Input:{Adapter:'Reader'}}};
const callers=[[1,'src/in/read.cpp'],[2,'src/lib.cpp']];

test('specific source ownership flows to local operations and configuration, keeping peer boundaries separate',()=>{
  const roles=[role('a',[1]),role('b',[2]),role('local'),role('config'),role('peer',[],'External')];
  const edges=[{from:'a',to:'local',basis:'Distinct local operation read'},
    {from:'config',to:'a',basis:'launch parameter file'},{from:'peer',to:'b'}];
  allocateDomains(roles,edges,callers,catalog);
  expect(roles.map(r=>r.path[1])).toEqual(['Input','Shared','Input','Input','External Interfaces']);
  expect(roles[0].path[2]).toBe('Reader');
  expect(roles[1].path[2]).toBe('Adapter');
});

test('unassigned and conflicting owners require review',()=>{
  for(const ids of [[1,2],[3],[]]){
    expect(()=>allocateDomains([role('a',ids),role('b',[2])],[{from:'a',to:'b'}],callers,catalog)).toThrow(/ownership/);
  }
});
