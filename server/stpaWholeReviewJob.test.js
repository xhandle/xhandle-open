const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const completeReview=engine=>engine.call('complete_review');
const {createWholeReviewJobs}=require('./stpaWholeReviewJob');const {createDataTools}=require('./stpaWholeReviewTools.cjs');const {packageFixture}=require('../src/lib/claudeCodeStpaReviewFixture.cjs');
async function settle(manager,id){for(let i=0;i<300;i++){const value=await manager.status(id);if(value.status!=='running')return value;await new Promise(r=>setTimeout(r,10));}throw Error('Job did not settle');}
test('partial automatic corrections survive a backend-manager restart and resume the same job',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'synthetic-whole-recovery-')),pkg=packageFixture();let first,second;
 try{first=createWholeReviewJobs({root,run:async({directory})=>{const engine=await createDataTools(directory);try{await engine.call('inspect_dataset');await engine.call('apply_corrections',{updatesSql:`SELECT _assessment_id AS id, 'Causal Factor' AS column, 'Recovered correction.' AS value FROM assessments`});throw Object.assign(Error('Temporary usage limit.'),{code:'CLI_RATE_LIMIT'});}finally{await engine.close();}}});const {jobId}=await first.start({package:pkg});assert.equal((await settle(first,jobId)).status,'pending');await first.dispose();
 second=createWholeReviewJobs({root,run:async({directory})=>{const engine=await createDataTools(directory);try{const query=await engine.call('query_dataset',{sql:'SELECT DISTINCT "Causal Factor" AS value FROM assessments'});assert.equal(query.rows[0].value,'Recovered correction.');await completeReview(engine);}finally{await engine.close();}}});const resumed=await second.start({package:pkg,jobId});assert.equal(resumed.jobId,jobId);const final=await settle(second,jobId);assert.equal(final.status,'complete');assert.equal(final.metrics.attempts,2);await second.close(jobId);assert.deepEqual(await fs.readdir(root),[]);
 }finally{await first?.dispose();await second?.dispose();await fs.rm(root,{recursive:true,force:true});}
});
test('lost handles reuse exact snapshots; concurrent starts cannot launch duplicate jobs; changed data is rejected',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'synthetic-whole-lock-'));let release,calls=0;const barrier=new Promise(r=>release=r);const manager=createWholeReviewJobs({root,run:async()=>{calls++;await barrier;throw Object.assign(Error('Stopped'),{code:'ABORTED'});}});
 try{const pkg=packageFixture(),first=await manager.start({package:pkg});assert.equal((await manager.start({package:pkg})).jobId,first.jobId);for(let i=0;i<100&&!calls;i++)await new Promise(r=>setTimeout(r,5));assert.equal(calls,1);const changed=packageFixture();changed.rows[0].cells.Loss='Different loss';await assert.rejects(manager.start({package:changed,jobId:first.jobId}),{code:'CLI_JOB_STALE'});const other=packageFixture();other.scope={runId:'other'};await assert.rejects(manager.start({package:other}),{code:'CLI_BUSY'});release();await settle(manager,first.jobId);
 }finally{release();await manager.dispose();await fs.rm(root,{recursive:true,force:true});}
});

test('old completed jobs must run the current quality review before reuse',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'synthetic-quality-upgrade-')),pkg=packageFixture();let calls=0,manager;
 const run=async({directory})=>{calls++;const engine=await createDataTools(directory);try{await engine.call('inspect_dataset');await completeReview(engine);}finally{await engine.close();}};
 try{manager=createWholeReviewJobs({root,run});const {jobId}=await manager.start({package:pkg});assert.equal((await settle(manager,jobId)).status,'complete');await manager.dispose();
  const file=path.join(root,jobId,'job.json'),meta=JSON.parse(await fs.readFile(file,'utf8'));delete meta.qualityPolicy;await fs.writeFile(file,JSON.stringify(meta));
  const work=path.join(root,jobId,'working.json'),state=JSON.parse(await fs.readFile(work,'utf8'));delete state.qualityPolicy;await fs.writeFile(work,JSON.stringify(state));
  manager=createWholeReviewJobs({root,run});assert.equal((await manager.status(jobId)).status,'pending');await manager.start({package:pkg,jobId});assert.equal((await settle(manager,jobId)).status,'complete');assert.equal(calls,2);
 }finally{await manager?.dispose();await fs.rm(root,{recursive:true,force:true});}
});
test('changed source or operating assumptions cannot reuse a verified snapshot',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'synthetic-context-stale-')),pkg=packageFixture();let calls=0;
 const manager=createWholeReviewJobs({root,run:async({directory})=>{calls++;const engine=await createDataTools(directory);try{await engine.call('inspect_dataset');await completeReview(engine);}finally{await engine.close();}}});
 try{const {jobId}=await manager.start({package:pkg});assert.equal((await settle(manager,jobId)).status,'complete');const changed={...pkg,context:{operationalContext:'Different synthetic task boundary and validity assumptions.'}};await assert.rejects(manager.start({package:changed,jobId}),{code:'CLI_JOB_STALE'});const fresh=await manager.start({package:changed});assert.notEqual(fresh.jobId,jobId);assert.equal((await settle(manager,fresh.jobId)).status,'complete');assert.equal(calls,2);
 }finally{await manager.dispose();await fs.rm(root,{recursive:true,force:true});}
});
