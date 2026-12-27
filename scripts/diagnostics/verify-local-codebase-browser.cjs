// Synthetic local-folder workflow. All AI requests are intercepted; no user source is read.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');
const { createProjectTransferRouter } = require('../../server/projectTransferFiles.cjs');
const engines = require(process.env.XHANDLE_PLAYWRIGHT_PATH || 'playwright-core');
const engine = process.env.XHANDLE_BROWSER || 'chromium';

function fixtureResponse(prompt) {
 const data = () => JSON.parse(prompt.trimEnd().split('\n').at(-1));
 if (prompt.includes('Group related symbols into engineering responsibilities')) {
  return JSON.stringify({roles:data().map(([id,file])=>file==='drive.js'
   ? [[id],'Driving','Request a stop','Request braking from the control interface.']
   : [[id],'Braking','Apply a stop','Apply the requested braking.'])});
 }
 if (['Design cohesive major capabilities','Reconcile these responsibility groups','Design the top level of a functional architecture']
  .some(title=>prompt.includes(title))) {
  return JSON.stringify({groups:[['Motion control',data().map(([id])=>id)]],external:[]});
 }
 if (prompt.includes('Organize behaviors')) {
  return JSON.stringify({groups:data().map(([id,,name])=>[name,[id]])});
 }
 if (prompt.includes('Classify every call')) {
  const decisions=data().calls.map(([ref,from,,,mandatory,candidates])=>{
   const target=mandatory || candidates.find(key=>key!==from);
   return target ? [ref,'A',target,'control','Request a stop','The caller invokes the braking function.']
    : [ref,'R','No supported target'];
  });
  return JSON.stringify({decisions});
 }
 if (prompt.includes('Classify each call')) {
  return JSON.stringify({rows:data().calls.map(([ref])=>({ref,target:'R',reason:'No additional supported target'}))});
 }
 if (prompt.includes('Assess calls with nearby source')) {
  return JSON.stringify({rows:data().map(({ref})=>[ref,'R','No additional supported target'])});
 }
 if (prompt.includes('Find equivalent functional exchanges')) return '{"groups":[]}';
 if (prompt.includes('Independently critique')) return '{"issues":[]}';
 if (prompt.includes('Independently review')) return '{"findings":[],"fixes":[],"explained":[],"proposals":[]}';
 const hierarchy = 'Functional hierarchy input: ';
 const consolidation = 'Consolidation input: ';
 const relationships = 'Relationships (descriptions may be excerpts; classify only the supplied evidence): ';
 if (prompt.includes(hierarchy)) {
  const {functions} = JSON.parse(prompt.split(hierarchy)[1]);
  return JSON.stringify({allocations:functions.map(({id})=>({
   id,subsystem:'Motion',csci:'Control',csc:'Command handling',rationale:'Synthetic command interface.',
  }))});
 }
 if (prompt.includes(consolidation)) {
  const {functions} = JSON.parse(prompt.split(consolidation)[1]);
  return JSON.stringify({responsibilities:functions.map(({id,name,description})=>({members:[id],name,description}))});
 }
 if (prompt.includes(relationships)) {
  const inputs = JSON.parse(prompt.split(relationships)[1]);
  return JSON.stringify({
   function:{name:'Request a stop',description:'Issue a stop request.',significance:'meaningful'},
   relationships:inputs.map(({index})=>({index,significance:'meaningful',disposition:'interaction',
    target:{name:'Apply a stop',description:'Accept the stop request.'},action:'Request a stop',
    description:'The caller requests a stop.',kind:'control',rationale:'The caller invokes the stop function.'})),
  });
 }
 if (prompt.includes('Source section (JSON data):')) {
  const table = '| Function (From) | Function (From) Related File(s) | Function (From) Details | Control Action | Control Action Details | Function (To) | Function (To) Related File(s) | Function (To) Details |\n| --- | --- | --- | --- | --- | --- | --- | --- |';
  return prompt.includes('return brake()')
   ? table + '\n| drive | drive.js | Calls brake. | Call brake | Request braking. | brake | control.js | Applies braking. |'
   : table;
 }
 return 'A vehicle controller calls the brake function.';
}

(async () => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'xhandle-local-'));
 const folder = path.join(temp, 'fixture');
 await fs.mkdir(folder);
 await fs.writeFile(path.join(folder, 'control.js'), 'export function brake() { return true; }\n');
 await fs.writeFile(path.join(folder, 'drive.js'), "import { brake } from './control.js';\nexport function drive() { return brake(); }\n");
 await fs.writeFile(path.join(folder, 'README.md'), '# Controller\nA vehicle controller calls the brake function.');
 await fs.writeFile(path.join(folder, '.env'), 'SECRET_SHOULD_NEVER_BE_SENT=yes');
 const browser = await engines[engine].launch({headless:true, ...(engine === 'chromium' ? {executablePath:process.env.XHANDLE_CHROME_PATH} : {})});
 const transfer = createProjectTransferRouter({directory:temp});
 let transferServer;
 try {
  const transferPath = '/api/project-transfer-files';
  const server = express();
  server.use(transferPath,transfer);
  transferServer=server.listen(0,'127.0.0.1');
  await once(transferServer,'listening');
  const transferOrigin=`http://127.0.0.1:${transferServer.address().port}`;
  const page = await browser.newPage({viewport:{width:1500,height:1000}});
  const errors = [], forbidden = [], requests = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/github\.com|githubusercontent\.com|\/api\/github\//, r => { forbidden.push(r.request().url()); return r.abort(); });
  await page.route(url=>url.pathname.startsWith(transferPath),async route=>{
   const {pathname,search}=new URL(route.request().url());
   await route.fulfill({response:await route.fetch({url:transferOrigin+pathname+search})});
  });
  await page.route('**/api/chat', r => {
   const body = r.request().postData() || ''; requests.push(body);
   assert.ok(!body.includes('SECRET_SHOULD_NEVER_BE_SENT'));
   const payload = JSON.parse(body);
   const content = fixtureResponse(payload.prompt || payload.messages?.at(-1)?.content || '');
   const headers = r.request().headers();
   return r.fulfill({
    status:200,contentType:'application/json',
    headers:{
     'x-ai-provider-used':headers['x-ai-provider'] || 'openai',
     'x-ai-model-used':headers['x-ai-model'] || payload.model || 'synthetic-model',
     'x-ai-effort-used':headers['x-ai-effort'] || 'automatic',
     'access-control-expose-headers':'x-ai-provider-used, x-ai-model-used, x-ai-effort-used',
    },
    body:JSON.stringify({choices:[{message:{content}}],content,result:content}),
   });
  });
  await page.route('**/__local-fixture', r=>r.fulfill({contentType:'text/html',body:'<html></html>'}));
  await page.goto('http://localhost:3000/__local-fixture');
  await page.evaluate(()=>{
   localStorage.setItem('xhandle.codeArchitectureProjects',JSON.stringify([{id:'local-test',name:'Local fixture',repos:[]}]));
   localStorage.setItem('xhandle.activeCodeArchitectureProjectId','local-test');
  });
  await page.addInitScript(()=>{
   window.showDirectoryPicker=undefined;
   window.__BACKEND_URL=window.location.origin;
  });
  await page.goto('http://localhost:3000');
  await page.getByRole('button',{name:'Local fixture',exact:true}).first().click({timeout:60000});
  await page.getByRole('button',{name:'Set up analysis',exact:true}).click();
  await page.getByLabel('Code source').selectOption('local');
  await page.getByLabel('Select local project folder').setInputFiles(folder);
  await page.getByText('fixture', {exact:true}).waitFor();
  await page.getByRole('button',{name:'Analyze',exact:true}).click();
  await page.getByRole('button',{name:/Include 1 type/i}).click();
  await page.waitForFunction(()=>{
   const project=JSON.parse(localStorage.getItem('xhandle.codeArchitectureProjects')||'[]')[0];
   const repo=project?.repos?.[0];
   return repo?.snapshotId && JSON.parse(localStorage.getItem(`cbaMeta:${project.id}:${repo.id}`) || '{}').rowCount > 0;
  },{},{timeout:90000});
  const saved = await page.evaluate(()=>JSON.parse(localStorage.getItem('xhandle.codeArchitectureProjects'))[0]);
  const repo=saved.repos[0];
  assert.equal(repo.sourceType,'local'); assert.ok(repo.sourceId); assert.ok(repo.snapshotId); assert.equal(repo.owner,''); assert.equal(repo.repoUrl,'');
  const rowCount = target => target.evaluate(({projectId,repoId})=>
   JSON.parse(localStorage.getItem(`cbaMeta:${projectId}:${repoId}`) || '{}').rowCount,
  {projectId:saved.id,repoId:repo.id});
  const rows = await rowCount(page);
  assert.ok(rows > 0);
  await page.reload();
  await page.getByRole('button',{name:'Local fixture',exact:true}).first().click({timeout:60000});
  await page.getByLabel('Code architecture actions',{exact:true}).click();
  await page.getByRole('button',{name:'Analyze',exact:true}).click();
  await page.getByRole('button',{name:'Reconnect folder',exact:true}).waitFor();
  assert.equal(await page.getByLabel('Code source').inputValue(),'local');
  await page.getByRole('button',{name:'Reconnect folder',exact:true}).click();
  await page.getByLabel('Select local project folder').setInputFiles(folder);
  await page.getByText('fixture', {exact:true}).waitFor();
  await page.getByRole('button',{name:'Verify & save',exact:true}).click();
  await page.getByText('Repository saved.',{exact:true}).waitFor();
  const restored=await page.evaluate(()=>JSON.parse(localStorage.getItem('xhandle.codeArchitectureProjects'))[0].repos[0]);
  assert.equal(restored.sourceId,repo.sourceId); assert.equal(restored.snapshotId,repo.snapshotId);
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  // A changed input forces a new provider request instead of replaying the saved response.
  await fs.appendFile(path.join(folder, 'drive.js'), '\n// Synthetic source revision for the failed rerun.\n');
  let failedRequests=0;
  await page.route('**/api/chat', r=>{
   failedRequests++;
   return r.fulfill({status:400,body:'Synthetic AI failure'});
  });
  await page.getByLabel('Code architecture actions',{exact:true}).click();
  await page.getByRole('button',{name:'GitHub config',exact:true}).click();
  await page.getByRole('button',{name:'Reconnect folder',exact:true}).click();
  await page.getByLabel('Select local project folder').setInputFiles(folder);
  await page.getByText('fixture', {exact:true}).waitFor();
  await page.getByRole('button',{name:'Analyze',exact:true}).click();
  await page.getByRole('button',{name:/Include 1 type/i}).click();
  await page.getByRole('button',{name:'Replace analysis',exact:true}).click();
  await page.getByText(/^Analysis stopped:/).waitFor({timeout:30000});
  assert.ok(failedRequests > 0);
  assert.equal((await page.evaluate(()=>JSON.parse(localStorage.getItem('xhandle.codeArchitectureProjects'))[0].repos[0])).snapshotId,repo.snapshotId);
  assert.equal(await rowCount(page),rows);
  const cancel=page.getByRole('button',{name:'Cancel',exact:true});
  if(await cancel.isVisible())await cancel.click();
  await page.getByRole('button',{name:/Code-Based Architecture/}).first().click();
  await page.getByRole('heading',{name:'Code architecture dashboard',exact:true}).waitFor();
  await page.getByLabel('Code architecture actions',{exact:true}).click();
  await page.getByRole('button',{name:'Export Project',exact:true}).click();
  await page.getByRole('radio',{name:/Local fixture/}).check();
  await page.getByRole('button',{name:'Export',exact:true}).click();
  const save=page.getByRole('link',{name:'Save Project File',exact:true});
  await save.waitFor({timeout:30000});
  const [download]=await Promise.all([page.waitForEvent('download'),save.click()]);
  const archive=path.join(temp,'local.xhproject');
  await download.saveAs(archive);
  const destination=await browser.newPage({viewport:{width:1500,height:1000}});
  destination.on('pageerror',e=>errors.push(e.message));
  await destination.route('**/api/chat',route=>route.abort());
  await destination.goto('http://localhost:3000');
  await destination.getByRole('button',{name:/Code-Based Architecture/}).first().click();
  await destination.locator('input[type="file"][accept*=".xhproject"]').setInputFiles(archive);
  await destination.getByText(/Complete project imported/).waitFor({timeout:60000});
  const imported=await destination.evaluate(()=>JSON.parse(localStorage.getItem('xhandle.codeArchitectureProjects'))[0]);
  assert.equal(imported.repos[0].sourceId,repo.sourceId);
  assert.equal(imported.repos[0].snapshotId,repo.snapshotId);
  assert.equal(imported.repos[0].token,undefined);
  assert.equal(await rowCount(destination),rows);
  assert.deepEqual(forbidden,[]); assert.deepEqual(errors,[]);
  console.log(JSON.stringify({engine,rows,aiRequests:requests.length,reconnect:true,failedRerunPreservesResults:true,exportImport:true,errors,forbidden}));
 } finally {
  await browser.close();
  if(transferServer){
   transferServer.closeAllConnections();
   await new Promise(resolve=>transferServer.close(resolve));
  }
  await transfer.dispose();
  await fs.rm(temp,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
