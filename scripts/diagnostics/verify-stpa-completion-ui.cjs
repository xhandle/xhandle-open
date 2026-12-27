const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {electronFixtureMain,cleanEnvironment,killTree,fingerprint}=require('./electron-regression-support.cjs');
const {respond:respondFixture}=require('./hazard-stress-provider.cjs');
function respond(prompt,options){try{return respondFixture(prompt,options);}catch(error){if(!result.fixtureError){result.fixtureError=error.message;fs.writeFileSync(path.join(attemptDir,'provider-fixture-error-prompt.txt'),prompt);}throw error;}}
const arg=name=>process.argv.includes(name)?process.argv[process.argv.indexOf(name)+1]:undefined;
const relationships=Number(arg('--relationships')||80),scenarios=Number(arg('--scenarios')||8),expected=relationships*7*scenarios,deadlineMs=Number(arg('--deadline-ms')||86400000),applicability=arg('--decisions')||'all';
assert(Number.isSafeInteger(scenarios)&&scenarios>=1&&scenarios<=8);
assert(Number.isSafeInteger(relationships)&&relationships>=80&&relationships<=121000);
const {startProcessTelemetry}=require('./hazard-process-telemetry.cjs');
const desktop=path.resolve(arg('--desktop')||path.join(__dirname,'../../../xhandle-desktop'));
const stage=fs.realpathSync(arg('--stage')),root=path.resolve(arg('--out')),fixture=path.resolve(arg('--fixture'));
const resume=process.argv.includes('--resume');assert(resume || !fs.existsSync(root),'Use a fresh output directory');fs.mkdirSync(root,{recursive:true});
const attemptDir=resume?path.join(root,'resume-'+Date.now()):root;fs.mkdirSync(attemptDir,{recursive:true});const downloads=path.join(attemptDir,'downloads');fs.mkdirSync(downloads,{recursive:true});
for(const dir of ['profile','session'])fs.mkdirSync(path.join(root,dir),{recursive:true});
fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({name:'synthetic-stpa-ui',version:'1.0.0',main:'main.cjs'}));fs.writeFileSync(path.join(root,'main.cjs'),electronFixtureMain(stage,root));
const {_electron}=require(arg('--playwright'));const result={status:'running',checks:[],requests:0,errors:[],source:fingerprint(path.resolve(__dirname,'../..'))};let app,page,resumeBoundary=0,telemetry;const started=Date.now();result.expected=expected;result.applicability=applicability;result.processMemory=[];result.samples=[];result.stagedSource=JSON.parse(fs.readFileSync(path.join(stage,'build-metadata.json'))).regressionSource;result.nativeSource=fingerprint(desktop,['electron','scripts']);result.renderer=fingerprint(path.join(stage,'stage/renderer'),['.']);
const frozen=process.argv.includes('--require-frozen');
if(frozen)assert.equal(result.source.sha256,result.stagedSource.sha256,'The staged renderer must match the frozen shared source');
result.stages=[];let activeStage;
function stageStarted(name){const now=Date.now();if(activeStage){activeStage.finishedAt=new Date(now).toISOString();activeStage.elapsedMs=now-activeStage.startedMs;delete activeStage.startedMs;}activeStage={name,startedAt:new Date(now).toISOString(),startedMs:now};result.stages.push(activeStage);}
let server,reviewManager,reviewServer,faultAfter=Infinity,faultArmed=false;const cli=process.argv.includes('--cli'),providerFault=process.argv.includes('--provider-fault');
fs.writeFileSync(path.join(attemptDir,'campaign.json'),JSON.stringify({relationships,scenarios,expected,applicability,stage,fixture,profile:path.join(root,'profile'),session:path.join(root,'session'),pid:process.pid,attemptDir,downloads,source:result.source,stagedSource:result.stagedSource,nativeSource:result.nativeSource,renderer:result.renderer,startedAt:new Date().toISOString(),deadlineMs},null,2));
if(resume)fs.writeFileSync(path.join(root,'resume-latest.json'),JSON.stringify({attemptDir,pid:process.pid},null,2));
const recordRequest=body=>{result.requests++;const kind=body.xhandleWorkflow||body.workflow||'unlabelled-chat';result.requestKinds ||= {};result.requestKinds[kind]=(result.requestKinds[kind]||0)+1;};
const save=()=>fs.writeFileSync(path.join(attemptDir,'result.json'),JSON.stringify(result,null,2));
async function launch(){
 app=await _electron.launch({executablePath:arg('--electron'),args:[root],env:cleanEnvironment()});const telemetryDir=path.join(root,'telemetry-'+Date.now());fs.mkdirSync(telemetryDir);telemetry=startProcessTelemetry(app.process().pid,telemetryDir);result.processMemory.push(telemetry.summary);page=await app.firstWindow();page.setDefaultTimeout(30000);await page.waitForURL('xhandle://app/**',{waitUntil:'domcontentloaded'});
 await app.evaluate(({BrowserWindow,session},downloads)=>{BrowserWindow.getAllWindows()[0].setBounds({width:1600,height:1100});session.defaultSession.on('will-download',(_event,item)=>item.setSavePath(downloads+'/'+item.getFilename()));},downloads);
 let inspecting=false;const inspection=setInterval(async()=>{if(inspecting||page.isClosed())return;inspecting=true;try{fs.writeFileSync(path.join(attemptDir,'current-ui.txt'),await page.locator('body').innerText());const manifestsNow=await manifests();fs.writeFileSync(path.join(attemptDir,'current-progress.json'),JSON.stringify({at:new Date().toISOString(),requests:result.requests,runs:manifestsNow.map(run=>({id:run.id,state:run.state,committed:run.committed,total:run.total,semanticReview:run.semanticReview}))},null,2));}catch{}finally{inspecting=false;}},10000);page.on('close',()=>clearInterval(inspection));
 page.on('console',m=>{if(m.type()==='error'){console.log('RENDERER '+m.text());fs.appendFileSync(path.join(attemptDir,'console.log'),m.text()+'\n');}});page.on('pageerror',e=>result.errors.push(e.message));page.on('dialog',dialog=>dialog.accept());
 await page.route('**/api/**',async route=>{
  if(!route.request().url().endsWith('/api/chat')){if(route.request().url().includes('/api/claude-code/') || route.request().url().includes('/api/project-transfer-files'))return route.continue();return route.fulfill({contentType:'application/json',body:'{"ok":true,"projects":[],"rows":[]}'});}
  if(faultArmed && result.requests>=faultAfter){await route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:'Synthetic provider authentication fault'})});return;}
  try{const body=route.request().postDataJSON(),prompt=body.messages?.find(m=>m.role==='user')?.content||body.prompt||'',content=respond(prompt,{applicability});recordRequest(body);
   if(resumeBoundary && body.xhandleWorkflow==='hazard-row-generation')for(const row of Array.isArray(content)?content:[])assert(Number(row.id?.slice(3))>resumeBoundary,'Regenerated a committed assessment');
   await route.fulfill({contentType:'application/json',body:JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]})});
  }catch(error){result.errors.push(error.message);await route.fulfill({status:500,body:JSON.stringify({error:error.message})});}
 });
}
async function sample(){const value=await page.evaluate(()=>window.__stpaTelemetry||{});result.samples.push(value);return value;}
async function nav(){await page.evaluate(()=>{if(window.__stpaTelemetry)return;const stats=window.__stpaTelemetry={maxGap:0,heap:0,events:0,maxima:{}};let before=performance.now();setInterval(()=>{const now=performance.now();stats.maxGap=Math.max(stats.maxGap,now-before);before=now;stats.currentHeap=performance.memory?.usedJSHeapSize||0;stats.totalHeap=performance.memory?.totalJSHeapSize||0;stats.heap=Math.max(stats.heap,stats.currentHeap);},50);window.addEventListener('xhandle:hazard-bounded-resident',event=>{stats.events++;stats.last=event.detail;for(const [key,value] of Object.entries(event.detail))if(typeof value==='number')stats.maxima[key]=Math.max(stats.maxima[key]||0,value);});});await page.evaluate(port=>{const original=window.fetch.bind(window);window.fetch=(input,init)=>typeof input==='string'&&(new URL(input,location.href).pathname==='/api/chat'||new URL(input,location.href).pathname.startsWith('/api/claude-code/'))?original('http://127.0.0.1:'+port+new URL(input,location.href).pathname+new URL(input,location.href).search,init):original(input,init);},server.address().port);if(await page.getByRole('button',{name:'Restore navigation sidebar',exact:true}).count())await page.getByRole('button',{name:'Restore navigation sidebar',exact:true}).click();await page.locator('#xhandle-primary-sidebar').hover();await page.locator('#xhandle-primary-sidebar').getByRole('button',{name:'Synthetic bounded STPA',exact:true}).click();await page.getByText('Hazard & Remediation',{exact:true}).click();}
async function scope(){await page.getByRole('button',{name:'Choose CSCIs',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Choose CSCIs',exact:true});await dialog.getByRole('button',{name:'Current source',exact:true}).click();await dialog.getByRole('button',{name:'Apply scope',exact:true}).click();}
async function manifests(){return page.evaluate(async()=>{if(!(await indexedDB.databases()).some(db=>db.name==='xhandle-hazard-ordinal-results'))return [];const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('xhandle-hazard-ordinal-results');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});try{return await new Promise((resolve,reject)=>{const r=db.transaction('runs').objectStore('runs').getAll();r.onsuccess=()=>resolve(r.result.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));r.onerror=()=>reject(r.error);});}finally{db.close();}});}
async function until(predicate,message,ms=deadlineMs){const end=Date.now()+ms;let log=0;while(Date.now()<end){if(result.fixtureError)throw Error('Controlled provider fixture failed: '+result.fixtureError);if(await predicate())return;if(Date.now()-log>10000){console.log('WAIT '+message+' requests='+result.requests);log=Date.now();const sample={at:new Date().toISOString(),elapsedMs:Date.now()-started,...await page.evaluate(()=>window.__stpaTelemetry||{})};fs.appendFileSync(path.join(attemptDir,'renderer-memory.ndjson'),JSON.stringify(sample)+'\n');result.latestSample=sample;const disk=fs.statfsSync(root);result.freeBytes=disk.bavail*disk.bsize;if(result.freeBytes<15*1024**3){await page.getByRole('button',{name:'Stop analysis',exact:true}).click().catch(()=>{});throw Error('RESOURCE_BLOCKED: free disk below the 15 GiB OS reserve. Committed progress retained in '+root);}fs.writeFileSync(path.join(root,'current-body.txt'),await page.locator('body').innerText());save();}await page.waitForTimeout(100);}throw Error(message);}
(async()=>{try{
 if(cli){
  reviewManager=require('../../server/stpaWholeReviewJob').createWholeReviewJobs({root:path.join(root,'cli-jobs'),run:async({directory})=>{
   const engine=await require('../../server/stpaWholeReviewTools.cjs').createDataTools(directory);try{
    await engine.call('inspect_dataset');const count=await engine.call('query_dataset',{sql:'SELECT count(*) AS total FROM assessments'});assert.equal(count.rows[0].total,expected);
    await engine.call('query_dataset',{sql:'SELECT count(*) AS total FROM ordering_dependencies'});
    await engine.call('apply_corrections',{updates:[{id:'HA-1',values:[{column:'Causal Factor',value:'Synthetic reviewed command-validity handling.'}]}]});
    assert((await engine.call('validate_dataset')).valid);await engine.call('complete_review');result.cliReviewed=expected;
   }finally{await engine.close();}
  }});
  reviewServer=require('express')();reviewServer.get('/api/claude-code/status',(_req,res)=>res.json({ready:true,state:'ready',version:'synthetic-controlled'}));reviewServer.use('/api/claude-code',require('../../server/claudeCodeStpaReview').createClaudeCodeStpaReviewRouter({review:reviewManager}));
 }
 server=require('node:http').createServer(async(req,res)=>{
  res.setHeader('access-control-allow-origin','xhandle://app');res.setHeader('access-control-allow-credentials','true');res.setHeader('access-control-allow-methods','GET, PUT, POST, OPTIONS');res.setHeader('access-control-allow-headers',req.headers['access-control-request-headers']||'*');res.setHeader('content-type','application/json');
  if(req.method==='OPTIONS'){res.end();return;}
  if(req.url.startsWith('/api/claude-code/')){if(reviewServer)return reviewServer(req,res);res.end(JSON.stringify({ready:false,state:'unavailable'}));return;}
  if(faultArmed && result.requests>=faultAfter){res.writeHead(401);res.end(JSON.stringify({error:'Synthetic provider authentication fault'}));return;}
  try{let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw),content=respond(body.messages?.find(m=>m.role==='user')?.content||body.prompt||'',{applicability});recordRequest(body);
   if(resumeBoundary && body.xhandleWorkflow==='hazard-row-generation')for(const row of Array.isArray(content)?content:content.assessments||[])assert(Number(row.id?.slice(3))>resumeBoundary,'Regenerated a committed assessment');
   res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]}));
  }catch(error){result.errors.push(error.message);res.writeHead(500);res.end(JSON.stringify({error:error.message}));}
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 if(!resume){stageStarted('fixture-and-normal-app-preparation');await launch();await page.getByRole('button',{name:'Design Management',exact:true}).waitFor();await page.addScriptTag({path:fixture});result.storageFaults=await page.evaluate(()=>window.testOrdinalStorageFaults());result.fixture=await page.evaluate(config=>window.seedOrdinalUI(config),{relationships,scenarios});if(cli)await page.evaluate(()=>localStorage.setItem('xhandle.claudeCode.enabled','true'));await page.reload();await nav();
 await scope();
 await app.evaluate(({session})=>session.defaultSession.flushStorageData());
 await page.getByRole('button',{name:/^(Run|Continue) hazard analysis$/}).click();stageStarted('initial-production-generation');console.log('START normal App generation');
 await until(async()=>{const run=(await manifests())[0];return run?.committed>=224;},'Normal UI did not start bounded generation');
 await sample();await telemetry?.stop();killTree(app.process(),'SIGKILL');await app.close().catch(()=>{});app=null;}
 stageStarted('restart-and-restoration');await launch();await page.getByRole('button',{name:'Design Management',exact:true}).waitFor();resumeBoundary=(await manifests())[0].committed;result.restartBoundary=resumeBoundary;assert(resumeBoundary>=0&&resumeBoundary<=expected);await nav();await scope();if(providerFault){faultAfter=result.requests+50;faultArmed=true;}
 await page.getByRole('region',{name:'Saved paged STPA results'}).waitFor();if(resumeBoundary<expected || (await manifests())[0]?.state!=='complete')await page.getByRole('button',{name:'Continue analysis',exact:true}).click();
 if(providerFault){await page.getByRole('button',{name:'Stop analysis',exact:true}).waitFor();await until(async()=>!(await page.getByRole('button',{name:'Stop analysis',exact:true}).count()),'Provider fault did not leave a resumable run');const interrupted=(await manifests())[0];assert(interrupted.committed>=resumeBoundary&&interrupted.state!=='complete');result.providerFailureCommitted=interrupted.committed;resumeBoundary=interrupted.committed;faultArmed=false;await page.getByRole('button',{name:'Continue analysis',exact:true}).click();result.checks.push('Fatal local provider fault retains committed rows and resumes without regeneration');}
 stageStarted('resumed-generation-validation-and-publication');await until(async()=>(await manifests())[0]?.state==='complete','Resume did not complete');stageStarted('normal-ui-query-and-edit');result.checks.push(resume?'Reopened the saved run without regenerating committed assessments':'Normal App generation, process termination, restart and resume');
 if(!process.argv.includes('--lifecycle-only')){
 await page.getByRole('button',{name:'Next page',exact:true}).click();await page.getByText(`Rows 257–512 of ${expected}`,{exact:true}).waitFor();
 const editRevision=((await manifests())[0].revision||0)+1;await page.getByLabel('Assessment to edit',{exact:true}).selectOption('256');await page.getByLabel('Analyst value',{exact:true}).fill('The controller shall preserve the synthetic analyst constraint.');await page.getByRole('button',{name:'Save analyst edit',exact:true}).click();
 await until(async()=>(await manifests())[0]?.revision===editRevision,'Analyst edit was not durable');await sample();await page.reload();await nav();await scope();
 await page.getByLabel('Search all saved hazard rows',{exact:true}).fill('synthetic analyst constraint');await page.getByText('Rows 1–1 of 1',{exact:true}).waitFor({timeout:deadlineMs});result.checks.push('Page navigation, durable analyst edit, reload and full-run search');
 await page.getByLabel('Search all saved hazard rows',{exact:true}).fill('');await page.getByLabel('Sort hazard rows',{exact:true}).selectOption('Guide Phrase');await page.getByText(`Rows 1–256 of ${expected}`,{exact:true}).waitFor({timeout:deadlineMs});
 result.checks.push('Durable sorting without full renderer index');
 await page.getByTitle('Filter Guide Phrase',{exact:true}).click();await page.getByRole('checkbox').first().click({timeout:deadlineMs});await page.getByText(`Rows 1–256 of ${expected/7}`,{exact:true}).waitFor({timeout:deadlineMs});await page.getByRole('button',{name:'Clear filters',exact:true}).click();await page.getByText(`Rows 1–256 of ${expected}`,{exact:true}).waitFor({timeout:deadlineMs});result.checks.push('Normal table column filtering and clearing');

 stageStarted('streaming-ui-export-and-verification');await page.getByLabel('Sort hazard rows',{exact:true}).selectOption('');await page.getByRole('button',{name:'Export matching CSV.gz',exact:true}).click();
 const exported=path.join(downloads,'hazard-assessments.csv.gz');await until(async()=>fs.existsSync(exported)&&!fs.existsSync(exported+'.crdownload'),'Streaming UI export did not finish',deadlineMs);
 const parser=require('papaparse').parse(require('papaparse').NODE_STREAM_INPUT,{header:true});let exportedRows=0;
 const phrases=['Not providing the control action causes a hazard','Providing the control action causes a hazard','The control action is provided too early','The control action is provided too late','The control action is provided in the wrong order','The control action is stopped too soon','The control action is applied too long'];
 result.exportDecisions={Yes:0,No:0};result.importableSafetyRequirements=0;
 let lexicalSource=0;
 const nextLexicalSource=value=>{if(value===0)return 1;if(value*10<relationships)return value*10;while(value%10===9 || value+1>=relationships)value=Math.floor(value/10);return value+1;};
 await new Promise((resolve,reject)=>{parser.on('data',row=>{try{exportedRows++;assert.equal(row['Raw Analysis Row ID'],'HA-'+exportedRows);
 const ordinal=exportedRows-1,source=lexicalSource,scenario=ordinal%scenarios;
 assert.equal(row['Trace ID'],'synthetic-trace-'+source);assert.equal(row['Functional Source Trace IDs'],'synthetic-raw-'+source);
 assert.equal(row['Operational Context ID'],'scenario-'+scenario);assert.equal(row['Operational Scenario'],'Occupied crossing '+scenario);
 assert.equal(row['Guide Phrase'],phrases[Math.floor(ordinal/scenarios)%7]);assert.equal(row['Function (From)'],'Controller '+source);assert.equal(row['Function (To)'],'Brake actuator '+source);
 assert(row['Related Source File(s)'].includes('synthetic-'+source%4+'.js'));
 if((ordinal+1)%(7*scenarios)===0)lexicalSource=nextLexicalSource(lexicalSource);
 const decision=row['Guide Phrase Applicable'];assert(['Yes','No'].includes(decision));result.exportDecisions[decision]++;
 const requirement=String(row['Software Safety Requirement']||'').trim(),significant=String(row['Safety Significant']||'').trim();if(decision!=='No'&&(!significant||/^yes$/i.test(significant))&&requirement&&!/needs review|not generated/i.test(requirement))result.importableSafetyRequirements++;
 if(cli&&exportedRows===1)assert.equal(row['Causal Factor'],'Synthetic reviewed command-validity handling.');if(exportedRows===257)assert.equal(row['Safety Constraint'],'The controller shall preserve the synthetic analyst constraint.');}catch(error){reject(error);parser.destroy(error);}});parser.on('end',resolve);parser.on('error',reject);fs.createReadStream(exported).pipe(require('node:zlib').createGunzip()).on('error',reject).pipe(parser);});
 assert.equal(exportedRows,expected);assert(result.exportDecisions.Yes>0);if(applicability==='mixed')assert(result.exportDecisions.No>0);else assert.equal(result.exportDecisions.No,0);if(process.argv.includes('--strict-generated'))assert.equal(result.importableSafetyRequirements,result.exportDecisions.Yes,'Controlled generated rows must retain their safety requirements without fallback omissions');result.exportedRows=exportedRows;result.exportBytes=fs.statSync(exported).size;result.checks.push('Normal UI streaming gzip export with exact ordered IDs and analyst edit');
 }
 if(process.argv.includes('--replacement')){stageStarted('replacement-recovery');
  const previous=(await manifests())[0];result.previousCompleted=previous.id;resumeBoundary=0;
  await page.getByLabel('Search all saved hazard rows',{exact:true}).fill('');
  await page.getByRole('button',{name:'Regenerate analysis',exact:true}).click();
  await until(async()=>{const next=(await manifests())[0];return next.id!==previous.id&&next.committed>=224;},'Replacement did not durably start');
  await sample();await telemetry?.stop();killTree(app.process(),'SIGKILL');await app.close().catch(()=>{});app=null;
  await launch();await page.getByRole('button',{name:'Design Management',exact:true}).waitFor();await nav();await scope();
  const replacement=(await manifests())[0];resumeBoundary=replacement.committed;assert.equal(replacement.previousCompleted,previous.id);assert.notEqual(replacement.state,'complete');
  const head=await page.evaluate(async scope=>{const request=indexedDB.open('xhandle-hazard-ordinal-results');const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});try{return await new Promise((resolve,reject)=>{const read=db.transaction('heads').objectStore('heads').get(scope);read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error);});}finally{db.close();}},previous.scope);assert.equal(head.runId,previous.id);
  await page.getByLabel('Search all saved hazard rows',{exact:true}).fill('synthetic analyst constraint');await page.getByText('Rows 1–1 of 1',{exact:true}).waitFor({timeout:deadlineMs});
  await page.getByRole('button',{name:'Continue analysis',exact:true}).click();await until(async()=>(await manifests())[0]?.state==='complete','Replacement resume did not complete');
  await page.getByLabel('Search all saved hazard rows',{exact:true}).fill('synthetic analyst constraint');await page.getByText('Rows 1–1 of 1',{exact:true}).waitFor({timeout:deadlineMs});
  result.replacementRestartBoundary=replacement.committed;result.checks.push('Killed replacement preserves the prior published head and analyst edit; resumed replacement reuses committed rows');
 }
 if(process.argv.includes('--ui-lifecycle')){
  await page.getByTitle('Show or hide table columns',{exact:true}).click();await page.getByRole('checkbox',{name:'Function (From)',exact:true}).check();await page.getByTitle('Show or hide table columns',{exact:true}).click();
  await page.getByRole('button',{name:/^Open .* in the Functional diagram view$/}).first().click();await page.locator('.react-flow__node').first().waitFor();result.checks.push('Saved assessment trace opens the normal Functional diagram');await nav();await scope();
  await page.getByRole('button',{name:'Clear analysis…',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Clear hazard analysis?',exact:true});await dialog.getByRole('checkbox').check();await dialog.getByRole('button',{name:'Clear analysis',exact:true}).click();
  await page.getByRole('button',{name:'Restore cleared analysis',exact:true}).waitFor();await sample();await page.reload();await nav();await scope();await page.getByRole('button',{name:'Restore cleared analysis',exact:true}).click();await page.getByRole('region',{name:'Saved paged STPA results'}).waitFor();
  await page.getByLabel('Search all saved hazard rows',{exact:true}).fill('synthetic analyst constraint');await page.getByText('Rows 1–1 of 1',{exact:true}).waitFor({timeout:deadlineMs});result.checks.push('Normal clear, reload and restore preserve all rows and analyst edits without copying pages');
 }
 if(process.argv.includes('--requirements')){stageStarted('software-requirement-derivation-and-ui');
  await page.getByRole('button',{name:'Software Requirements',exact:true}).click();
  if(!await page.getByRole('region',{name:'Saved paged engineering artifacts',exact:true}).count()){
   await page.getByLabel('Code architecture actions',{exact:true}).click();
   await page.getByRole('button',{name:'Derive from Functional Decomposition',exact:true}).click();
  }
  await page.getByRole('region',{name:'Saved paged engineering artifacts',exact:true}).waitFor({timeout:deadlineMs});
  const total=relationships+result.importableSafetyRequirements;await page.getByText(`Rows 1–256 of ${total}`,{exact:true}).waitFor({timeout:deadlineMs});
  await page.getByRole('button',{name:'Next requirements page',exact:true}).click();await page.getByText(`Rows 257–512 of ${total}`,{exact:true}).waitFor();
  await page.getByLabel('Requirement to edit',{exact:true}).selectOption({index:1});await page.getByLabel('Requirement analyst value',{exact:true}).fill('The software shall preserve this synthetic downstream analyst value.');await page.getByRole('button',{name:'Save requirement edit',exact:true}).click();
  await page.getByLabel('Search all saved requirements',{exact:true}).fill('synthetic downstream analyst value');await page.getByText('Rows 1–1 of 1',{exact:true}).waitFor({timeout:deadlineMs});
  await sample();await page.reload();await nav();await page.getByRole('button',{name:'Software Requirements',exact:true}).click();await page.getByLabel('Search all saved requirements',{exact:true}).fill('synthetic downstream analyst value');await page.getByText('Rows 1–1 of 1',{exact:true}).waitFor({timeout:deadlineMs});
  result.derivedRequirements=total;result.checks.push('Normal software derivation imports all applicable saved obligations; paged edit survives app reload');
  await page.getByLabel('Search all saved requirements',{exact:true}).fill('HZ-001');
  await page.getByText('Rows 1–1 of 1',{exact:true}).waitFor({timeout:deadlineMs});
  await page.getByRole('button',{name:'HZ-001',exact:true}).first().click();
  await page.getByRole('region',{name:'Saved paged STPA results'}).waitFor();
  assert.equal(await page.getByRole('region',{name:'Saved paged STPA results'}).getAttribute('data-run-id'),(await manifests())[0].id);
  result.checks.push('Normal software safety requirement trace opens its saved hazard run');
 }
 if(process.argv.includes('--verify-evidence')){stageStarted('complete-source-evidence-verification');await page.addScriptTag({path:fixture});result.evidence=await page.evaluate(config=>window.verifyOrdinalEvidence(config),{runId:(await manifests())[0].id,relationships});assert.equal(result.evidence.verifiedSources,relationships);}
 result.manifest=(await manifests())[0];assert.equal(result.manifest.committed,expected);assert.equal(result.manifest.metadata.analysisAbstraction,'functional');assert.equal(result.errors.length,0,result.errors.join('\n'));await sample();result.maxGuiGapMs=Math.max(...result.samples.map(sample=>sample?.maxGap||0));assert(result.maxGuiGapMs<2000,'GUI gap exceeded 2000 ms: '+result.maxGuiGapMs);result.finalSource=fingerprint(path.resolve(__dirname,'../..'));result.finalNativeSource=fingerprint(desktop,['electron','scripts']);if(frozen){assert.equal(result.finalSource.sha256,result.source.sha256,'Shared source changed during frozen acceptance');assert.equal(result.finalNativeSource.sha256,result.nativeSource.sha256,'Native source changed during frozen acceptance');}stageStarted('completed');result.status='passed';await page.screenshot({path:path.join(attemptDir,'completed.png')});
}catch(error){result.status='failed';result.failure=error.stack;process.exitCode=1;console.error(error);if(page){await page.screenshot({path:path.join(attemptDir,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(attemptDir,'body.txt'),await page.locator('body').innerText().catch(()=>''));}}
finally{if(activeStage?.startedMs){activeStage.finishedAt=new Date().toISOString();activeStage.elapsedMs=Date.now()-activeStage.startedMs;delete activeStage.startedMs;}await telemetry?.stop();await reviewManager?.dispose();server?.close();save();console.log('RESULT '+path.join(attemptDir,'result.json'));if(app){await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy())).catch(()=>{});await app.close().catch(()=>{});}}})();
