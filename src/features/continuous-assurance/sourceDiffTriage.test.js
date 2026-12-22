import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord,stageRecord} from '../code-architecture-storage/chunkedRecord';
import 'fake-indexeddb/auto';
import {assessSourceDiff,boundedSourcePatch} from './sourceDiffTriage';
global.TextEncoder=require('util').TextEncoder;
global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
const baselineSha='a'.repeat(40),targetSha='b'.repeat(40);
const benign={decision:'no-impact',behaviorChanged:false,interfacesChanged:false,dependenciesChanged:false,uncertain:false,reason:'Equivalent local variable names.'};
let id=0;
async function check(before,after,{path='src/service.js',verdict=benign,...change}={}) {
  const request=jest.fn(async()=>JSON.stringify(verdict));
  const readFile=jest.fn(async({ref})=>({content:ref===baselineSha?before:after}));
  const scope='cba:synthetic:diff-'+id++;
  const db=await openCbaIndexedDB();try{await putRawRecord(db,STORE,scope,[]);}finally{db.close();}
  const result=await assessSourceDiff({scope,repo:{},change:{path,kind:'modified',...change},observation:{baselineSha,targetSha},readFile,request});
  return {result,request,readFile};
}
test.each([
  ['export function run(x){return x+1;}','// description\nexport function run(x) { return x + 1; }'],
  ['export const view = <button title="Run">Run</button>;','// ordinary comment\nexport const view = <button title="Run">Run</button>;'],
  ['def run(x):\n    return x+1\n','# ordinary comment\ndef run(x):\n    return x + 1\n'],
])('syntax-equivalent formatting/comments require no provider request',async(before,after)=>{
  const {result,request}=await check(before,after,{path:before.startsWith('def ')?'logic.py':'logic.jsx'});
  expect(result.decision).toBe('no-impact');expect(result.evidence.method).toBe('equivalent-source-syntax-v1');expect(request).not.toHaveBeenCalled();
});
test.each([
  ['function f(){return\n 1;}','function f(){return 1;}'],
  ['const f=()=>service();','const f=()=>other();'],
  ['const f=()=>"ready";','const f=()=>"failed";'],
])('behavioral syntax changes go through the bounded diff assessment',async(before,after)=>{
  const {result,request}=await check(before,after,{verdict:{...benign,decision:'analyze',behaviorChanged:true}});
  expect(result.decision).toBe('analyze');expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0].prompt).toContain('COMPLETE source diff');
});
test('changed compiler annotations and invalid syntax cannot be skipped',async()=>{
  for(const [before,after] of [['// @jsx old\nconst x=1;','// @jsx next\nconst x=1;'],['const x=1;','const x=;']]){
    const {result,request}=await check(before,after);expect(result.decision).toBe('analyze');expect(request).not.toHaveBeenCalled();
  }
});
test.each([{...benign,uncertain:true},{...benign,interfacesChanged:true},{decision:'no-impact',reason:'Incomplete answer'}])('uncertain or incomplete verdict fails closed',async verdict=>{
  expect((await check('const value = input;','const renamed = input;',{verdict})).result.decision).toBe('analyze');
});
test('complete confirmed local-refactor assessment records pinned evidence',async()=>{
  const {result}=await check('function f(x){const a=x;return a;}','function f(x){const value=x;return value;}');
  expect(result).toMatchObject({decision:'no-impact',evidence:{method:'configured-provider-diff-v1',baselineSha,targetSha,beforeDigest:expect.any(String),afterDigest:expect.any(String)}});
});
test('execution mode change is never skipped even when source text matches',async()=>{
  const {result,request,readFile}=await check('same','same',{beforeMode:'100644',afterMode:'100755'});
  expect(result.decision).toBe('analyze');expect(request).not.toHaveBeenCalled();expect(readFile).not.toHaveBeenCalled();
});
test('small distant changes in a large file produce a complete compact diff',()=>{
  const lines=Array.from({length:24000},(_,i)=>`const value${i} = ${i};\n`),next=[...lines];
  next[1]='const value1 = 2;\n';next[23000]='const value23000 = 0;\n';
  const diff=boundedSourcePatch(lines.join(''),next.join(''));
  expect(diff).toMatchObject({added:2,removed:2});expect(diff.patch.length).toBeLessThan(3000);
  expect(diff.patch).toContain('value1 = 2');expect(diff.patch).toContain('value23000 = 0');
});
test('a large unanchored replacement is not presented as a complete bounded patch',()=>{
  expect(()=>boundedSourcePatch('x\n'.repeat(3000),'y\n'.repeat(3000))).toThrow('budget');
});


test('review: moving PURE annotation between calls must not skip analysis',async()=>{
 const {result}=await check('const a = /*#__PURE__*/ first(); const b = second();','const a = first(); const b = /*#__PURE__*/ second();');
 expect(result.decision).toBe('analyze');
});


test('chunked relationship context preserves counts and historical filtering without unrelated evidence',async()=>{
  const scope='cba:synthetic:projected-diff-'+id++;
  const rows=Array.from({length:35},(_,i)=>({fromFile:'src/service.js',toFile:'src/target.js',from:'source'+i,to:'target',action:'calls',evidence:'detail'.repeat(15000)}));
  rows.push({...rows[0],lineage:{status:'historical'}});
  rows.push({...rows[0],fromFile:'src/unrelated.js',toFile:'src/other.js'});
  const db=await openCbaIndexedDB();
  try{await putRawRecord(db,STORE,scope,await stageRecord(db,STORE,scope,rows));}finally{db.close();}
  const request=jest.fn(async()=>JSON.stringify(benign));
  await assessSourceDiff({scope,repo:{},change:{path:'src/service.js',kind:'modified'},observation:{baselineSha,targetSha},
    readFile:async({ref})=>({content:ref===baselineSha?'const value = input;':'const renamed = input;'}),request});
  const prompt=request.mock.calls[0][0].prompt;
  const payload=JSON.parse(prompt.slice(prompt.indexOf('\n{')));
  expect(payload.context.references).toBe(35);
  expect(payload.context.relationships).toHaveLength(30);
  expect(payload.context.contextComplete).toBe(false);
  expect(payload.context.relationships[0]).toEqual({fromFile:'src/service.js',toFile:'src/target.js',from:'source0',to:'target',action:'calls'});
  expect(prompt).not.toContain('detail');
});

test('review cache reuses unchanged rows and reads edited and inline rows in order',async()=>{
  const {reviewRowCache}=require('./reviewRowCache');
  const storage=require('../code-architecture-storage/chunkedRecord');
  const db=await openCbaIndexedDB();
  const read=reviewRowCache(['fromFile','action']);
  const spy=jest.spyOn(storage,'readRecordFieldsBatch');
  try{
    const original=await stageRecord(db,STORE,'cba:synthetic:cache',{fromFile:'a.js',action:'before'});
    const changed=await stageRecord(db,STORE,'cba:synthetic:cache',{fromFile:'a.js',action:'after'});
    await read(db,STORE,[original,original]);
    expect(await read(db,STORE,[original,changed,{fromFile:'b.js',action:'inline'},original]))
      .toEqual([{fromFile:'a.js',action:'before'},{fromFile:'a.js',action:'after'},
        {fromFile:'b.js',action:'inline'},{fromFile:'a.js',action:'before'}]);
    expect(spy.mock.calls[1][2]).toEqual([changed,{fromFile:'b.js',action:'inline'}]);
    await read(db,STORE,[changed,original]);
    expect(spy).toHaveBeenCalledTimes(2);
  }finally{spy.mockRestore();db.close();}
});
