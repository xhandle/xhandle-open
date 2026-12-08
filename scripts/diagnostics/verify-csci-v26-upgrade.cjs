// Offline synthetic v26 records opened in the candidate production renderer.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.XHANDLE_PLAYWRIGHT_MODULE||'playwright-core');
const {electronFixtureMain,cleanEnvironment,stageFixtureWorkers,fingerprint}=require('./electron-regression-support.cjs');
const arg=name=>process.argv[process.argv.indexOf(name)+1];
const out=path.resolve(arg('--out')),stage=path.resolve(arg('--stage')),root=path.resolve(__dirname,'../..');
assert(!fs.existsSync(out),'Use a fresh output directory');fs.mkdirSync(out,{recursive:true});
async function* readBatches(file){
 const decoder=new (require('node:string_decoder').StringDecoder)('utf8');let pending='';
 for await(const chunk of fs.createReadStream(file).pipe(require('node:zlib').createGunzip())){
  pending+=decoder.write(chunk);let end;while((end=pending.indexOf('\n'))>=0){const line=pending.slice(0,end);pending=pending.slice(end+1);if(line)yield JSON.parse(line);}
 }
 pending+=decoder.end();if(pending.trim())yield JSON.parse(pending);
}
const entries=readBatches(arg('--fixture'));
const report={status:'running',source:fingerprint(root),errors:[]};let app,page,data;
(async()=>{try{
 data=(await entries.next()).value;assert.equal(data.format,'csci-profile-batches-v1');assert.equal(data.provenance.sharedCommit,'1bcae85f2736aad1c74bff7e3f8be0dce509b6c0');report.baseline=data.provenance;
 const bundle=await require('./build-csci-capacity-fixture.cjs').build(path.join(out,'fixture'));stageFixtureWorkers(path.dirname(bundle),stage);
 const shell=path.join(out,'shell');for(const dir of ['profile','session','downloads'])fs.mkdirSync(path.join(shell,dir),{recursive:true});
 fs.writeFileSync(path.join(shell,'package.json'),JSON.stringify({name:'synthetic-v26-upgrade',version:'1.0.0',main:'main.cjs'}));fs.writeFileSync(path.join(shell,'main.cjs'),electronFixtureMain(stage,shell));
 const launch=async()=>{app=await _electron.launch({executablePath:arg('--electron'),args:[shell],env:cleanEnvironment()});page=await app.firstWindow();page.setDefaultTimeout(120000);page.on('pageerror',e=>report.errors.push(e.message));await page.getByRole('button',{name:'Design Management',exact:true}).waitFor();await page.addScriptTag({path:bundle});};
 await launch();
 await page.route('xhandle://app/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Synthetic profile seed</title>'}));await page.reload();
 const schemas=data.databases.map(db=>({...db,stores:db.stores.map(({records,keys,...store})=>store)}));
 await page.evaluate(async specs=>{
  const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  for(const spec of specs){await request(indexedDB.deleteDatabase(spec.name));const opening=indexedDB.open(spec.name,spec.version);opening.onupgradeneeded=()=>{for(const s of spec.stores){const st=opening.result.createObjectStore(s.name,{keyPath:s.keyPath,autoIncrement:s.autoIncrement});for(const i of s.indexes)st.createIndex(i.name,i.keyPath,{unique:i.unique,multiEntry:i.multiEntry});}};(await request(opening)).close();}
 },schemas);
 let seededBatches=0;
 for await(const batch of entries){
  assert(batch.records.length<=128);
  await page.evaluate(async({name,store,records,keys,keyPath})=>{
   const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
   const decode=v=>v?.$binary?Uint8Array.from(v.$binary).buffer:v?.$typed?new globalThis[v.$typed](Uint8Array.from(v.data).buffer):Array.isArray(v)?v.map(decode):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,decode(x)])):v;
   const db=await request(indexedDB.open(name));try{const tx=db.transaction(store,'readwrite'),done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});records.forEach((value,i)=>keyPath===null?tx.objectStore(store).put(decode(value),keys[i]):tx.objectStore(store).put(decode(value)));await done;}finally{db.close();}
  },batch);
  if(++seededBatches%500===0)console.log('SEEDED record batches',seededBatches);
 }
 await page.evaluate(values=>{localStorage.clear();for(const [key,value] of Object.entries(values))localStorage.setItem(key,value);},data.localStorage);
 await app.close();app=null;await launch();console.log('START restore v26 selection');
 assert.equal(await page.evaluate(()=>localStorage.getItem('xhandle.hazardSelection.v1:synthetic-capacity')),null);
 const before=await page.evaluate(count=>window.csciCapacity.committedDigest(count),data.expected.committed);
 await page.getByRole('button',{name:'Synthetic CSCI capacity',exact:true}).first().click();await page.getByRole('button',{name:'Hazard & Remediation',exact:true}).click();
 const go=page.getByRole('button',{name:'Continue hazard analysis',exact:true}).first();await go.waitFor();await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Continue hazard analysis'&&!b.disabled),null,{timeout:120000});
 const context=page.getByRole('combobox',{name:'Operational context',exact:true});assert.equal(await context.inputValue(),'normal');assert.equal(await context.locator('option').count(),3);
 await page.getByRole('button',{name:'Choose CSCIs',exact:true}).click();const picker=page.getByRole('dialog',{name:'Choose CSCIs',exact:true});await picker.getByText('640 CSCIs · 1 sources',{exact:true}).waitFor();await picker.getByText('4 selected',{exact:false}).waitFor();await picker.getByRole('button',{name:'Cancel',exact:true}).click();
 report.restored={selectedCsciCount:4,scenario:'normal',scenarios:2,committed:data.expected.committed,total:data.expected.total};await page.screenshot({path:path.join(out,'restored.png')});
 await page.evaluate(()=>window.csciCapacity.installOfflineProvider());console.log('START Continue through production UI');await go.click();
 let saved;const deadline=Date.now()+300000;let lastReport=0;
 while(Date.now()<deadline){saved=await page.evaluate(()=>window.csciCapacity.savedRun());if(saved?.runState==='complete'&&saved.validatedAssessments===data.expected.total)break;if(Date.now()-lastReport>10000){console.log('RECOVERY',saved?.runState,saved?.validatedAssessments);lastReport=Date.now();}await page.waitForTimeout(250);}
 assert.equal(saved?.runState,'complete');assert.equal(saved.id,data.expected.runId);assert.equal(saved.validatedAssessments,data.expected.total);
 assert.equal(await page.evaluate(count=>window.csciCapacity.committedDigest(count),data.expected.committed),before);
 report.requests=await page.evaluate(()=>window.csciSyntheticRequests);assert.equal(report.requests.generation,data.expected.total-data.expected.committed);
 assert.equal(await page.evaluate(()=>window.csciCapacity.revision()),data.expected.root);await page.screenshot({path:path.join(out,'complete.png')});
 await app.close();app=null;await launch();const restarted=await page.evaluate(()=>window.csciCapacity.savedRun());assert.equal(restarted.runState,'complete');assert.equal(restarted.id,saved.id);assert.equal(await page.evaluate(count=>window.csciCapacity.committedDigest(count),data.expected.committed),before);
 assert.equal(report.errors.length,0,report.errors.join('\n'));assert.equal(fingerprint(root).sha256,report.source.sha256);report.status='passed';report.completed=saved.validatedAssessments;report.restartPreserved=true;
}catch(error){report.status='failed';report.error=error.stack;console.error(error);if(page){await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(out,'failure.txt'),await page.locator('body').innerText().catch(()=>''));}process.exitCode=1;}
finally{await entries.return();if(app)await app.close().catch(()=>{});fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2));console.log('RESULT '+path.join(out,'result.json')+' '+report.status);}})();
