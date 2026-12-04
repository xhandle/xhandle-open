// Disposable profile and synthetic data only; no installed workspace access.
const {app,BrowserWindow}=require('electron');
const fs=require('fs'),os=require('os'),path=require('path'),http=require('http'),webpack=require('webpack');
const rowCount = Number(process.env.HAZARD_BENCH_ROWS || 15000);
if (!Number.isSafeInteger(rowCount) || rowCount < 1) throw Error('HAZARD_BENCH_ROWS must be a positive integer');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'xhandle-tab-stress-'));
app.setPath('userData',path.join(temp,'profile'));
app.commandLine.appendSwitch('enable-precise-memory-info');
app.commandLine.appendSwitch('js-flags','--expose-gc');
const base=path.resolve(__dirname,'../../');
const source=p=>JSON.stringify(path.join(base,'src/features/code-architecture-hazard-analysis',p));
fs.writeFileSync(path.join(temp,'panel.js'),'export function PreparedCodeArchitectureHazardPanel(){return null;}');
fs.writeFileSync(path.join(temp,'entry.js'),`
import React from 'react';import {createRoot} from 'react-dom/client';
import Table from ${source('CodeArchitectureHazardSummaryTable.js')};
import upgradeHazardTable from ${source('upgradeHazardTable.js')};
import {openCodeArchitectureHazardDB,getLatestCodeArchitectureHazardRun} from ${source('codeArchitectureHazardStore.js')};
import {stageHazardRun,publishHazardRun} from ${source('hazardRunChunks.js')};
import {hazardMetadata} from ${source('hazardSchema.js')};
window.seed=async()=>{
 const fixture={id:'table-benchmark',projectId:'bench',repoId:'repo',runState:'incomplete',
  architectureRowsSnapshot:[{source:'stored evidence '.repeat(1500000)}],
  narrativeReviewInput:{evidence:['review evidence '.repeat(500000)]},
  generatedSheets:{Summary:[['Raw Analysis Row ID','Hazard'],...Array.from({length:${rowCount}},(_,i)=>['HA-'+i,'saved hazard '+i])]}};
 const db=await openCodeArchitectureHazardDB();
 const root=await stageHazardRun(db,fixture);await publishHazardRun(db,root,hazardMetadata(fixture));
 const legacy={...root,payload:{...root.payload}};delete legacy.payload.tableIndex;await db.put('hazardAnalysisRuns',legacy);db.close();
 await upgradeHazardTable(fixture.id);
 const verified=await openCodeArchitectureHazardDB();const upgraded=await verified.get('hazardAnalysisRuns',fixture.id);verified.close();
 if(!upgraded.payload.tableIndex)throw Error('Worker upgrade did not publish index');
 return {rows:${rowCount},sourceCharacters:32000000,chunks:root.payload.count,indexedPages:root.payload.tableIndex.pages.length};
};
window.audit=async()=>{
 const samples=[];

 for(const mode of ['cold-indexed','full']){
  let reads=0,maxGap=0,last=performance.now();
  const originalGet=IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get=function(...args){if(this.name==='hazardRunChunks')reads++;return originalGet.apply(this,args);};
  const original=IDBObjectStore.prototype.getAll;
  IDBObjectStore.prototype.getAll=function(...args){if(this.name==='hazardRunChunks')reads++;return original.apply(this,args);};
  const timer=setInterval(()=>{const now=performance.now();maxGap=Math.max(maxGap,now-last);last=now;},10);
  const begin=performance.now();
  try {
    const loaded=await getLatestCodeArchitectureHazardRun({projectId:'bench'},{workingSet:mode!=='full'});
    const elapsedMs=performance.now()-begin;let usableTableMs=null,renderedRows=null;
    if(mode==='cold-indexed'){
      const view=createRoot(document.getElementById('app'));
      view.render(React.createElement(Table,{summarySheet:loaded.generatedSheets.Summary,hazardMethod:'STPA',storageKey:'bench'}));
      while(!document.querySelector('tbody td')){if(performance.now()-begin>30000)throw Error('Table render timed out');await new Promise(r=>setTimeout(r,10));}
      usableTableMs=performance.now()-begin;renderedRows=document.querySelectorAll('tbody tr').length;if(renderedRows>100)throw Error('Table viewport is not bounded');view.unmount();
    }
    if(loaded.generatedSheets.Summary.length!==${rowCount+1} || loaded.generatedSheets.Summary[${rowCount}][0]!=='HA-${rowCount-1}')throw Error('Table mismatch');
    if(mode!=='full' && loaded.architectureRowsSnapshot!==undefined)throw Error('Evidence loaded into table');

    await new Promise(r=>setTimeout(r,20));
    samples.push({mode,elapsedMs,sourceRequests:reads,maxEventLoopGapMs:maxGap,usableTableMs,renderedRows});
  }finally{clearInterval(timer);IDBObjectStore.prototype.getAll=original;IDBObjectStore.prototype.get=originalGet;}
 }
 return {samples};
};
`);
let server,win,interval;let peakKiB=0;
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
 await new Promise((resolve,reject)=>{
 const compiler=webpack({mode:'development',entry:path.join(temp,'entry.js'),output:{path:temp,filename:'audit.js'},devtool:false,
 resolve:{extensions:['.js','.jsx','.json'],modules:[path.join(base,'node_modules'),'node_modules']},
 plugins:[new webpack.NormalModuleReplacementPlugin(/\.\/CodeArchitectureHazardPanel$/,path.join(temp,'panel.js'))],
 module:{rules:[{test:/\.[jt]sx?$/,exclude:/node_modules/,use:{loader:require.resolve('babel-loader'),options:{presets:[require.resolve('@babel/preset-env'),require.resolve('@babel/preset-react')]}}}]}});
 compiler.run((err,stats)=>{compiler.close(()=>{});if(err||stats.hasErrors())reject(err||Error(stats.toString({all:false,errors:true})));else resolve();});});
 server=http.createServer((req,res)=>{const filename=path.join(temp,path.basename(req.url));const isScript=req.url.endsWith('.js') && fs.existsSync(filename);res.setHeader('Content-Type',isScript?'text/javascript':'text/html');res.end(isScript?fs.readFileSync(filename):'<style>.max-h-80{max-height:320px}.flex{display:flex}.flex-col{flex-direction:column}.flex-1{flex:1 1 0%}.min-h-0{min-height:0}.overflow-hidden{overflow:hidden}.overflow-auto{overflow:auto}</style><div id="app"></div><script src="/audit.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
 interval=setInterval(()=>{for(const metric of app.getAppMetrics())if(metric.type==='Tab')peakKiB=Math.max(peakKiB,metric.memory.peakWorkingSetSize);},100);
 await win.loadURL('http://127.0.0.1:'+server.address().port);
 const seed=await win.webContents.executeJavaScript('window.seed()');
 win.destroy();
 win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
 await win.loadURL('http://127.0.0.1:'+server.address().port);
 console.log(JSON.stringify({seed,result:await win.webContents.executeJavaScript('window.audit()'),peakRendererKiB:peakKiB},null,2));
}).catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{clearInterval(interval);win?.destroy();if(server)await new Promise(r=>server.close(r));app.quit();});
app.on('quit',()=>fs.rmSync(temp,{recursive:true,force:true}));
setTimeout(()=>{console.error('stress diagnostic timed out');process.exitCode=1;app.quit();},300000).unref();
