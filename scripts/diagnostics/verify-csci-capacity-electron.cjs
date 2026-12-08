// Production UI and data modules, native Chromium IndexedDB, isolated profile.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.XHANDLE_PLAYWRIGHT_MODULE||'playwright-core');
const {electronFixtureMain,cleanEnvironment,fingerprint,stageFixtureWorkers}=require('./electron-regression-support.cjs');
const arg=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1];};
const failedHazard=process.argv.includes('--failed-hazard');
const stage=fs.realpathSync(arg('--stage')),output=path.resolve(arg('--out')),root=path.resolve(__dirname,'../..');
if(fs.existsSync(output))throw Error('Choose a fresh output directory.');
fs.mkdirSync(output,{recursive:true});
const report={source:fingerprint(root),platform:process.platform,arch:process.arch,checks:[],errors:[],measurements:{},networkAttempts:[],nativeSamples:[]};
let app,page,sampling;
const save=()=>fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2));
async function step(name,run){console.log('START '+name);const start=Date.now();await run();report.checks.push({name,milliseconds:Date.now()-start});save();console.log('PASS '+name);}
(async()=>{try{
 const fixture=await require('./build-csci-capacity-fixture.cjs').build(path.join(output,'fixture'));stageFixtureWorkers(path.dirname(fixture),stage);
 const shell=path.join(output,'shell');for(const folder of ['profile','session','downloads'])fs.mkdirSync(path.join(shell,folder),{recursive:true});
 fs.writeFileSync(path.join(shell,'package.json'),JSON.stringify({name:'synthetic-csci-validation',version:'1.0.0',main:'main.cjs'}));
 fs.writeFileSync(path.join(shell,'main.cjs'),"require('electron').app.commandLine.appendSwitch('enable-precise-memory-info');\n"+electronFixtureMain(stage,shell));
 const launch=async()=>{
  app=await _electron.launch({executablePath:arg('--electron'),args:[shell],env:cleanEnvironment()});page=await app.firstWindow();page.setDefaultTimeout(120000);
  page.on('pageerror',error=>report.errors.push(error.stack||error.message));page.on('crash',()=>{report.errors.push('Renderer crashed');save();});
  await page.route('**/api/chat',route=>{report.networkAttempts.push(route.request().url());return route.fulfill({status:503,body:'Offline synthetic validation'});});
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setBounds({width:1500,height:1000}));
  report.runtime=await app.evaluate(()=>process.versions);
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),path.join(shell,'profile'));
  await page.getByRole('button',{name:'Design Management',exact:true}).waitFor();
  await page.addScriptTag({path:fixture});
 };
 await launch();
 sampling=setInterval(async()=>{try{if(app)report.nativeSamples.push({at:Date.now(),processes:await app.evaluate(({app})=>app.getAppMetrics().filter(item=>item.type==='Tab').map(item=>({pid:item.pid,...item.memory}))),heap:await page.evaluate(()=>({used:performance.memory?.usedJSHeapSize,limit:performance.memory?.jsHeapSizeLimit}))});}catch{}},1000);
 await step('seed 640 CSCIs and 128000 Functional interactions in native IndexedDB',async()=>{report.fixture=await page.evaluate(failed=>window.csciCapacity.seed(failed?[0,160,320,480]:[0]),failedHazard);});
 if(failedHazard)await step('interrupt the production hazard pipeline at 96 percent with durable checkpoints',async()=>{
  report.failedHazard=await page.evaluate(()=>window.csciCapacity.failHazardAt96());
  assert.equal(report.failedHazard.checkpoints.generated,11200);
 });
 // Do not prime the catalog: opening the real picker must discover the cold source.
 await page.reload();await page.addScriptTag({path:fixture});
 const openHazards=async()=>{
  await page.getByRole('button',{name:'Synthetic CSCI capacity',exact:true}).first().click();
  await page.getByRole('button',{name:'Hazard & Remediation',exact:true}).click();
  const sub=page.getByRole('button',{name:'Code Architecture Hazard Analysis',exact:true});if(await sub.isVisible())await sub.click();
 };
 const picker=()=>page.getByRole('dialog',{name:'Choose CSCIs',exact:true});
 await step('cold production hazard picker displays 640 CSCIs',async()=>{
  const start=Date.now();await openHazards();await page.getByRole('button',{name:'Choose CSCIs',exact:true}).click();
  await picker().getByText('640 CSCIs · 1 sources',{exact:true}).waitFor();
  report.measurements.coldPickerMs=Date.now()-start;assert(report.measurements.coldPickerMs<60000);
  assert.equal(await picker().locator('input').count(),12);
  await page.screenshot({path:path.join(output,'cold-picker.png')});
 });
 await step('native cancellation and saved revision preservation',async()=>{
  const error=await page.evaluate(async()=>{try{await window.csciCapacity.selected(true);return null;}catch(error){return error.name;}});
  assert.equal(error,'AbortError');assert.equal(await page.evaluate(()=>window.csciCapacity.revision()),report.fixture.root);
 });
 await step('apply selected CSCIs in production UI and verify exact boundary-inclusive selection',async()=>{
  if(failedHazard){
   await picker().getByRole('button',{name:'Selected CSCIs',exact:true}).click();
   const pending=new Set([0,160,320,480]);
   for(let pageNumber=0;pageNumber<54&&pending.size;pageNumber++){
    for(const index of [...pending]){
     const box=picker().getByRole('checkbox',{name:`Select Synthetic subsystem / Component ${index} from synthetic/source`,exact:true});
     if(await box.count()){await box.check();pending.delete(index);}
    }
    if(pending.size)await picker().getByRole('button',{name:'Next',exact:true}).click();
   }
   assert.equal(pending.size,0,'All four selected CSCIs must be available');
  }else{
   await picker().getByRole('button',{name:'One CSCI',exact:true}).click();
   await picker().getByRole('radio',{name:'Select Synthetic subsystem / Component 0 from synthetic/source',exact:true}).check();
  }
  const start=Date.now();await picker().getByRole('button',{name:'Apply scope',exact:true}).click();
  await page.getByText('Loading saved project architecture…',{exact:true}).waitFor({state:'hidden'});
  report.measurements.applyScopeMs=Date.now()-start;assert(report.measurements.applyScopeMs<120000);
  report.measurements.selected=await page.evaluate(()=>window.csciCapacity.selected());assert.equal(report.measurements.selected.unique,failedHazard?1600:400);
  await page.screenshot({path:path.join(output,'selected-scope.png')});
 });
 await step('cached picker, table view, and source integrity',async()=>{
  const start=Date.now();await page.getByRole('button',{name:'Choose CSCIs',exact:true}).click();await picker().getByText('640 CSCIs · 1 sources',{exact:true}).waitFor();
  report.measurements.cachedPickerMs=Date.now()-start;assert(report.measurements.cachedPickerMs<5000);
  await picker().getByRole('button',{name:'Table',exact:true}).click();assert.equal(await picker().locator('tbody tr').count(),12);
  await picker().getByRole('button',{name:'Next',exact:true}).click();assert.equal(await picker().locator('tbody tr').count(),12);
  await picker().getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.csciCapacity.revision()),report.fixture.root);
 });
 await step('full Electron restart preserves source and cached selected groups',async()=>{
  await app.close();app=null;await launch();await openHazards();await page.getByRole('button',{name:'Choose CSCIs',exact:true}).click();
  await picker().getByText('640 CSCIs · 1 sources',{exact:true}).waitFor();
  report.measurements.restartedDiscovery=await page.evaluate(()=>window.csciCapacity.discover());
  report.measurements.restartedSelection=await page.evaluate(()=>window.csciCapacity.selected());
  assert(report.measurements.restartedSelection.milliseconds<5000);assert.equal(report.measurements.restartedSelection.unique,failedHazard?1600:400);
  assert.equal(await page.evaluate(()=>window.csciCapacity.revision()),report.fixture.root);
  await page.screenshot({path:path.join(output,'restart-picker.png')});
 });
 if(failedHazard){
  await step('picker navigation and restart preserve the failed hazard checkpoints',async()=>{
   assert.deepEqual(await page.evaluate(()=>window.csciCapacity.checkpoints()),report.failedHazard.checkpoints);
  });
  await step('resume failed 96 percent finalization without regenerating completed assessments',async()=>{
   report.measurements.recovery=await page.evaluate(()=>window.csciCapacity.resumeFailedHazard());
   assert.equal(report.measurements.recovery.requests.generation,0);
   assert.deepEqual(report.measurements.recovery.checkpoints,report.failedHazard.checkpoints);
   assert.equal(await page.evaluate(()=>window.csciCapacity.revision()),report.fixture.root);
  });
 }
 assert.equal(report.networkAttempts.length,0);assert.equal(report.errors.length,0,report.errors.join('\n'));
 report.finalSource=fingerprint(root);assert.equal(report.source.sha256,report.finalSource.sha256,'Source changed during native validation');
 report.status='passed';
}catch(error){report.status='failed';report.failure=error.stack;console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});if(page)fs.writeFileSync(path.join(output,'failure.txt'),await page.locator('body').innerText().catch(()=>''));process.exitCode=1;}
finally{clearInterval(sampling);save();if(app)await app.close().catch(()=>{});console.log('RESULT '+path.join(output,'result.json')+' '+report.status);}})();
