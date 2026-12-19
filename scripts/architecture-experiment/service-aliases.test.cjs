const test=require('node:test');
const assert=require('node:assert/strict');
const {serviceAliases,addCandidates}=require('./service-aliases.cjs');
const file='include/reader.hpp';
const lines=['class Reader {','public:','  using Request = demo::srv::Read;','};'];
const files=new Map([[file,lines]]);
function input(){
  return {packages:{[file]:'demo','read.cpp':'demo'},ports:[
    {kind:'client',path:'read.cpp',type:'Reader::Request',role:'a',channel:'/read',refs:[1],conditions:['if enabled']},
    {kind:'service',path:'write.cpp',type:'demo::srv::Read',role:'b',channel:'/read',refs:[2],conditions:[]}
  ],extra:[],links:[],summary:{}};
}
test('class alias adds a conditional service with both endpoints and its declaration',()=>{
  const scan={interfaces:input(),files:[{path:file,sha:'hash'}]};
  const prior={edges:[],ledger:[1,2].map(ref=>({ref,evidence:{fromFile:'read.cpp'}}))};
  addCandidates(scan,prior,files);
  assert.deepEqual(prior.edges[0].refs,[1,2,3]);
  assert.deepEqual(prior.ledger[2].evidence.lines,[3,3]);
  assert.match(prior.edges[0].details,/if enabled/);
  assert.equal(prior.edges[0].basis,'conditional channel');
});
test('ambiguous declarations, unrelated packages, mismatched types and channels do not bind',()=>{
  for(const patch of [{type:'demo::srv::Write'},{channel:'/other'},{role:'a'}]){
    const io=input();Object.assign(io.ports[1],patch);
    assert.deepEqual(serviceAliases(files,io),[]);
  }
  const io=input();io.packages[file]='other';
  assert.deepEqual(serviceAliases(files,io),[]);
  assert.deepEqual(serviceAliases(new Map([[file,lines.concat(lines)]]),input()),[]);
});
