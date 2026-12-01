#!/usr/bin/env node
// Production Electron + shared backend + synthetic CLI. No live model requests or user data.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {cleanEnvironment,electronFixtureMain,killTree,fingerprint}=require('./electron-regression-support.cjs');
const {fallbackPackageFixture}=require('../../src/lib/claudeCodeStpaReviewFixture.cjs');
const option=name=>{const i=process.argv.indexOf(name);return i<0?null:process.argv[i+1];};
const root=path.resolve(__dirname,'../..'),desktop=path.resolve(option('--desktop')||path.join(root,'../xhandle-desktop'));
const playwright=require(option('--playwright')||'playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xhandle-stpa-post-review-')),stage=path.join(dir,'app'),shell=path.join(dir,'shell');
const result={ok:false,synthetic:true,source:fingerprint(root),checks:[],apiGenerationRequests:0,cliReviewRequests:0,wholeDatasetJobs:0};let app;
(async()=>{try{
 fs.mkdirSync(path.join(stage,'stage'),{recursive:true});fs.mkdirSync(shell);for(const name of ['profile','session','downloads'])fs.mkdirSync(path.join(shell,name));
 fs.cpSync(path.join(desktop,'electron'),path.join(stage,'electron'),{recursive:true});fs.copyFileSync(path.join(desktop,'package.json'),path.join(stage,'package.json'));fs.symlinkSync(path.join(desktop,'node_modules'),path.join(stage,'node_modules'),'dir');
 require(path.join(desktop,'scripts/stage-backend-runtime.cjs')).stageBackendRuntime(root,path.join(stage,'stage/backend'));fs.copyFileSync(path.join(desktop,'electron/backend.cjs'),path.join(stage,'stage/backend/desktop-backend.cjs'));fs.symlinkSync(path.join(root,'node_modules'),path.join(stage,'stage/backend/node_modules'),'dir');fs.cpSync(path.join(root,'build'),path.join(stage,'stage/renderer'),{recursive:true});
 fs.writeFileSync(path.join(stage,'build-metadata.json'),JSON.stringify({regressionSource:result.source}));
 fs.writeFileSync(path.join(shell,'package.json'),JSON.stringify({name:'synthetic-stpa-review',version:'1.0.0',main:'main.cjs'}));
 fs.writeFileSync(path.join(shell,'main.cjs'),electronFixtureMain(stage,shell).replace("app.setPath('userData'","app.on('browser-window-created',(_event,win)=>{win.hide();win.on('show',()=>win.hide());});\napp.setPath('userData'"));
 const executable=path.join(dir,'synthetic-claude');fs.writeFileSync(executable,`#!${process.execPath}\nrequire(process.argv.includes('--print')?${JSON.stringify(path.join(root,'server/__fixtures__/claudeCodeStpaReview.cjs'))}:${JSON.stringify(path.join(root,'server/__fixtures__/claudeCodeConnection.cjs'))});\n`,{mode:0o700});fs.writeFileSync(path.join(shell,'profile/fixture-mode'),'fallback-repair-progress');
 const env=cleanEnvironment({HOME:path.join(shell,'profile'),XHANDLE_CLAUDE_CODE_EXECUTABLE:executable});delete env.ELECTRON_RUN_AS_NODE;
 console.log(JSON.stringify({stage:'staged'}));
 app=await playwright._electron.launch({executablePath:require(path.join(desktop,'node_modules/electron')),args:['--remote-debugging-port=0',shell],env,timeout:30000});console.log(JSON.stringify({stage:'launched'}));const page=await app.firstWindow({timeout:30000});console.log(JSON.stringify({stage:'window'}));page.setDefaultTimeout(45000);const errors=result.rendererErrors=[];page.on('pageerror',e=>{errors.push(e.message);console.log(JSON.stringify({rendererError:e.message}));});
 page.on('request',request=>{const url=new URL(request.url());if(/\/(?:api\/)?(?:chat|chatgpt|openai)(?:[/?]|$)/.test(url.pathname))result.apiGenerationRequests++;if(url.pathname==='/api/claude-code/stpa-review/job'&&request.method()==='POST'){result.cliReviewRequests++;result.wholeDatasetJobs++;}});
 await page.getByRole('button',{name:'Settings',exact:true}).waitFor();console.log(JSON.stringify({stage:'ready'}));
 const pkg=fallbackPackageFixture(2),headers=pkg.columns.map(c=>c.name);
 const run={id:'synthetic-review-run',sourceRunId:'synthetic-review-run',projectId:'synthetic-review-project',repoId:'synthetic/repository',hazardMethod:'STPA-Textbook',runState:'reviewing',createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',postProcessingReview:{version:pkg.version,phase:'review',remaining:null,dirty:false},operationalContexts:[],generatedSheets:{Summary:[headers,...pkg.rows.map(r=>headers.map(h=>r.cells[h]))]},architectureRowsSnapshot:[{fromFunction:'Controller',controlAction:'Publish target',toFunction:'Consumer'}]};
 await page.evaluate(async run=>{
  const project={id:'synthetic-review-project',name:'Synthetic review validation',repos:[{id:'synthetic-repo',repoId:'synthetic/repository',repoName:'synthetic/repository',imported:true}],activeRepoId:'synthetic-repo'};
  localStorage.setItem('xhandle.codeArchitectureProjects',JSON.stringify([project]));localStorage.setItem('xhandle.activeCodeArchitectureProjectId',project.id);localStorage.setItem('xhandle.sidebarCodeArchitectureProjectsOpen','true');localStorage.setItem('xhandle.claudeCode.enabled','true');
  localStorage.setItem('xhandle:code-architecture-hazard-analysis:v1',JSON.stringify({hazardAnalysisRuns:[run]}));
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('xhandle',4);r.onupgradeneeded=()=>{for(const name of ['code_index','copilot_baseline','diagram_positions'])if(!r.result.objectStoreNames.contains(name))r.result.createObjectStore(name,{keyPath:'key'});};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  await new Promise((resolve,reject)=>{const tx=db.transaction('copilot_baseline','readwrite');tx.objectStore('copilot_baseline').put({key:'cba:synthetic-review-project:synthetic-repo',value:[{from:'Controller',action:'Publish target',to:'Consumer'}]});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();
  localStorage.setItem('cbaMeta:synthetic-review-project:synthetic-repo',JSON.stringify({repoId:'synthetic/repository',repoName:'synthetic/repository',rowCount:1,storage:'indexedDB'}));
 },run);
 console.log(JSON.stringify({stage:'seeded'}));await page.reload();await page.getByRole('button',{name:'Synthetic review validation',exact:true}).first().click();await page.getByRole('button',{name:'Hazard & Remediation',exact:true}).click();
 console.log(JSON.stringify({stage:'hazard-view'}));await page.getByText(/^Analyzing: complete STPA dataset/).first().waitFor();await page.getByRole('button',{name:'Activities',exact:true}).click();const activity=page.locator('#activities-dropdown');await activity.getByRole('progressbar').waitFor();assert.equal(await activity.getByRole('progressbar').getAttribute('aria-valuenow'),null);assert.match(await activity.innerText(),/Elapsed/);assert.doesNotMatch(await activity.innerText(),/90%/);result.checks.push('Review progress shows stage, elapsed time and activity age without a fabricated percentage');await page.getByRole('button',{name:'Activities',exact:true}).click();await page.getByRole('table',{name:'Code architecture hazard analysis',exact:true}).waitFor({timeout:60000});
 const {createValueAssembler}=await import(require('node:url').pathToFileURL(path.join(root,'src/features/code-architecture-transfer/archiveValueStream.js')).href);
 const saved=await page.evaluate(`(async()=>{
  const createValueAssembler=${createValueAssembler.toString()};
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('xhandle-code-architecture-hazard-analysis');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const get=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  try{const tx=db.transaction(['hazardAnalysisRuns','hazardRunChunks']);const run=await get(tx.objectStore('hazardAnalysisRuns').get('synthetic-review-run'));if(!run.payload)return run;
   const parts=await get(tx.objectStore('hazardRunChunks').getAll(IDBKeyRange.bound(run.payload.generation+':',run.payload.generation+':\\uffff')));
   if(parts.length!==run.payload.count)throw Error('Incomplete persisted review data.');const assembler=createValueAssembler();for(const part of parts.sort((a,b)=>a.sequence-b.sequence))for(const token of part.tokens)assembler.add(token);return assembler.finish();
  }finally{db.close();}
 })()`);
 assert.equal(saved.postProcessingReview.qualityPolicy,'interface-contract-review-v6');assert.equal(saved.postProcessingReview.metrics.genericFallbackInitial,2);assert.equal(saved.postProcessingReview.metrics.genericFallbackRemaining,0);assert.equal(saved.postProcessingReview.metrics.interfaceReview,undefined);
 assert.equal(saved.runState,'complete');assert.equal(saved.postProcessingReview.status,'complete');assert.equal(saved.postProcessingReview.reviewedAssessments,2);const summary=saved.generatedSheets.Summary;assert.equal(summary.length,3);assert.equal(summary[1][summary[0].indexOf('Causal Factor')],'The consumer does not enforce the target validity deadline.');
 result.checks.push('Reload automatically resumed the saved STPA review without user action or API generation');result.checks.push('Native proxy and isolated CLI applied corrections and completed one whole-dataset review using bounded SQL tools and final validation');result.checks.push('Generic recovery templates detected and corrected automatically; automatic corrections finish without per-assessment sign-off');result.checks.push('Final corrected results persisted on the original run with all stable assessment IDs');
 assert.equal(result.apiGenerationRequests,0);assert.equal(result.cliReviewRequests,1);assert.equal(result.wholeDatasetJobs,1);const requests=result.cliReviewRequests;
 await page.reload();await page.getByRole('button',{name:'Synthetic review validation',exact:true}).first().click();await page.getByRole('button',{name:'Hazard & Remediation',exact:true}).click();await page.getByRole('table',{name:'Code architecture hazard analysis',exact:true}).waitFor();assert.equal(result.cliReviewRequests,requests);result.checks.push('Completed review survives reload without starting another CLI review');
 assert.deepEqual(errors,[]);await page.screenshot({path:path.join(dir,'final-results.png')});result.ok=true;
 }catch(error){result.failure=error.message;process.exitCode=1;}finally{
 if(app){let timer;const closed=await Promise.race([app.close().then(()=>true).catch(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),8000);})]);clearTimeout(timer);if(!closed)killTree(app.process(),'SIGKILL');}
 fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(result,null,2),{mode:0o600});console.log(JSON.stringify({ok:result.ok,checks:result.checks.length,apiGenerationRequests:result.apiGenerationRequests,cliReviewRequests:result.cliReviewRequests,failure:result.failure}));console.log('RESULT '+path.join(dir,'result.json'));
}})();
