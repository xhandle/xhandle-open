import {packageFixture} from '../../lib/claudeCodeStpaReviewFixture.cjs';
import {sha256} from 'hash.js';
import {reviewCompletedStpaRun,prepareStpaCliReview,buildStpaReviewPackage,requestStpaCliReview} from './claudeCodeStpaReview';
jest.mock('./codeArchitectureHazardStore',()=>({resolveCodeArchitectureHazardRun:jest.fn(async r=>r),saveCodeArchitectureHazardRun:jest.fn(),getCodeArchitectureHazardRunById:jest.fn(),HAZARD_EDIT_REVISION:Symbol('revision')}));
const makeRun=(count=2)=>{const pkg=packageFixture(count);return prepareStpaCliReview({id:'run',projectId:'project',repoId:'repository',updatedAt:'2026-01-01',hazardMethod:'STPA-Textbook',architectureRowsSnapshot:[{sourceCode:'synthetic evidence'}],generatedSheets:{Summary:[pkg.columns.map(c=>c.name),...pkg.rows.map(r=>pkg.columns.map(c=>r.cells[c.name]))]}});};
function store(initial){let stored=initial;return {save:jest.fn(async next=>{stored=next;}),read:jest.fn(async()=>stored),resolve:async r=>r,closeJob:jest.fn(async()=>{}),get:()=>stored};}
const result=pkg=>({status:'complete',jobId:'synthetic-job',rows:pkg.rows,metrics:{attempts:1,analysisCalls:3}});
beforeEach(()=>{localStorage.clear();localStorage.setItem('xhandle.claudeCode.enabled','true');});
test('one job reviews a large complete dataset and publishes automatic bulk corrections once',async()=>{
 const initial=makeRun(2500),db=store(initial);const request=jest.fn(async(pkg,{onJobStarted})=>{expect(pkg.rows).toHaveLength(2500);await onJobStarted('synthetic-job');return {...result(pkg),rows:pkg.rows.map(r=>({...r,cells:{...r.cells,'Causal Factor':'Missing freshness guard.'}}))};});
 const final=await reviewCompletedStpaRun(initial,{...db,request});expect(request).toHaveBeenCalledTimes(1);expect(final.runState).toBe('complete');expect(final.postProcessingReview.strategy).toBe('whole-dataset-v1');expect(final.postProcessingReview.reviewedAssessments).toBe(2500);expect(final.generatedSheets.Summary.slice(1).every(row=>row.includes('Missing freshness guard.'))).toBe(true);expect(db.closeJob).toHaveBeenCalledWith('synthetic-job');
});
test('review progress remains indeterminate through inspection and final saving',async()=>{
 const initial=makeRun(),db=store(initial),progress=jest.fn();
 const request=async(pkg,{onJobStarted,onStatus})=>{await onJobStarted('job');onStatus({status:'running',metrics:{reviewPhase:'analyzing',elapsedMs:60000,lastActivityAt:Date.now()-20000,analysisCalls:8,changedRecords:0}});return result(pkg);};
 await reviewCompletedStpaRun(initial,{...db,request,setProgress:progress});const updates=progress.mock.calls.map(([value])=>value);
 expect(updates.some(value=>value.statusLabel==='Analyzing'&&value.indeterminate&&value.total===0)).toBe(true);
 expect(updates.some(value=>value.statusLabel==='Saving'&&value.indeterminate)).toBe(true);
 expect(updates.at(-1)).toMatchObject({statusLabel:'Complete',indeterminate:false,step:100,total:100});expect(updates.some(value=>value.step===90)).toBe(false);
});
test('durable job handle is saved before waiting and reused after a CLI outage',async()=>{
 const initial=makeRun(),db=store(initial),request=jest.fn(async(pkg,{onJobStarted})=>{await onJobStarted('saved-job');expect(db.get().postProcessingReview.jobId).toBe('saved-job');throw Object.assign(Error('CLI usage limit reached.'),{code:'CLI_RATE_LIMIT'});});
 const pending=await reviewCompletedStpaRun(initial,{...db,request});expect(pending.runState).toBe('reviewing');expect(pending.reviewRetryAt).toBeGreaterThan(Date.now());expect(db.closeJob).not.toHaveBeenCalled();
 const resume=jest.fn(async(pkg,options)=>{expect(options.jobId).toBe('saved-job');return result(pkg);});expect((await reviewCompletedStpaRun(pending,{...db,request:resume})).runState).toBe('complete');
});
test('legacy batch checkpoints preserve existing corrections but use one complete-dataset job',async()=>{
 const initial=makeRun(50),db=store(initial);initial.generatedSheets.Summary[1][initial.generatedSheets.Summary[0].indexOf('Causal Factor')]='Previously saved correction.';initial.postProcessingReview={version:'stpa-cli-review-v1',planVersion:2,remaining:['row-50']};
 const request=jest.fn(async(pkg,options)=>{expect(pkg.rows).toHaveLength(50);expect(pkg.rows[0].cells['Causal Factor']).toBe('Previously saved correction.');expect(options.jobId).toBeNull();return result(pkg);});
 expect((await reviewCompletedStpaRun(initial,{...db,request})).runState).toBe('complete');expect(request).toHaveBeenCalledTimes(1);
});
test('expired job handles reopen from the same complete saved data without generation',async()=>{
 const initial=makeRun(),db=store(initial);let calls=0;const request=jest.fn(async(pkg,options)=>{if(++calls===1)throw Object.assign(Error('Expired'),{code:'CLI_JOB_EXPIRED'});expect(options.jobId).toBeNull();return result(pkg);});expect((await reviewCompletedStpaRun(initial,{...db,request})).runState).toBe('complete');expect(request).toHaveBeenCalledTimes(2);
});
test('changed data invalidates an old job; protected inputs and broken references never publish',async()=>{
 const initial=makeRun(),db=store(initial);initial.postProcessingReview={version:'stpa-cli-review-v1',strategy:'whole-dataset-v1',jobId:'obsolete',datasetDigest:'old'};
 const request=async(pkg,{jobId})=>{expect(jobId).toBeNull();const rows=pkg.rows.map(r=>({...r,cells:{...r.cells,'Control Action':'Unmodeled'}}));return {...result(pkg),rows};};
 const pending=await reviewCompletedStpaRun(initial,{...db,request});expect(pending.runState).toBe('reviewing');expect(pending.generatedSheets.Summary[1]).toContain('Publish target');expect(db.closeJob).not.toHaveBeenCalled();
});
test('concurrent edits and abort prevent stale final publication',async()=>{
 const initial=makeRun(),db=store(initial),fresh={...initial,updatedAt:'newer'};
 expect(await reviewCompletedStpaRun(initial,{...db,read:async()=>fresh,request:async pkg=>result(pkg)})).toBe(fresh);expect(db.save).not.toHaveBeenCalled();
 const controller=new AbortController();await expect(reviewCompletedStpaRun(initial,{...db,signal:controller.signal,request:async pkg=>{controller.abort();return result(pkg);}})).rejects.toMatchObject({name:'AbortError'});expect(db.save).not.toHaveBeenCalled();
});
test('failed final save retains the completed job for publication retry',async()=>{
 const initial=makeRun(),db=store(initial);const pending=await reviewCompletedStpaRun(initial,{...db,save:async next=>{if(next.runState==='complete')throw Error('Disk unavailable');await db.save(next);},request:async(pkg,{onJobStarted})=>{await onJobStarted('complete-job');return result(pkg);}});
 expect(pending.runState).toBe('reviewing');expect(pending.postProcessingReview.jobId).toBe('complete-job');expect(db.closeJob).not.toHaveBeenCalled();
});
test('job transport sends complete data once, polls the job and never sends API credentials',async()=>{
 const pkg=buildStpaReviewPackage(makeRun()),bodies=[];localStorage.setItem('xhandle.localAIProviderSettings',JSON.stringify([{apiKey:'SYNTHETIC_PRIVATE_API_KEY'}]));
 global.fetch=jest.fn(async(url,options)=>{bodies.push({url,options});return {ok:true,json:async()=>options.method==='POST'?{jobId:'job',status:'running'}:{...result(pkg),jobId:'job'}};});const started=jest.fn();const out=await requestStpaCliReview(pkg,{onJobStarted:started});expect(out.status).toBe('complete');expect(started).toHaveBeenCalledWith('job');expect(fetch).toHaveBeenCalledTimes(2);expect(JSON.stringify(bodies)).not.toContain('SYNTHETIC_PRIVATE_API_KEY');expect(bodies.filter(v=>v.options.body)).toHaveLength(1);
});
test('an unchanged completed-job checkpoint can retry saving without losing input identity',async()=>{
 const initial=makeRun(),pkg=buildStpaReviewPackage(initial),db=store(initial);initial.postProcessingReview={version:pkg.version,strategy:'whole-dataset-v1',datasetDigest:sha256().update(JSON.stringify(pkg.rows)).digest('hex'),jobId:'retained'};
 expect((await reviewCompletedStpaRun(initial,{...db,request:async(pkg,options)=>{expect(options.jobId).toBe('retained');return result(pkg);}})).runState).toBe('complete');
});
