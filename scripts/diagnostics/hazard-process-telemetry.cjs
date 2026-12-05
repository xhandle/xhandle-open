const {execFile} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {performance} = require('node:perf_hooks');

// Read OS accounting independently of the renderer/CDP. Do not collect command
// lines, environment variables, or unrelated processes in diagnostic artifacts.
function processTree(text, rootPid) {
 const rows=text.trim().split('\n').map(line=>line.trim().split(/\s+/).map(Number))
  .filter(row=>row.length===4&&row.every(Number.isFinite))
  .map(([pid,ppid,rssKiB,virtualKiB])=>({pid,ppid,rssBytes:rssKiB*1024,virtualBytes:virtualKiB*1024}));
 const owned=new Set([rootPid]);let changed=true;
 while(changed){changed=false;for(const row of rows)if(owned.has(row.ppid)&&!owned.has(row.pid)){owned.add(row.pid);changed=true;}}
 return rows.filter(row=>owned.has(row.pid));
}
function startProcessTelemetry(pid, directory, {intervalMs=1000}={}) {
 const started=performance.now(),file=path.join(directory,'process-memory.ndjson');
 const summary={source:'OS ps RSS; main and descendant processes',samples:0,peakTreeRssBytes:0,peakMainRssBytes:0,peakDescendantRssBytes:0,errors:0};
 let stopped=false,pending=null;
 const sample=()=>{
  if(stopped||pending)return pending;
  pending=new Promise(resolve=>execFile('/bin/ps',['-axo','pid=,ppid=,rss=,vsz='],{timeout:2000,maxBuffer:4*1024*1024},(error,stdout)=>{
   const at=new Date().toISOString(),elapsedMs=performance.now()-started;
   if(error){summary.errors++;fs.appendFileSync(file,JSON.stringify({at,elapsedMs,error:error.code||error.name})+'\n');}
   else{
    const processes=processTree(stdout,pid),treeRssBytes=processes.reduce((sum,row)=>sum+row.rssBytes,0),mainRssBytes=processes.find(row=>row.pid===pid)?.rssBytes||0;
    summary.samples++;summary.peakTreeRssBytes=Math.max(summary.peakTreeRssBytes,treeRssBytes);summary.peakMainRssBytes=Math.max(summary.peakMainRssBytes,mainRssBytes);summary.peakDescendantRssBytes=Math.max(summary.peakDescendantRssBytes,treeRssBytes-mainRssBytes);
    fs.appendFileSync(file,JSON.stringify({at,elapsedMs,treeRssBytes,mainRssBytes,processes})+'\n');
   }
   resolve();
  })).finally(()=>{pending=null;});
  return pending;
 };
 sample();const timer=setInterval(sample,intervalMs);timer.unref();
 return {summary,async stop(){stopped=true;clearInterval(timer);await pending;return summary;}};
}
module.exports={processTree,startProcessTelemetry};
