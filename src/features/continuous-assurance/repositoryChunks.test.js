import {chunkPolicy,reviewSections,expectedOutput} from './repositoryChunks';
import {preparePatch,generatePatch} from './repositoryPatch';
const make=(path,patch='',prior=[])=>({path,kind:'modified',patch,prior});
const code=Array.from({length:240},(_,i)=>i%20===0?'function f'+i+'() {':'  invoke('+i+');');
const patch=code.map((line,i)=>'+ :'+(i+1)+' '+line).join('\n');
const sample=make('src/a.js',patch,[[2,'f0','a','invoke','lib/api.js'],[3,'f220','b','invoke','lib/api.js']]);
const base='a'.repeat(40),target='b'.repeat(40);
test('larger changes are divided without losing lines or duplicating prior ownership',()=>{
 const sections=reviewSections(sample);
 expect(sections.length).toBeGreaterThan(1);
 expect(sections.map(f=>f.patch).join('\n')).toBe(patch);
 expect(sections.flatMap(f=>f.prior.map(r=>r[0])).sort()).toEqual([2,3]);
 expect(sections.every(f=>expectedOutput(f)<=2700)).toBe(true);
 expect(sections.every(f=>f.patch.startsWith('+ :'))).toBe(true);
});
test('direct calls outrank directory proximity and a path appears once per request',()=>{
 const queue=[sample,make('src/b.js'),make('lib/api.js'),make('lib/api.js')];
 queue[0]={...sample,patch:''};
 const batch=chunkPolicy().take(queue);
 expect(batch.map(f=>f.path)).toEqual(['src/a.js','lib/api.js','src/b.js']);
 expect(queue).toHaveLength(1);
});
test('reduces work on timeouts, then recovers gradually within limits',()=>{
 const policy=chunkPolicy();
 policy.observe({elapsed:120000,timeout:true});
 expect(policy.target).toBe(1500);
 expect(policy.concurrency).toBe(2);
 for(let i=0;i<20;i++)policy.observe({elapsed:5000,output:400});
 expect(policy.concurrency).toBe(4);
 expect(policy.target).toBe(3600);
 for(let i=0;i<20;i++)policy.observe({elapsed:120000,timeout:true});
 expect(policy.concurrency).toBe(1);
 expect(policy.target).toBe(1400);
});
test('all sections are required and cached independently, including review flags',async()=>{
 const plan=await preparePatch({rows:[],base,target,changes:[{path:'src/a.js',kind:'added'}],read:async()=>code.join('\n')});
 const progress=jest.fn(),store=new Map(),cache={read:k=>store.get(k),write:(k,v)=>store.set(k,v)};
 const request=jest.fn(async(input,signal,options)=>{
   expect(options.maxTokens).toBeGreaterThanOrEqual(2048);
   expect(options.maxTokens).toBeLessThanOrEqual(8192);
   const file=JSON.parse(input.split('\n').at(-1)).files[0];
   return JSON.stringify({files:[{path:file.path,reason:'inspected',review:file.patch.includes('invoke(239)')}],edits:[]});
 });
 const {report}=await generatePatch(plan,request,null,progress,cache);
 expect(report.files[0].review).toBe(true);
 expect(report.sections).toBeGreaterThan(1);
 expect(progress.mock.calls.filter(([done])=>done<report.sections).every(call=>call[3].verified===0)).toBe(true);
 expect(progress.mock.calls.at(-1)[3].verified).toBe(1);
 request.mockClear();
 await generatePatch(plan,request,null,progress,cache);
 expect(request).toHaveBeenCalledTimes(1);
});

test('a truncated single section splits, saves both halves and resumes without another request',async()=>{
 const plan=await preparePatch({rows:[],base,target,changes:[{path:'src/a.js',kind:'added'}],read:async()=>code.slice(0,20).join('\n')});
 const store=new Map(),cache={read:k=>store.get(k),write:(k,v)=>store.set(k,v)};
 const request=jest.fn().mockRejectedValueOnce(Object.assign(Error('truncated'),{code:'FUNCTIONAL_RESPONSE_TRUNCATED'}))
   .mockResolvedValue(JSON.stringify({files:[{path:'src/a.js',reason:'checked',review:false}],edits:[]}));
 const {report}=await generatePatch(plan,request,null,undefined,cache);
 expect(report.requests).toBe(3);
 expect(report.sections).toBe(2);
 expect((await generatePatch(plan,request,null,undefined,cache)).report.requests).toBe(0);
 expect(request).toHaveBeenCalledTimes(3);
});
test('a large patch crosses the single diff budget without dropping any lines',async()=>{
 const large=code.map(line=>line+' // '+'x'.repeat(230)).join('\n');
 const plan=await preparePatch({rows:[],base,target,changes:[{path:'src/a.js',kind:'added'}],read:async()=>large});
 const chunks=reviewSections(plan.files[0]);
 expect(chunks.length).toBeGreaterThan(1);
 expect(chunks.map(c=>c.patch).join('\n')).toBe(plan.files[0].patch);
});

test('separates provider queue delay from model response time',async()=>{
 const plan=await preparePatch({rows:[],base,target,changes:[{path:'src/a.js',kind:'added'}],read:async()=>'run()'});
 const progress=jest.fn();
 const request=async(input,signal,{onAttempt,onCapacityStatus})=>{
   onCapacityStatus('Waiting for capacity');
   onAttempt({queueMs:150000});
   return JSON.stringify({files:[{path:'src/a.js',reason:'checked',review:false}],edits:[]});
 };
 const result=await generatePatch(plan,request,null,progress);
 expect(result.report.timings[0].queueMs).toBe(150000);
 expect(progress.mock.calls.some(call=>call[3].queued===1&&call[3].capacityMessage)).toBe(true);
 expect(progress.mock.calls.at(-1)[3]).toMatchObject({active:0,queued:0,verified:1});
});

test('measured output adjusts grouping without changing section boundaries',()=>{
 const files=['a','b'].map(name=>make('src/'+name+'.js',patch.split('\n').slice(0,26).join('\n')));
 const policy=chunkPolicy();
 expect(policy.take([...files])).toHaveLength(2);
 policy.observe({elapsed:35000,estimate:1100,output:3300,relationships:8,measured:true});
 expect(policy.target).toEqual(3000);
 expect(policy.take([...files])).toHaveLength(1);
});

test('a single oversized line cannot recursively generate identical sections',()=>{
  expect(()=>reviewSections(make('src/a.js','+ :1 '+ 'a'.repeat(50000),[sample.prior[0]]))).toThrow('single review window');
});
