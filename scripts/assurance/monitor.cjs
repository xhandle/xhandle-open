// Run with Node on a machine that has a clone and read access to its origin.
const fs = require('node:fs/promises');
const path = require('node:path');
const {promisify} = require('node:util');
const {execFile} = require('node:child_process');
const {randomUUID,createHash} = require('node:crypto');
const sqlite3 = require('sqlite3');
const exec = promisify(execFile);
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
const sha = /^[0-9a-f]{40}$/;

async function monitor(config, directory, output, {fetch=true}={}) {
  const {owner,repo,branch,baselineSha,frequency,source,generation}=config;
  if(config.format!==1 || ![owner,repo].every(s=>typeof s==='string' && /^[\w.-]+$/.test(s)) ||
     !sha.test(baselineSha) || !['1','6','12','168','nightly'].includes(frequency) ||
     typeof source!=='string' || !Number.isSafeInteger(generation) || generation<0) throw Error('Invalid job configuration.');
  const git=async(...args)=>(await exec('git',['-C',directory,...args],{maxBuffer:256*1024*1024,timeout:240000,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}})).stdout;
  await git('check-ref-format','refs/heads/'+branch);
  const remote=(await git('remote','get-url','origin')).trim();
  const slug=remote.match(/^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/i)?.[1];
  if(slug?.toLowerCase()!==(owner+'/'+repo).toLowerCase())throw Error('Clone origin does not match the configured repository.');
  await fs.mkdir(output,{recursive:true,mode:0o700});
  const db=new sqlite3.Database(path.join(output,'monitor.sqlite'));
  const run=(sql,...params)=>new Promise((resolve,reject)=>db.run(sql,params,function(err){err?reject(err):resolve(this.changes);}));
  const get=(sql,...params)=>new Promise((resolve,reject)=>db.get(sql,params,(e,r)=>e?reject(e):resolve(r)));
  db.configure('busyTimeout',10000);
  const job=createHash('sha256').update(JSON.stringify([source,generation,baselineSha,owner,repo,branch,frequency])).digest('hex');
  const lease=randomUUID();
  try {
    await run('CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, due INTEGER, lease TEXT, expires INTEGER, failures INTEGER DEFAULT 0)');
    await run('CREATE TABLE IF NOT EXISTS reports(file TEXT PRIMARY KEY, job TEXT, body TEXT)');
    async function deliverPending(){
      let item;
      while((item=await get('SELECT file,body FROM reports WHERE job=? LIMIT 1',job))){
        const tmp=path.join(output,item.file+'.'+lease+'.tmp');
        await fs.writeFile(tmp,item.body,{mode:0o600});
        await fs.rename(tmp,path.join(output,item.file));
        await run('DELETE FROM reports WHERE file=?',item.file);
      }
    }
    await deliverPending();
    await run('INSERT OR IGNORE INTO jobs(id,due,expires) VALUES(?,0,0)',job);
    const now=Date.now();
    if(!await run('UPDATE jobs SET lease=?, expires=? WHERE id=? AND due<=? AND expires<=?',lease,now+15*60000,job,now,now))return;
    const ref='refs/remotes/origin/'+branch;
    if(fetch)await git('fetch','--no-tags','origin','+refs/heads/'+branch+':'+ref);
    const targetSha=(await git('rev-parse','--verify',ref+'^{commit}')).trim();
    if(!sha.test(targetSha))throw Error('Invalid target revision.');
    const diff=await git('diff','--no-ext-diff','--name-status','--find-renames=100%','-z',baselineSha,targetSha,'--');
    const fields=diff.split('\0'), changes=[];
    for(let i=0;i<fields.length-1;){
      const code=fields[i++],name=fields[i++];
      if(code==='R100')changes.push({kind:'renamed',previousPath:name,path:fields[i++]});
      else if(['A','D','M','T'].includes(code))changes.push({kind:{A:'added',D:'deleted',M:'modified',T:'modified'}[code],path:name});
      else throw Error('Unexpected repository change '+code);
    }
    const at=Date.now();
    const report={format:'xhandle-assurance-check-v1',source,generation,owner,repo,branch,baselineSha,targetSha,at,changes};
    const filename=job.slice(0,16)+'-'+at+'-'+lease+'.json';
    const next=new Date(at);
    if(frequency==='nightly')next.setHours(24,0,0,0);else next.setTime(at+Number(frequency)*3600000);
    await run('BEGIN IMMEDIATE');
    try{
      if(!await run('UPDATE jobs SET due=?,expires=0,lease=NULL,failures=0 WHERE id=? AND lease=?',next.getTime(),job,lease))throw Error('Repository check lease expired.');
      await run('INSERT INTO reports(file,job,body) VALUES(?,?,?)',filename,job,JSON.stringify(report));
      await run('COMMIT');
    }catch(e){await run('ROLLBACK');throw e;}
    await deliverPending();
    return filename;
  } catch(error) {
    const row=await get('SELECT failures FROM jobs WHERE id=? AND lease=?',job,lease).catch(()=>null);
    if(row)await run('UPDATE jobs SET due=?,expires=0,lease=NULL,failures=failures+1 WHERE id=? AND lease=?',Date.now()+Math.min(60,2**row.failures)*60000,job,lease);
    throw error;
  } finally {await new Promise(resolve=>db.close(resolve));}
}
module.exports={monitor};
if(require.main===module)(async()=>{
  const [configPath,directory,output,flag]=process.argv.slice(2);
  if(!configPath||!directory||!output||flag && flag!=='--once')throw Error('Usage: node scripts/assurance/monitor.cjs JOB.json CLONE REPORT_DIRECTORY [--once]');
  do {
    try {
      const job=JSON.parse(await fs.readFile(configPath,'utf8'));
      if(job.timeZone){new Intl.DateTimeFormat('en',{timeZone:job.timeZone});process.env.TZ=job.timeZone;}
      const report=await monitor(job,directory,output);
      if(report)console.log(report);
    } catch(e){if(flag==='--once')throw e;console.error(e.message);}
    if(flag!=='--once')await sleep(30000);
  } while(flag!=='--once');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
