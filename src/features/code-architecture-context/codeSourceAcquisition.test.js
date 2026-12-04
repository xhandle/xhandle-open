import { webcrypto } from 'crypto';
import { TextEncoder, TextDecoder } from 'util';
import { resolveGitHubRevision, listGitHubSnapshot, readGitHubSnapshotFile, gitBlobDigest } from './codeSourceAcquisition';
beforeAll(() => { global.crypto = webcrypto; global.TextEncoder = TextEncoder; global.TextDecoder = TextDecoder; });
afterEach(() => jest.restoreAllMocks());
const revision = 'a'.repeat(40);
it('decodes Unicode bytes identically and verifies the listed Git blob', async () => {
  const content = 'def café():\n    return "车辆"\n';
  const sha = await gitBlobDigest(new TextEncoder().encode(content));
  global.fetch = jest.fn(async () => ({ok:true,json:async()=>({encoding:'base64',content:Buffer.from(content).toString('base64')}),arrayBuffer:async()=>new TextEncoder().encode(content).buffer}));
  expect((await readGitHubSnapshotFile({owner:'o',repo:'r',ref:revision,sha,path:'a.py'})).content).toBe(content);
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('fails a requested ref without substituting another branch', async () => {
  global.fetch = jest.fn(async () => ({ok:false,status:404}));
  await expect(resolveGitHubRevision('o','r',null,'feature')).rejects.toThrow('selected revision was not changed');
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('rejects truncated inventories and mutable read refs', async () => {
  global.fetch = jest.fn(async () => ({ok:true,json:async()=>({truncated:true,tree:[]})}));
  await expect(listGitHubSnapshot('o','r',null,revision)).rejects.toThrow('incomplete file tree');
  await expect(readGitHubSnapshotFile({ref:'main'})).rejects.toThrow('immutable');
});
it('keeps every fallback pinned and rejects mismatched bytes', async () => {
  global.fetch = jest.fn(async url => url.includes('raw.githubusercontent') ? {ok:true,arrayBuffer:async()=>new TextEncoder().encode('bad').buffer} : {ok:true,json:async()=>({encoding:'base64',content:Buffer.from('bad').toString('base64')})});
  await expect(readGitHubSnapshotFile({owner:'o',repo:'r',ref:revision,sha:'b'.repeat(40),path:'a.py'})).rejects.toThrow('does not match');
  expect(fetch.mock.calls.every(([url])=>!url.includes('/main/')&&!url.includes('/master/'))).toBe(true);
});
it('preserves exact case and entry kinds with deterministic path order', async () => {
  global.fetch = jest.fn(async()=>({ok:true,json:async()=>({tree:[{path:'a.py',type:'blob',mode:'120000'},{path:'A.py',type:'blob',mode:'100644'}]})}));
  const rows=await listGitHubSnapshot('o','r',null,revision);
  expect(rows.map(r=>r.path)).toEqual(['A.py','a.py']); expect(rows[1].entryKind).toBe('symlink');
});

it('converges fresh native-folder, FileList and GitHub blob/Contents/raw inputs with Unicode bytes', async()=>{
 const {registerLocalFolder,createLocalSourceProvider}=require('./localCodeSource');
 const {pythonRelationshipInventory,completeSupportedRelationships}=require('./codeRelationshipEvidence');
 const {classifyCodeArchitectureHazardEligibility}=require('../code-architecture-hazard-analysis/codeArchitectureHazardEligibility');
 const content='def validate_command():\n    text = "车辆 café"\ndef control_motion():\n    validate_command()\n';
 const bytes=new TextEncoder().encode(content),sha=await gitBlobDigest(bytes);
 const file={name:'Control.py',webkitRelativePath:'fixture/Control.py',size:bytes.length,arrayBuffer:async()=>bytes.buffer};
 const native={name:'fixture',async *entries(){yield ['Control.py',{kind:'file',getFile:async()=>file}];}};
 const results=[];
 for(const source of [registerLocalFolder({files:[file],sourceId:'file-test'}),registerLocalFolder({handle:native,sourceId:'native-test',rememberHandle:false})]) {
  for(let repeat=0;repeat<2;repeat++) {
   const provider=await createLocalSourceProvider(source);
   results.push(await provider.readText({path:'Control.py'}));
  }
 }
 for(const mode of ['blobs','contents','raw.githubusercontent']) {
  for(let repeat=0;repeat<2;repeat++) {
   global.fetch=jest.fn(async url=>!url.includes(mode)?{ok:false,status:503}:{ok:true,json:async()=>({encoding:'base64',content:Buffer.from(bytes).toString('base64')}),arrayBuffer:async()=>bytes.buffer});
   results.push(await readGitHubSnapshotFile({owner:'o',repo:'r',ref:revision,sha,path:'Control.py'}));
  }
 }
 const facts=read=>completeSupportedRelationships([],pythonRelationshipInventory('Control.py',read.content)).map(row=>({id:row.canonicalRelationshipId,assessment:classifyCodeArchitectureHazardEligibility(row)}));
 for(const read of results) {
  expect(read.contentDigest).toBe(results[0].contentDigest);expect(read.textDigest).toBe(results[0].textDigest);expect(read.decoding).toBe(results[0].decoding);
  expect(facts(read)).toEqual(facts(results[0]));expect(facts(read)).toHaveLength(1);expect(facts(read)[0].assessment.hazardAnalysisEligibility).toBe('Include');
 }
});

it('completes a truncated inventory by walking pinned subtrees', async () => {
 const subtree='b'.repeat(40);
 global.fetch=jest.fn(async url=>({ok:true,json:async()=>url.includes('recursive')?{truncated:true,tree:[]}:
  url.endsWith(subtree)?{tree:[{path:'large.py',sha:'c'.repeat(40),type:'blob',mode:'100644',size:900000}]}:
  {tree:[{path:'src',sha:subtree,type:'tree'}]}}));
 expect((await listGitHubSnapshot('o','r',null,revision)).map(f=>f.path)).toEqual(['src/large.py']);
 expect(fetch.mock.calls.map(([url])=>url)).toEqual([
  `https://api.github.com/repos/o/r/git/trees/${revision}?recursive=1`,
  `https://api.github.com/repos/o/r/git/trees/${revision}`,
  `https://api.github.com/repos/o/r/git/trees/${subtree}`]);
});
it('retains large Unicode GitHub files including the final function', async () => {
 const content='# café 车辆\n'.repeat(50000)+'def last(): return endpoint()\n';
 const sha=await gitBlobDigest(new TextEncoder().encode(content));
 global.fetch=jest.fn(async()=>({ok:true,json:async()=>({encoding:'base64',content:Buffer.from(content).toString('base64')}),arrayBuffer:async()=>new TextEncoder().encode(content).buffer}));
 expect((await readGitHubSnapshotFile({owner:'o',repo:'r',ref:revision,sha,path:'large.py'})).content).toBe(content);
});

it('waits past the normal timeout, then retries the same pinned private blob without falling back', async () => {
 const content='def pinned(): return command()\n';
 const sha=await gitBlobDigest(new TextEncoder().encode(content));
 jest.useFakeTimers('modern');jest.setSystemTime(new Date('2026-11-20T12:00:00Z'));
 const reset=Date.now()/1000+300,onProgress=jest.fn();
 global.fetch=jest.fn().mockResolvedValueOnce({ok:false,status:403,headers:{get:name=>({'x-ratelimit-remaining':'0','x-ratelimit-reset':String(reset)})[name]??null}})
  .mockResolvedValue({ok:true,status:200,json:async()=>({encoding:'base64',content:Buffer.from(content).toString('base64')})});
 try {
  const pending=readGitHubSnapshotFile({owner:'private',repo:'fixture',token:'private-blob-resume',preferRaw:false,ref:revision,sha,path:'pinned.py',onProgress});
  for(let i=0;i<30;i++)await Promise.resolve();
  expect(fetch).toHaveBeenCalledTimes(1);expect(onProgress.mock.calls[0][0].phase).toBe('github-rate-limit');
  for(let second=0;second<300;second+=30){jest.advanceTimersByTime(30000);for(let i=0;i<30;i++)await Promise.resolve();}
  expect(fetch).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(1000);
  expect((await pending).content).toBe(content);
  expect(fetch.mock.calls.map(([url])=>url)).toEqual(Array(2).fill(`https://api.github.com/repos/private/fixture/git/blobs/${sha}`));
  expect(onProgress.mock.calls.at(-1)[0].phase).toBe('github-rate-limit-resumed');
 }finally{jest.useRealTimers();}
});

it('cancelling a rate-limit pause never tries Contents or raw fallback', async () => {
 const controller=new AbortController();
 global.fetch=jest.fn(async()=>({ok:false,status:403,headers:{get:name=>({'x-ratelimit-remaining':'0','x-ratelimit-reset':String(Date.now()/1000+3600)})[name]??null}}));
 await expect(readGitHubSnapshotFile({owner:'private',repo:'fixture',token:'private-blob-cancel',preferRaw:false,ref:revision,sha:'b'.repeat(40),path:'pinned.py',signal:controller.signal,
  onProgress:progress=>{if(progress.phase==='github-rate-limit')controller.abort();},
 })).rejects.toThrow(/cancelled/);
 expect(fetch).toHaveBeenCalledTimes(1);
});

it('bounded consumers reject oversized metadata without downloading a raw fallback',async()=>{
 global.fetch=jest.fn(async()=>({ok:true,json:async()=>({size:1024,encoding:'none',content:''})}));
 await expect(readGitHubSnapshotFile({owner:'example',repo:'control',ref:revision,path:'large.txt',maxBytes:32,preferRaw:false})).rejects.toMatchObject({code:'SOURCE_FILE_TOO_LARGE'});
 expect(fetch).toHaveBeenCalledTimes(1);
});

it('a raw streaming fallback stops at the byte limit and cancels its reader',async()=>{
 const cancel=jest.fn(async()=>{}),releaseLock=jest.fn(),read=jest.fn().mockResolvedValueOnce({done:false,value:new Uint8Array(20)}).mockResolvedValueOnce({done:false,value:new Uint8Array(20)});
 global.fetch=jest.fn(async url=>url.includes('raw.githubusercontent')?{ok:true,body:{getReader:()=>({read,cancel,releaseLock})},headers:{get:()=>null}}:{ok:true,json:async()=>({encoding:'none',content:''})});
 await expect(readGitHubSnapshotFile({owner:'example',repo:'control',ref:revision,path:'large.txt',maxBytes:32,preferRaw:false})).rejects.toMatchObject({code:'SOURCE_FILE_TOO_LARGE'});
 expect(read).toHaveBeenCalledTimes(2);expect(cancel).toHaveBeenCalledTimes(1);expect(releaseLock).toHaveBeenCalledTimes(1);
});

it('bounds a content API response before JSON parsing or base64 decoding',async()=>{
 const cancel=jest.fn(async()=>{}),releaseLock=jest.fn();
 const read=jest.fn().mockResolvedValueOnce({done:false,value:new Uint8Array(9000)});
 global.fetch=jest.fn(async()=>({ok:true,headers:{get:()=>null},body:{getReader:()=>({read,cancel,releaseLock})}}));
 await expect(readGitHubSnapshotFile({owner:'example',repo:'control',ref:revision,path:'large.txt',maxBytes:32,preferRaw:false})).rejects.toMatchObject({code:'SOURCE_FILE_TOO_LARGE'});
 expect(fetch).toHaveBeenCalledTimes(1);expect(cancel).toHaveBeenCalledTimes(1);
});

it('reads 6000 pinned public files without spending a REST request or sending credentials to the raw host',async()=>{
 const bytes=new TextEncoder().encode('def control(): return command()\n'),sha=await gitBlobDigest(bytes);
 global.fetch=jest.fn(async(url,options)=>{
  expect(url).toMatch(/^https:\/\/raw\.githubusercontent\.com\/example\/large\//);
  expect(options.headers?.Authorization).toBeUndefined();
  return {ok:true,arrayBuffer:async()=>bytes.buffer};
 });
 for(let i=0;i<6000;i++)expect((await readGitHubSnapshotFile({owner:'example',repo:'large',token:'synthetic-token',ref:revision,sha,path:`src/file-${i}.py`})).ok).toBe(true);
 expect(fetch).toHaveBeenCalledTimes(6000);
},15000);

it('private raw misses fall back to the authenticated pinned blob without exposing its token',async()=>{
 const bytes=new TextEncoder().encode('private synthetic source'),sha=await gitBlobDigest(bytes);
 global.fetch=jest.fn(async(url,options)=>{
  if(url.includes('raw.githubusercontent')){expect(options.headers?.Authorization).toBeUndefined();return {ok:false,status:404};}
  expect(options.headers.Authorization).toBe('Bearer synthetic-private');
  return {ok:true,json:async()=>({encoding:'base64',content:Buffer.from(bytes).toString('base64')})};
 });
 expect((await readGitHubSnapshotFile({owner:'example',repo:'private',token:'synthetic-private',ref:revision,sha,path:'control.py'})).content).toBe('private synthetic source');
 expect(fetch).toHaveBeenCalledTimes(2);
 await readGitHubSnapshotFile({owner:'example',repo:'private',token:'synthetic-private',ref:revision,sha,path:'second.py'});
 expect(fetch).toHaveBeenCalledTimes(3);
 expect(fetch.mock.calls.filter(([url])=>url.includes('raw.githubusercontent'))).toHaveLength(1);
});

it('conditionally resolves branch heads and isolates cached evidence by credential',async()=>{
 global.fetch=jest.fn().mockResolvedValueOnce({ok:true,status:200,headers:{get:n=>n==='etag'?'"head-v1"':null},json:async()=>({sha:revision})})
  .mockResolvedValueOnce({ok:false,status:304})
  .mockResolvedValueOnce({ok:false,status:404});
 expect(await resolveGitHubRevision('example','conditional','synthetic-a','main')).toBe(revision);
 expect(await resolveGitHubRevision('example','conditional','synthetic-a','main')).toBe(revision);
 expect(fetch.mock.calls[1][1].headers['If-None-Match']).toBe('"head-v1"');
 await expect(resolveGitHubRevision('example','conditional','synthetic-b','main')).rejects.toThrow('404');
 expect(fetch.mock.calls[2][1].headers['If-None-Match']).toBeUndefined();
});
