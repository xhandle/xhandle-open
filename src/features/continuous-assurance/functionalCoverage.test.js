import {repairAttribution,sourceOwner,coverageCandidates,relocateEvidence,missingCoverage} from './functionalCoverage';
import {preparePatch,generatePatch} from './repositoryPatch';

const path='src/view.jsx',base='a'.repeat(40),target='b'.repeat(40);
const after='function group(items){ return items; }\nfunction View(){ return useMemo(()=>group(items),[]); }';
const makePlan=()=>preparePatch({base,target,rows:[],changes:[{path,kind:'added'}],read:async()=>after});
const addition={path,row:0,line:2,quote:'group(items)',why:'groups items',cells:{
  0:'View',2:'Displays items',3:'group items',4:'Groups items before rendering',5:'group',6:path,7:'Organizes records',13:'Function Call'
}};
const reply=edits=>JSON.stringify({files:[{path,review:false,reason:'checked'}],edits});
test('finds component rendering, callbacks and added arguments but ignores existing calls and strings',()=>{
  const before='function Child(){} function build(){} function View(){return build({items})}';
  const current=before.replace('build({items})','build({items,groups})')+'\nfunction Page(){return items.map(()=> <Child/>)}\nconst label="View()";';
  expect(coverageCandidates(path,{before,after:current})).toEqual([
    {caller:'View',target:'build',line:1,addedInputs:['groups']},{caller:'Page',target:'Child',line:2}
  ]);
  expect(coverageCandidates(path,{before,after:'\n'+before})).toEqual([]);
});
test('detects changed fields sent through an existing queue',()=>{
  const before='function stage(){function record(){changes.push({id});}}';
  expect(coverageCandidates(path,{before,after:before.replace('{id}','{id,details}')})[0])
    .toMatchObject({caller:'record',target:'changes',fields:['details']});
});
test.each(['correct','omit','justify','covered'])('checks a confident initial answer (%s)',async mode=>{
  const request=jest.fn(async input=>{
    if(!input.startsWith('Resolve only'))return reply(mode==='covered'?[addition]:[]);
    expect(input).toContain('Coverage 1');
    return JSON.stringify({review:false,line:2,quote:'group(items)',reason:'checked',
      edits:mode==='correct'?[addition]:[],exclusions:mode==='justify'?[{id:1,reason:'Local ordering only'}]:[]});
  });
  const result=await generatePatch(await makePlan(),request,null,undefined,undefined,true);
  expect(request).toHaveBeenCalledTimes(mode==='covered'?1:2);
  expect(result.report.files[0].review).toBe(mode==='omit');
  expect(result.report.changes.length).toBe(['correct','covered'].includes(mode)?1:0);
  if(mode==='justify')expect(result.report.files[0].coverageExclusions[0].reason).toBe('Local ordering only');
});
test('moves only unambiguous unchanged source evidence',()=>{
  const rows=['call();','again();','old();'].map((quote,index)=>({fromFile:path,sourceEvidence:{path,line:index+1,quote,commitSha:base}}));
  relocateEvidence(rows,{target,snapshots:new Map([[path,{before:'call();\nagain();\nold();',after:'// header\ncall();\nagain();\nagain();'}]])});
  expect(rows.map(r=>r.sourceEvidence.commitSha)).toEqual([target,base,base]);
  expect(rows[0].sourceEvidence.line).toBe(2);
});
test('a failed follow-up cannot clear a confident omission',async()=>{
  const result=await generatePatch(await makePlan(),async input=>input.startsWith('Resolve only')?
    JSON.stringify({review:true,reason:'missing evidence'}):reply([]),null,undefined,undefined,true);
  expect(result.report.files[0]).toMatchObject({review:true,reason:'missing evidence'});
});
test('a function call needs evidence beyond its import',async()=>{
  const plan=await makePlan();
  plan.snapshots.get(path).after="import {group} from './groups';\nfunction View(){return group(items);}";
  await expect(generatePatch(plan,async()=>reply([{...addition,line:1,quote:'import {group}'}]))).rejects.toThrow(/import/);
});
test('detects later exchanges and links evidence to the changed call site',()=>{
  const before='function send(){} function run(){send(1,{id});\nsend(2,{id});\nqueue.push({id});\nqueue.push({id});}';
  const after=before.replace('2,{id}','2,{id,mode}').replace('push({id});}', 'push({id,status});}');
  expect(coverageCandidates(path,{before,after})).toEqual([
    {caller:'run',target:'send',line:2,addedInputs:['mode']},
    {caller:'run',target:'queue',line:4,fields:['status']}
  ]);
});
test('ignores a function parameter shadowing a local declaration',()=>{
  expect(coverageCandidates(path,{before:'',after:'function save(){} function run(save){save()}' })).toEqual([]);
});
test('unrelated fields, callers and unchanged descriptions cannot satisfy changed data flow',()=>{
  const coverage=[{caller:'run',target:'queue',fields:['id']},{caller:'run',target:'save',addedInputs:['mode']}];
  const file={coverage,path,prior:[]};
  const edit=(from,detail)=>({next:[from,path,'','',detail,'save',path]});
  expect(missingCoverage(file,[edit('other','id mode'),edit('run','valid model')])).toEqual(coverage);
  expect(missingCoverage(file,[edit('run','id and mode')])).toEqual([]);
});
test('distinguishes multiline imports from an invocation on the same line as an import',async()=>{
  const plan=await makePlan();
  plan.snapshots.get(path).after="import {\n group\n} from './groups'; function View(){return group(items);}";
  await expect(generatePatch(plan,async()=>reply([{...addition,line:2,quote:'group'}]))).rejects.toThrow(/import/);
  const valid=await generatePatch(plan,async()=>reply([{...addition,line:3}]));
  expect(valid.report.changes).toHaveLength(1);
});

test('tracks an external parser by import binding and skips shadowed calls',()=>{
  const source="import {parse as read} from 'parser';\nfunction tree(x){return read(x)}\nfunction run(read){return read()}";
  expect(coverageCandidates(path,{before:'',after:source})).toEqual([
    {caller:'tree',target:'read',line:2,module:'parser'}
  ]);
});
test('rechecks stored rows without a new full review',async()=>{
  const plan=await makePlan();
  plan.repair=true;
  const request=jest.fn(async input=>{
    expect(input).toContain('Coverage 1');
    return JSON.stringify({review:false,line:2,quote:'group(items)',reason:'confirmed',edits:[addition]});
  });
  const result=await generatePatch(plan,request,null,undefined,undefined,true);
  expect(request).toHaveBeenCalledTimes(1);
  expect(result.report.files[0].review).toBe(false);
  expect(result.report.changes).toHaveLength(1);
});
test('corrects only unambiguous callers cited at the pinned target',()=>{
  const snapshot={after:'function merge(){}\nfunction publish(){\n  report();\n}'};
  expect(sourceOwner(snapshot,path,3,'merge')).toBe('publish');
  expect(sourceOwner(snapshot,path,3,'Publication step')).toBe('Publication step');
  const evidence={commitSha:target,path,line:3,quote:'report()'};
  const row={from:'merge',fromFile:path,sourceEvidence:evidence};
  const repairs=repairAttribution([row,{...row,lineage:{status:'historical'}},
    {...row,sourceEvidence:{...evidence,commitSha:base}}],{target,snapshots:new Map([[path,snapshot]])});
  expect(repairs).toHaveLength(1);
  expect(repairs[0].edit.cells[0]).toBe('publish');
});
test('writes a pinned scoped package description as plain text while blocking formulas',async()=>{
  const plan=await makePlan();
  plan.snapshots.get(path).after="import {group} from '@example/groups';\nfunction View(){return group(items);}";
  const request=description=>async()=>reply([{...addition,cells:{...addition.cells,7:description}}]);
  const result=await generatePatch(plan,request('@example/groups organizes items'));
  expect(result.report.changes[0].cells[7]).toBe('Package @example/groups organizes items');
  await expect(generatePatch(plan,request('@SUM(1)'))).rejects.toThrow(/formula/);
});

test('callee definitions never create self-calls and the previous caller requires a real invocation',()=>{
  const comparison={target,snapshots:new Map([[path,{after:'function save(){return 1;}\nfunction handle(){save();}'}]])};
  const original={from:'handle',to:'save',fromFile:path,toFile:path,traceId:'entry',fromDetails:'Save request',
    sourceEvidence:{path,line:1,quote:'return 1',commitSha:target,reason:'Match the enclosing source function.'}};
  expect(repairAttribution([original],comparison)).toEqual([]);
  const bad={...original,from:'save'},prior=new Map([['entry',original]]);
  expect(repairAttribution([bad],comparison,prior)[0].edit).toMatchObject({line:2,cells:{0:'handle'}});
  expect(repairAttribution([bad],comparison)).toEqual([]);
  comparison.snapshots.get(path).after='function save(){return 1;}\nfunction handle(){}';
  expect(repairAttribution([bad],comparison,prior)).toEqual([]);
});
