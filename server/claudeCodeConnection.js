const {spawn}=require('node:child_process');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');

// Readiness only: these commands never send an analysis prompt to a model.
// API credentials and project configuration are not passed to the CLI.
function connectionEnvironment(env){
 const names=['PATH','HOME','USER','LOGNAME','TMPDIR','TMP','TEMP','LANG','LC_ALL','SystemRoot','SYSTEMROOT','APPDATA','LOCALAPPDATA','USERPROFILE','HOMEDRIVE','HOMEPATH','CLAUDE_CONFIG_DIR'];
 return Object.fromEntries(names.filter(name=>typeof env[name]==='string').map(name=>[name,env[name]]));
}
function createClaudeCodeConnection({env=process.env,spawnImpl=spawn,timeoutMs=8000,cacheMs=10000,executable}={}){
 let cached=null,inFlight=null;
 const locate=async()=>{
  const configured=executable||env.XHANDLE_CLAUDE_CODE_EXECUTABLE;
  const home=env.HOME||os.homedir(),name=process.platform==='win32'?'claude.exe':'claude';
  const candidates=configured?[configured]:[path.join(home,'.local','bin',name),path.join(home,'.claude','local',name),...(process.platform==='win32'?[]:['/opt/homebrew/bin/claude','/usr/local/bin/claude']),...(env.PATH||'').split(path.delimiter).filter(p=>path.isAbsolute(p)).map(p=>path.join(p,name))];
  for(const candidate of candidates){
   if(!path.isAbsolute(candidate))continue;
   try{await fs.access(candidate,fs.constants.X_OK);if((await fs.stat(candidate)).isFile())return candidate;}catch{}
  }
  return null;
 };
 const command=(file,args,cwd)=>new Promise((resolve,reject)=>{
  let child,output='',bytes=0,settled=false,timer;
  const kill=()=>{if(!child?.pid)return;try{if(process.platform!=='win32')process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL');}catch{try{child.kill('SIGKILL');}catch{}}};
  const finish=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(result);};
  try{child=spawnImpl(file,args,{cwd,env:connectionEnvironment(env),shell:false,windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});}
  catch{finish(Error('launch'));return;}
  timer=setTimeout(()=>{kill();finish(Error('timeout'));},timeoutMs);
  child.once('error',()=>finish(Error('launch')));
  const consume=(chunk,keep)=>{bytes+=chunk.length;if(bytes>65536){kill();finish(Error('output-limit'));return;}if(keep)output+=chunk.toString('utf8');};
  child.stdout.on('data',chunk=>consume(chunk,true));child.stderr.on('data',chunk=>consume(chunk,false));
  child.once('close',code=>finish(null,{code,output}));
 });
 const probe=async()=>{
  let directory;
  try{
   const file=await locate();if(!file)return {state:'not_installed',ready:false};
   directory=await fs.mkdtemp(path.join(os.tmpdir(),'xhandle-cli-connection-'));await fs.chmod(directory,0o700);
   const versionResult=await command(file,['--version'],directory),version=versionResult.output.trim().match(/^(\d+\.\d+\.\d+)(?:\s|$)/)?.[1];
   if(versionResult.code!==0||!version||Number(version.split('.')[0])<2)return {state:'incompatible',ready:false};
   const auth=await command(file,['auth','status','--json'],directory);let value;
   try{value=JSON.parse(auth.output);}catch{return {state:'incompatible',ready:false,version};}
   // Never return account details, authentication methods, tokens or raw output.
   if(value?.loggedIn===true&&auth.code===0)return {state:'ready',ready:true,version};
   if(value?.loggedIn===false)return {state:'authentication_required',ready:false,version};
   return {state:'unavailable',ready:false,version};
  }catch(error){return {state:'unavailable',ready:false,...(error.message==='timeout'?{reason:'timeout'}:{})};}
  finally{if(directory)await fs.rm(directory,{recursive:true,force:true}).catch(()=>{});}
 };
 return {executable:locate,async status({refresh=false}={}){
  if(inFlight)return inFlight;
  if(!refresh&&cached&&Date.now()-cached.at<cacheMs)return {...cached.value};
  inFlight=probe().then(value=>{cached={at:Date.now(),value};return {...value};}).finally(()=>{inFlight=null;});return inFlight;
 }};
}
function localConnectionRequest(req){
 if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress))return false;
 let hostname;try{hostname=new URL(`http://${req.headers?.host}`).hostname;}catch{return false;}
 if(!['localhost','127.0.0.1','[::1]'].includes(hostname))return false;
 const origin=req.get('origin');return !origin||origin==='xhandle://app'||/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin);
}
function createClaudeCodeConnectionRouter({connection=createClaudeCodeConnection()}={}){
 const router=require('express').Router();
 router.use((req,res,next)=>{res.set('Cache-Control','no-store');if(!localConnectionRequest(req))return res.status(403).json({error:'Claude Code connection checks require a local xHandle backend.'});next();});
 router.get('/status',async(req,res)=>{
  try{const status=await connection.status({refresh:req.query.refresh==='1'});res.json(status);}
  catch{res.status(503).json({state:'unavailable',ready:false});}
 });
 return router;
}
module.exports={createClaudeCodeConnection,createClaudeCodeConnectionRouter,connectionEnvironment,localConnectionRequest};
