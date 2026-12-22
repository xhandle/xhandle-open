import {preparePatch,generatePatch} from './repositoryPatch';
const base='a'.repeat(40),target='b'.repeat(40);
const row=['open','src/a.js','opens','call','calls','save','src/b.js','saves','App','A','B','C','Needs Review','Function Call','Include','data'];
const rows=[row,[...row.slice(0,3),'retry',...row.slice(4)]];
const read=jest.fn();
beforeEach(()=>read.mockImplementation(async ref=>ref===base?'open()':'open(); save()'));
const setup=(paths=['src/a.js'])=>preparePatch({rows,base,target,read,changes:paths.map(path=>({path,kind:'modified'}))});
const edit={row:2,cells:{4:'saves after opening'},path:'src/a.js',line:1,quote:'save()',why:'save added'};
const reply=edits=>JSON.stringify({files:[{path:'src/a.js',reason:'updated',review:false}],edits});

test('filters irrelevant files before reading, preserves omitted relationships',async()=>{
  read.mockClear();
  const plan=await setup(['src/a.js','src/a.test.js','src/setupTests.js','docs/notes.md','output/a.js','.env','package-lock.json','tools/diagnostics/a.js']);
  expect(read).toHaveBeenCalledTimes(2);
  const result=await generatePatch(plan,async()=>reply([edit]));
  expect(result.rows[0][4]).toBe(edit.cells[4]);
  expect(result.rows[1]).toEqual(rows[1]);
  expect(result.report.files).toHaveLength(8);
});
test('batches related files, repairs missing coverage once',async()=>{
  const request=jest.fn().mockResolvedValueOnce(reply([])).mockResolvedValue(JSON.stringify({files:['b'].map(x=>({path:'src/'+x+'.js',reason:'ok',review:false})),edits:[]}));
  const result=await generatePatch(await setup(['src/a.js','src/b.js']),request);
  expect(result.report).toMatchObject({groups:1,requests:2});
});
test.each([[{...edit,line:3,quote:"absent()"}],[{...edit,row:88}],[edit,edit],[{...edit,cells:{3:'retry'}}],[{...edit,cells:{6:'src/b.test.js'}}]])('rejects invalid evidence or collisions %#',async (...edits)=>{
  await expect(generatePatch(await setup(),async()=>reply(edits))).rejects.toThrow();
});
test('appends a complete new relationship',async()=>{
  const cells={...row,3:'notify'};
  const result=await generatePatch(await setup(),async()=>reply([{...edit,row:0,cells}]));
  expect(result.rows[2][3]).toBe('notify');
});
test('includes lifecycle-linked build work while deferring unrelated scripts',async()=>{
  const changes=['package.json','scripts/build.cjs','scripts/scratch.js'].map(path=>({path,kind:'added'}));
  const p=await preparePatch({rows,base,target,changes,read:async(_,path)=>path==='package.json'?JSON.stringify({scripts:{prebuild:'node scripts/build.cjs'}}):'run()'});
  expect(p.files.map(f=>f.path)).toEqual(['package.json','scripts/build.cjs']);
  expect(p.ledger[2].reason).toMatch(/review/);
});

test('excludes presentation-only styles even on added files',async()=>{
  const p=await preparePatch({rows,base,target,changes:[{kind:'added',path:'src/card.css',afterMode:'100644',afterEntryKind:'file'}],read:async()=>'.card {color:red}'});
  expect(p.files).toHaveLength(0);
});
test('uses call sites for unchanged callers without diffing the entire file',async()=>{
  const large='// unrelated\n'.repeat(9000)+'open(); save()';
  const p=await preparePatch({rows,base,target,changes:[{path:'src/a.js',kind:'modified',dependencyOnly:true,impacted:true},
    {path:'src/b.js',kind:'modified'}],read:async(ref,path)=>path==='src/a.js'?large:ref===base?'save()':'save(data)'});
  expect(p.files[0].patch).toContain('9001:9001 open(); save()');
  expect(p.files[0].patch.length).toBeLessThan(100);
  expect(JSON.stringify(p.files[0].targetChanges)).toContain('save(data)');
});
test('keeps saved external callers as boundary evidence without fetching absent paths',async()=>{
 const p=await preparePatch({rows,base,target,changes:[{path:'src/a.js',kind:'modified',dependencyOnly:true,boundaryOnly:true},
   {path:'src/b.js',kind:'modified'}],read});
 expect(read.mock.calls.map(call=>call[1])).toEqual(['src/b.js','src/b.js']);
 expect(p.files[0].kind).toBe('saved boundary');
 expect(p.files[0].targetChanges).toHaveLength(2);
});

test('repairs only the rejected file and identifies the exact blank field',async()=>{
 const plan=await setup(['src/a.js','src/b.js']);
 const good={path:'src/b.js',review:false,reason:'unchanged'};
 const broken=JSON.parse(reply([{...edit,cells:{4:''}}]));
 broken.files.push(good);
 const request=jest.fn().mockResolvedValueOnce(JSON.stringify(broken)).mockResolvedValueOnce(reply([edit]));
 const result=await generatePatch(plan,request);
 expect(result.report.changes).toHaveLength(1);
 expect(request.mock.calls[1][0]).toContain('4 Control Action Details is empty');
 expect(request.mock.calls[1][0]).not.toContain('"path":"src/b.js"');
});
test('resumes validated files on retry and never accepts formula cells',async()=>{
 const plan=await setup(['src/a.js','src/b.js']);
 const store=new Map(),cache={read:key=>store.get(key),write:(key,data)=>store.set(key,data)};
 const broken=JSON.parse(reply([{...edit,cells:{4:'=1+2'}}]));
 broken.files.push({path:'src/b.js',review:false,reason:'unchanged'});
 await expect(generatePatch(plan,async()=>store.size?reply(broken.edits):JSON.stringify(broken),null,undefined,cache)).rejects.toThrow('formula marker');
 const request=jest.fn().mockResolvedValue(reply([edit]));
 const result=await generatePatch(plan,request,null,undefined,cache);
 expect(result.report.requests).toBe(1);
 expect(request.mock.calls[0][0]).not.toContain('"path":"src/b.js"');
});
test('normalizes optional unknown classification without inventing functional content',async()=>{
 const cells={...row,3:'approve',12:'',14:null};
 const result=await generatePatch(await setup(),async()=>reply([{...edit,row:0,cells}]));
 expect(result.rows[2][14]).toBe('Needs Review');
 expect(result.rows[2][12]).toBe('Needs Review');
});

test('reports validation reason and actual verified file count during recovery',async()=>{
 const progress=jest.fn();
 const request=jest.fn().mockResolvedValueOnce(reply([{...edit,cells:{4:''}}]))
   .mockResolvedValueOnce('```json\n'+reply([edit])+'\n```');
 await generatePatch(await setup(),request,null,progress);
 expect(progress.mock.calls.find(call=>call[3].retries===1)[3]).toMatchObject({verified:0,retries:1,lastIssue:expect.stringContaining('4 Control Action Details')});
 expect(progress.mock.calls.at(-1)[3]).toMatchObject({verified:1,retries:1,failed:0});
});

test('subdivides a timed out request and verifies both halves',async()=>{
 const plan=await setup(['src/a.js','src/b.js']);
 const timeout=Object.assign(Error('Timed out'),{code:'FUNCTIONAL_REQUEST_TIMEOUT'});
 const request=jest.fn().mockRejectedValueOnce(timeout).mockResolvedValueOnce(reply([edit]))
   .mockResolvedValueOnce(JSON.stringify({files:[{path:'src/b.js',reason:'unchanged',review:false}],edits:[]}));
 const {report}=await generatePatch(plan,request);
 expect(report.requests).toBe(3);
 expect(report.changes).toHaveLength(1);
 expect(request.mock.calls[1][0]).not.toContain('"path":"src/b.js"');
 expect(request.mock.calls[2][0]).not.toContain('"path":"src/a.js"');
});
test('repeated timeouts fail closed after three attempts',async()=>{
 const timeout=Object.assign(Error('Timed out'),{code:'FUNCTIONAL_REQUEST_TIMEOUT'});
 const request=jest.fn().mockRejectedValue(timeout);
 await expect(generatePatch(await setup(),request)).rejects.toThrow('Timed out');
 expect(request).toHaveBeenCalledTimes(3);
});

test('uses a unique quote outside the selected section but enforces caller ownership',async()=>{
 const plan=await setup();
 plan.files[0].section='L';
 plan.files[0].patch='+ :1 open()';
 plan.snapshots.get(edit.path).after='open()\nsave()';
 const {report}=await generatePatch(plan,async()=>reply([{...edit,line:100}]));
 expect(report.changes[0].line).toBe(2);
 expect(report.requests).toBe(1);
 const wrong={...edit,row:999,line:2};
 await expect(generatePatch(plan,async()=>reply([wrong]))).rejects.toThrow('row ID');
});

test('never guesses a corrected line when two lines contain the quote',async()=>{
 const plan=await setup();
 plan.snapshots.get(edit.path).after='open()\nsave()\nsave()';
 await expect(generatePatch(plan,async()=>reply([edit]))).rejects.toThrow('invalid source citation');
});

test('repairs only a bad edit and keeps the valid sibling after restarting',async()=>{
 const plan=await setup();
 const store=new Map(),cache={read:key=>store.get(key),write:(key,value)=>store.set(key,value)};
 const good={...edit,cells:{4:'preserved sibling'}};
 const bad={...edit,row:3,cells:{4:'bad citation'},quote:'absent()'};
 const request=jest.fn().mockResolvedValueOnce(reply([good,bad])).mockResolvedValue(reply([bad]));
 await expect(generatePatch(plan,request,null,undefined,cache)).rejects.toThrow('invalid source citation');
 expect(request.mock.calls[1][0]).toContain('bad citation');
 expect(request.mock.calls[1][0]).not.toContain('preserved sibling');
 const repair=jest.fn().mockResolvedValue(reply([{...edit,row:3,cells:{4:'corrected'}}]));
 const result=await generatePatch(plan,repair,null,undefined,cache);
 expect(repair).toHaveBeenCalledTimes(1);
 expect(repair.mock.calls[0][0]).not.toContain('preserved sibling');
 expect(result.rows.map(r=>r[4])).toEqual(['preserved sibling','corrected']);
 const resumed=await generatePatch(plan,repair,null,undefined,cache);
 expect(resumed.report).toMatchObject({restored:1,requests:0});
});

test('a repair cannot discard a failed edit or switch a valid row ID',async()=>{
 const plan=await setup();
 const request=jest.fn().mockResolvedValueOnce(reply([{...edit,quote:'absent()'}]))
   .mockResolvedValueOnce(reply([])).mockResolvedValueOnce(reply([{...edit,row:3}]));
 await expect(generatePatch(plan,request)).rejects.toThrow('changed the saved row ID');
});

test.each([true,false])('compact additions inherit only unanimous caller allocation (agreement %s)',async agree=>{
  const plan=await setup();
  plan.rows=plan.rows.map(r=>[...r]);
  if(!agree)plan.rows[1][10]='Other';
  const compact=JSON.stringify({files:[[0,false,'updated']],edits:[[0,0,1,'save()',
    {0:'open',2:'opens',3:'notify',4:'calls',5:'save',6:'src/b.js',7:'saves',13:'Function Call'}]]});
  const result=await generatePatch(plan,async(input,signal,options)=>{
    expect(input).not.toContain('all 16 fields');
    expect(options.maxTokens).toBe(6144);
    options.onAttempt({queueMs:2});
    options.onAttempt({queueMs:3});
    options.onUsage({output_tokens:108});
    return compact;
  });
  expect(result.rows[2].slice(8,15)).toEqual(['App','A',agree?'B':'Needs Review',agree?'C':'Needs Review','Needs Review','Function Call','Needs Review']);
  expect(result.report.failures.transport).toBe(1);
  expect(result.report.timings[0]).toMatchObject({output:108,measured:true,relationships:1});
  expect(compact.length).toBeLessThan(reply([{...edit,row:0,cells:{...row,3:'notify'}}]).length);
});
test('counts a failed batch separately from reissued sections',async()=>{
  const request=jest.fn().mockRejectedValueOnce(Object.assign(Error('too long'),{code:'FUNCTIONAL_RESPONSE_TRUNCATED'}))
    .mockResolvedValue(JSON.stringify({files:[[0,false,'checked']],edits:[]}));
  const {report}=await generatePatch(await setup(['src/a.js','src/b.js']),request);
  expect(report.failures).toEqual({truncated:1,timeout:0,transport:0,validation:0});
  expect(report.retries).toBe(2);
  expect(request.mock.calls[1][2].maxTokens).toBe(8192);
});

test.each(['same','combine','conflict'])('reconciles overlapping sections before appending (%s)',async mode=>{
  const plan=await setup();
  plan.files[0].patch=Array.from({length:80},(_,i)=>'+ :'+(i+1)+' save()').join('\n');
  const result=await generatePatch(plan,async input=>{
    if(input.startsWith('Reconcile'))return JSON.stringify({review:mode==='conflict',details:'both effects'});
    const file=JSON.parse(input.split('\n').at(-1)).files[0];
    return reply([{...edit,row:0,cells:{...row,3:'notify',4:mode==='same'?'notify':file.section}}]);
  });
  expect(result.report.sections).toBe(2);
  expect(result.report.files[0].review).toBe(mode==='conflict');
  expect(result.rows.length).toBe(mode==='conflict'?2:3);
  if(mode==='combine'){
    expect(result.rows[2][4]).toBe('both effects');
    expect(result.report.changes[0].citations).toHaveLength(2);
  }
  if(mode==='same')expect(result.report.requests).toBe(2);
});
test('a new discovery already owned by another section retains the saved ID',async()=>{
  const plan=await setup();
  plan.files[0].prior=[];
  const result=await generatePatch(plan,async input=>input.startsWith('Reconcile')?
    JSON.stringify({review:false,details:'updated behavior'}):reply([{...edit,row:0,cells:{...row,4:'new'}}]));
  expect(result.rows).toHaveLength(2);
  expect(result.report.changes[0]).toMatchObject({row:2,operation:'UPDATE',cells:{4:'updated behavior'}});
});

test.each(['valid','missing','conflict','unresolved'])('context review requires evidence and preserves proposals %s',async mode=>{
  const plan=await setup();
  const request=jest.fn(async input=>{
    if(!input.startsWith('Resolve only'))return JSON.stringify({files:[[0,true,'missing context']],edits:[edit]});
    expect(input).toContain('1 open(); save()');
    return JSON.stringify({review:mode==='unresolved',reason:'confirmed call',line:1,quote:mode==='missing'?'bogus':'save()',
      edits:mode==='conflict'?[edit]:[]});
  });
  const store=new Map(),cache={read:key=>store.get(key),write:(key,value)=>store.set(key,value)};
  const progress=jest.fn();
  const result=await generatePatch(plan,request,null,progress,cache,true);
  expect(result.report.files[0].review).toBe(mode!=='valid');
  if(mode==='unresolved')expect(result.report.files[0].reason).toBe('confirmed call');
  expect(result.report.changes).toHaveLength(1);
  expect(progress.mock.calls.at(-1)[3].pendingReview).toBe(mode==='valid'?0:1);
  if(mode==='valid'){
    expect(result.report.files[0].resolution.quote).toBe('save()');
    const replay=await generatePatch(plan,request,null,progress,cache,true);
    expect(replay.report.requests).toBe(0);
  }
});

test.each(['amend','withdraw','bad evidence'])('context review may only correct drafts with evidence %s',async mode=>{
  const plan=await setup();
  const request=async input=>input.startsWith('Resolve only')?
    JSON.stringify({review:false,reason:'verified',line:1,quote:'save()',edits:[],corrections:[{
      index:0,why:'verified condition',line:1,quote:mode==='bad evidence'?'missing()':'save()',withdraw:mode==='withdraw',cells:{4:'corrected'}}]}):
    JSON.stringify({files:[[0,true,'missing binding']],edits:[edit]});
  const result=await generatePatch(plan,request,null,undefined,undefined,true);
  expect(result.report.files[0].review).toBe(mode==='bad evidence');
  expect(result.rows).toHaveLength(2);
  expect(result.rows[0][4]).toBe(mode==='withdraw'?row[4]:mode==='amend'?'corrected':edit.cells[4]);
});

test.each(['missing','symlink','submodule','file'])('checks changed endpoints against the pinned tree (%s)',async kind=>{
  const plan=await setup();
  const path='src/endpoint.js';
  plan.inventory=new Map(kind==='missing'?[]:[[path,{entryKind:kind}]]);
  const request=async()=>reply([{...edit,cells:{6:path}}]);
  const result=await generatePatch(plan,request);
  expect(result.report.files[0].review).toBe(kind!=='file');
  expect(result.rows[0][6]).toBe(kind==='file'?path:row[6]);
});
test('rejects missing added endpoints but keeps unchanged boundary labels on revisions',async()=>{
  const plan=await setup();
  plan.inventory=new Map();
  const addition={...edit,row:0,cells:{...row,3:'notify',6:'src/absent.js'}};
  const result=await generatePatch(plan,async()=>reply([addition]));
  expect(result.report.files[0].review).toBe(true);
  expect(result.report.changes).toHaveLength(0);
  expect((await generatePatch(plan,async()=>reply([edit]))).report.changes).toHaveLength(1);
});

test.each(['FUNCTIONAL_REQUEST_TIMEOUT','FUNCTIONAL_RESPONSE_TRUNCATED','invalid'])('reports follow-up failure %s',async code=>{
  const plan=await setup();
  const result=await generatePatch(plan,async input=>{
    if(!input.startsWith('Resolve only'))return JSON.stringify({files:[[0,true,'initial question']],edits:[]});
    if(code==='invalid')return '{';
    throw Object.assign(Error('provider stopped'),{code});
  },null,undefined,undefined,true);
  expect(result.report.files[0]).toMatchObject({review:true,reason:expect.stringMatching(/^Context review/)});
});
test('compact follow-up edits still require pinned evidence',async()=>{
  const plan=await setup();
  const result=await generatePatch(plan,async input=>input.startsWith('Resolve only')?
    JSON.stringify({review:false,reason:'confirmed',line:1,quote:'save()',edits:[[2,1,'save()',{4:'ready'}]]}):
    JSON.stringify({files:[[0,true,'unknown']],edits:[]}),null,undefined,undefined,true);
  expect(result.rows[0][4]).toBe('ready');
});

test.each([true,false])('splits a truncated context review and requires every answer (%s)',async resolved=>{
  const plan=await setup();
  plan.files[0].patch=Array.from({length:80},(_,i)=>'+ :'+(i+1)+' save()').join('\n');
  let followups=0;
  const request=async input=>{
    if(!input.startsWith('Resolve only'))return JSON.stringify({files:[[0,true,'missing binding']],edits:[]});
    if(++followups===1)throw Object.assign(Error('capacity'),{code:'FUNCTIONAL_RESPONSE_TRUNCATED'});
    expect(input).toContain('Other sections are read-only');
    if(followups===3)expect(input).toContain('verified change');
    return JSON.stringify({review:followups===3&&!resolved,reason:'checked',line:1,quote:'save()',
      edits:followups===2?[[2,1,'save()',{4:'verified change'}]]:[]});
  };
  const result=await generatePatch(plan,request,null,undefined,undefined,true);
  expect(followups).toBe(3);
  expect(result.report.files[0].review).toBe(!resolved);
  expect(result.report.changes.length).toBe(resolved?1:0);
});
