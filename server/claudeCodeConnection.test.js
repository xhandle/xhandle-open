const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process');
const {createClaudeCodeConnection,connectionEnvironment,localConnectionRequest,createClaudeCodeConnectionRouter}=require('./claudeCodeConnection');
const fixture=path.join(__dirname,'__fixtures__/claudeCodeConnection.cjs');
async function setup(mode){const home=await fs.mkdtemp(path.join(os.tmpdir(),'xhandle-connection-test-'));await fs.writeFile(home+'/fixture-mode',mode);return {home,dispose:()=>fs.rm(home,{recursive:true,force:true})};}
function runtime(home,options={}){const starts=[],children=[];return {starts,children,value:createClaudeCodeConnection({env:{HOME:home,PATH:process.env.PATH,ANTHROPIC_API_KEY:'SYNTHETIC_PRIVATE_API_KEY',OPENAI_API_KEY:'SYNTHETIC_PRIVATE_API_KEY',NODE_OPTIONS:'--require=untrusted'},executable:process.execPath,spawnImpl:(file,args,opts)=>{starts.push({args,opts});const child=spawn(process.execPath,[fixture,...args],opts);children.push(child);return child;},...options})};}
test('readiness reports only installed/sign-in state and version, with no API credentials or project context',async()=>{
 const f=await setup('ready');try{const r=runtime(f.home),status=await r.value.status();assert.deepEqual(status,{state:'ready',ready:true,version:'2.1.326'});assert.doesNotMatch(JSON.stringify(status),/PRIVATE|email|accessToken/);assert.deepEqual(r.starts.map(s=>s.args),[['--version'],['auth','status','--json']]);for(const start of r.starts){assert.equal(start.opts.shell,false);await assert.rejects(fs.stat(start.opts.cwd),{code:'ENOENT'});}
 await r.value.status();assert.equal(r.starts.length,2);await r.value.status({refresh:true});assert.equal(r.starts.length,4);
 }finally{await f.dispose();}
});
test('missing installation and logged-out/malformed/oversized probes are explicit and sanitized',async()=>{
 const missing=createClaudeCodeConnection({executable:'/nonexistent/synthetic-claude'});assert.deepEqual(await missing.status(),{state:'not_installed',ready:false});
 for(const [mode,state] of [['logged-out','authentication_required'],['malformed','incompatible'],['oversized','unavailable']]){const f=await setup(mode);try{const result=await runtime(f.home).value.status();assert.equal(result.state,state);assert.equal(result.ready,false);assert.doesNotMatch(JSON.stringify(result),/PRIVATE|example.invalid/);}finally{await f.dispose();}}
});
test('timed-out probes are terminated and concurrent checks share one probe',async()=>{
 const f=await setup('timeout');try{const r=runtime(f.home,{timeoutMs:500});const result=await Promise.all([r.value.status(),r.value.status()]);assert.equal(result[0].state,'unavailable');assert.equal(result[0].reason,'timeout');assert.equal(r.starts.length,2);await new Promise(resolve=>setTimeout(resolve,50));assert.ok(r.children.every(c=>c.exitCode!==null||c.signalCode));}finally{await f.dispose();}
});
test('local guard rejects remote callers, foreign origins and DNS rebinding hosts',()=>{
 const request=(address='127.0.0.1',origin='http://localhost:3000',host='127.0.0.1:5001')=>({socket:{remoteAddress:address},headers:{host},get:()=>origin});
 assert.equal(localConnectionRequest(request()),true);assert.equal(localConnectionRequest(request('::1','xhandle://app','[::1]:5001')),true);
 assert.equal(localConnectionRequest(request('192.0.2.1')),false);assert.equal(localConnectionRequest(request('127.0.0.1','https://foreign.invalid')),false);assert.equal(localConnectionRequest(request('127.0.0.1',null,'foreign.invalid')),false);
 assert.deepEqual(connectionEnvironment({HOME:'/synthetic',PATH:'/bin',ANTHROPIC_API_KEY:'private',NODE_OPTIONS:'private'}),{PATH:'/bin',HOME:'/synthetic'});
});
test('router checks local access before probing and disables caching',async()=>{
 const express=require('express'),app=express();let calls=0;app.use('/api/claude-code',createClaudeCodeConnectionRouter({connection:{status:async()=>{calls++;return {state:'ready',ready:true,version:'2.1.326'};}}}));const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{const url=`http://127.0.0.1:${server.address().port}/api/claude-code/status`;
 const denied=await fetch(url,{headers:{Origin:'https://foreign.invalid'}});assert.equal(denied.status,403);assert.equal(calls,0);
 const response=await fetch(url);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal((await response.json()).ready,true);assert.equal(calls,1);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
