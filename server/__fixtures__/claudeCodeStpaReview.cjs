// Synthetic stand-in for the CLI; uses the same real bounded data tools as production.
const fs=require('node:fs'),path=require('node:path');
let input='';process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',async()=>{
 const mode=fs.readFileSync(path.join(process.env.HOME,'fixture-mode'),'utf8');
 if(process.env.ANTHROPIC_API_KEY||process.env.OPENAI_API_KEY||process.env.NODE_OPTIONS)throw Error('Credentials leaked');
 if(!process.argv.includes('--restricted')||!process.argv.includes('--no-session-persistence'))throw Error('Missing isolation');
 if(mode==='timeout'){setInterval(()=>{},1000);return;}
 if(mode==='rate-limit'||mode==='auth'){console.log(JSON.stringify({is_error:true,result:mode==='auth'?'Authentication token expired; private detail':'Rate limit reached; private detail'}));process.exitCode=1;return;}
 if(mode==='fake-complete'){console.log(JSON.stringify({structured_output:{completed:true}}));return;}
 const config=JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--mcp-config')+1],'utf8'));
 if(Object.keys(config.mcpServers).join()!=='stpa_review')throw Error('Unexpected tools');
 const server=config.mcpServers.stpa_review;
 const child=require('node:child_process').spawn(server.command,server.args,{env:{...process.env,...server.env},stdio:['pipe','pipe','pipe']});
 const pending=new Map();let sequence=0;require('node:readline').createInterface({input:child.stdout}).on('line',line=>{const value=JSON.parse(line),task=pending.get(value.id);if(task){pending.delete(value.id);value.error?task.reject(Error(value.error.message)):task.resolve(value.result);}});
 child.stderr.resume();child.on('error',error=>{for(const task of pending.values())task.reject(error);});
 const send=(method,params)=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});
 await send('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'synthetic',version:'1'}});
 const engine={call:async(name,args={})=>{const result=await send('tools/call',{name,arguments:args});const text=result.content[0].text;if(result.isError)throw Error(text);return JSON.parse(text);},close:async()=>{child.stdin.end();await new Promise(resolve=>{child.once('exit',resolve);setTimeout(()=>{child.kill('SIGKILL');resolve();},500).unref();});}};
 try{
  await engine.call('inspect_dataset');await engine.call('query_dataset',{sql:'SELECT COUNT(*) AS total FROM assessments'});
  if(mode==='fallback-repair-progress')await new Promise(resolve=>setTimeout(resolve,3000));
  if(mode==='repair'){let rejected=false;try{await engine.call('apply_corrections',{updatesSql:`SELECT _assessment_id AS id, 'Control Action' AS column, 'Unmodeled action' AS value FROM assessments`});}catch{rejected=true;}if(!rejected)throw Error('Protected changes accepted');}
  if(mode.startsWith('fallback-repair')){
   const info=await engine.call('inspect_dataset');if(!info.genericFallbackReview.remainingAssessments)throw Error('Missing fallback findings');
   if(!(await engine.call('validate_dataset')).genericFallbackAssessments)throw Error('Missing advisory fallback detection');
   const normal=require('../../src/lib/claudeCodeStpaReviewFixture.cjs').packageFixture(1).rows[0].cells;
   const sql=Object.keys(info.genericFallbackReview.affectedFields).map(column=>`SELECT _assessment_id AS id, '${column}' AS column, '${normal[column].replace(/'/g,"''")}' AS value FROM assessments`).join(' UNION ALL ');
   if(!(await engine.call('apply_corrections',{updatesSql:sql})).applied)throw Error('Concrete corrections rejected');
   if((await engine.call('validate_dataset')).genericFallbackAssessments)throw Error('Fallbacks remain');
  }
  await engine.call('apply_corrections',{updatesSql:`SELECT _assessment_id AS id, 'Causal Factor' AS column, 'The consumer does not enforce the target validity deadline.' AS value FROM assessments`});
  await engine.call('validate_dataset');await engine.call('complete_review');console.log(JSON.stringify({is_error:false,structured_output:{completed:true}}));
 }finally{await engine.close();}
});
