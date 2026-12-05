const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {atomic,digest}=require('./stpaWholeReviewTools.cjs');
const contract=()=>import('../src/lib/claudeCodeStpaReviewContract.mjs');
const failure=(code,message)=>Object.assign(new Error(message),{code});
function createWholeReviewJobs({run,root=path.join(os.tmpdir(),'xhandle-stpa-whole-jobs-'+(process.getuid?.()??'local')),ttlMs=24*60*60*1000}={}){
 const jobs=new Map();let running=null;
 const exit=()=>{for(const job of jobs.values())job.controller?.abort();};
 const terminate=()=>{exit();process.exit(0);};
 process.once('SIGTERM',terminate);process.once('SIGINT',terminate);process.once('exit',exit);
 const ready=async()=>{await fs.mkdir(root,{recursive:true,mode:0o700});if((await fs.lstat(root)).isSymbolicLink())throw failure('CLI_UNAVAILABLE','Private review storage is unavailable.');await fs.chmod(root,0o700);};
 const folder=id=>{if(typeof id!=='string'||!/^[-a-f0-9]{36}$/.test(id))throw failure('CLI_JOB_EXPIRED','The saved review job is unavailable.');return path.join(root,id);};
 const writeMeta=job=>atomic(path.join(job.directory,'job.json'),job.meta);
 const load=async id=>{if(jobs.has(id))return jobs.get(id);let meta;try{meta=JSON.parse(await fs.readFile(path.join(folder(id),'job.json'),'utf8'));}catch{throw failure('CLI_JOB_EXPIRED','The saved review job is unavailable.');}
  const job={id,directory:folder(id),meta};jobs.set(id,job);return job;};
 const prune=async()=>{await ready();for(const entry of await fs.readdir(root,{withFileTypes:true})){if(!entry.isDirectory()||!/^[-a-f0-9]{36}$/.test(entry.name))continue;const job=jobs.get(entry.name);if(job?.controller)continue;try{const file=path.join(root,entry.name,'job.json'),meta=JSON.parse(await fs.readFile(file,'utf8'));if(Date.now()-meta.touchedAt>ttlMs){let alive=false;try{if(meta.status==='running')process.kill(meta.ownerPid,0);alive=meta.status==='running';}catch{}if(!alive){await fs.rm(path.join(root,entry.name),{recursive:true,force:true});jobs.delete(entry.name);}}}catch{}}};
 const timer=setInterval(()=>prune().catch(()=>{}),60000);timer.unref?.();
 async function execute(job){
  running=job.id;job.controller=new AbortController();job.meta={...job.meta,status:'running',attemptStartedAt:Date.now(),ownerPid:process.pid,touchedAt:Date.now(),error:null,attempts:(job.meta.attempts||0)+1};await writeMeta(job);
  const started=Date.now();
  try{
   await run({directory:job.directory,signal:job.controller.signal});
   if(job.meta.format==='ordinal-v1'){
    const {openOrdinalReview,get}=require('./ordinalStpaReviewStore.cjs'),db=openOrdinalReview(job.directory,{readOnly:true});let state;try{state=get(db,'progress');}finally{db.close();}
    const policy=await contract();if(!state.completed||state.qualityPolicy!==policy.STPA_REVIEW_QUALITY_VERSION)throw failure('CLI_REVIEW_RETRY','Whole-dataset review remains pending.');
    const validation=await require('./ordinalStpaReviewTools.cjs').validateOrdinalReview(job.directory);if(!validation.valid)throw failure('CLI_REVIEW_RETRY','Whole-dataset review has data-integrity findings.');
    job.meta.qualityPolicy=policy.STPA_REVIEW_QUALITY_VERSION;job.meta.status='complete';job.meta.outputDigest=digest([job.meta.inputDigest,state.revision]);job.meta.reviewedRows=validation.totalRows;return;
   }
   const state=JSON.parse(await fs.readFile(path.join(job.directory,'working.json'),'utf8'));
   const policy=await contract();
   if(!state.completed||state.qualityPolicy!==policy.STPA_REVIEW_QUALITY_VERSION)throw failure('CLI_REVIEW_RETRY','The whole-dataset review will continue from its saved corrections.');
   const original=JSON.parse(await fs.readFile(path.join(job.directory,'dataset.json'),'utf8'));
   policy.validateWholeReview(original,state.rows);
   job.meta.qualityPolicy=policy.STPA_REVIEW_QUALITY_VERSION;job.meta.status='complete';job.meta.outputDigest=digest(state.rows);
  }catch(error){job.meta.status='pending';job.meta.errorAt=Date.now();job.meta.error={code:/^CLI_|^ABORTED$/.test(error.code||'')?error.code:'CLI_REVIEW_RETRY',message:/^CLI_|^ABORTED$/.test(error.code||'')?error.message:'The whole-dataset review will retry from saved work.'};}
  finally{job.meta.cliMs=(job.meta.cliMs||0)+Date.now()-started;job.meta.touchedAt=Date.now();job.controller=null;running=null;await writeMeta(job);}
 }
 async function startImpl({package:pkg,jobId}){
  const {assertPackage,STPA_REVIEW_QUALITY_VERSION}=await contract();assertPackage(pkg);await ready();
  const inputDigest=digest(pkg.rows),contextDigest=digest(pkg.context||{}),scope=JSON.stringify(pkg.scope||{});
  // Recover a job whose handle could not be persisted before navigation/shutdown.
  if(!jobId)for(const entry of await fs.readdir(root,{withFileTypes:true})){if(!entry.isDirectory()||!/^[-a-f0-9]{36}$/.test(entry.name))continue;try{const meta=JSON.parse(await fs.readFile(path.join(root,entry.name,'job.json'),'utf8'));if(meta.scope===scope&&[meta.inputDigest,meta.outputDigest].includes(inputDigest)){const actualContext=meta.contextDigest||digest(JSON.parse(await fs.readFile(path.join(root,entry.name,'dataset.json'),'utf8')).context||{});if(actualContext===contextDigest){jobId=entry.name;break;}}}catch{}}
  let job;
  if(jobId){job=await load(jobId);if(!job.meta.contextDigest)job.meta.contextDigest=digest(JSON.parse(await fs.readFile(path.join(job.directory,'dataset.json'),'utf8')).context||{});if(job.meta.contextDigest!==contextDigest||job.meta.scope!==scope||![job.meta.inputDigest,job.meta.outputDigest].includes(inputDigest))throw failure('CLI_JOB_STALE','The STPA changed. Restart its review against the saved results.');
   if(job.meta.status==='complete'&&job.meta.qualityPolicy!==STPA_REVIEW_QUALITY_VERSION){job.meta.status='pending';await writeMeta(job);}
   if(job.controller||job.meta.status==='complete')return {jobId:job.id,status:job.meta.status};
   if(job.meta.status==='running'&&job.meta.ownerPid!==process.pid){try{process.kill(job.meta.ownerPid,0);throw failure('CLI_BUSY','This whole-dataset review is already running.');}catch(error){if(error.code==='CLI_BUSY')throw error;}}
  }
  if(running)throw failure('CLI_BUSY','Another whole-dataset review is running. Saved work will retry automatically.');
  if(!job){const id=crypto.randomUUID(),directory=folder(id);await fs.mkdir(directory,{mode:0o700});job={id,directory,meta:{scope,inputDigest,contextDigest,totalRows:pkg.rows.length,createdAt:Date.now(),touchedAt:Date.now(),status:'pending',ownerPid:process.pid}};
   try{await atomic(path.join(directory,'dataset.json'),pkg);await writeMeta(job);jobs.set(id,job);}catch(error){await fs.rm(directory,{recursive:true,force:true});throw error;}}
  // Reserve synchronously before yielding so two starts never launch competing jobs.
  running=job.id;job.work=execute(job).catch(()=>{running=null;job.controller=null;job.meta.status='pending';job.meta.error={code:'CLI_UNAVAILABLE',message:'Private review storage is temporarily unavailable.'};});
  return {jobId:job.id,status:'running'};
 }
 async function status(id){const job=await load(id);job.meta.touchedAt=Date.now();
  if(!job.controller&&job.meta.status==='complete'&&job.meta.qualityPolicy!==(await contract()).STPA_REVIEW_QUALITY_VERSION){job.meta.status='pending';await writeMeta(job);}let progress={};try{progress=JSON.parse(await fs.readFile(path.join(job.directory,'progress.json'),'utf8'));}catch{}
  const result={jobId:id,status:job.controller?'running':job.meta.status,error:job.meta.error,metrics:{cliMs:(job.meta.cliMs||0)+(job.controller?Math.max(0,Date.now()-(job.meta.attemptStartedAt||Date.now())):0),elapsedMs:Math.max(0,Date.now()-job.meta.createdAt),reviewPhase:job.meta.status==='complete'?'complete':job.meta.status==='pending'?'waiting':progress.lastActivityAt>=job.meta.attemptStartedAt?(progress.reviewPhase||'preparing'):'preparing',lastActivityAt:Math.max(progress.lastActivityAt||0,job.meta.errorAt||0,job.meta.createdAt||0,job.meta.attemptStartedAt||0),attempts:job.meta.attempts||0,analysisCalls:progress.analysisCalls||0,correctionCalls:progress.correctionCalls||0,changedRecords:progress.changedRecords||0,totalRows:progress.totalRows||job.meta.totalRows||0,genericFallbackInitial:progress.genericFallbackInitial??null,genericFallbackRemaining:progress.genericFallbackRemaining??null,toolErrors:progress.toolErrors||0,lastToolError:progress.lastToolError||null}};
  if(job.meta.format==='ordinal-v1'){
   const {openOrdinalReview,get}=require('./ordinalStpaReviewStore.cjs'),db=openOrdinalReview(job.directory,{readOnly:true});try{const progress=get(db,'progress');return {...result,format:'ordinal-v1',progress,datasetDigest:job.meta.outputDigest,totalOrdinals:db.prepare('SELECT coalesce(max(ordinal),-1)+1 AS total FROM review_rows').get().total,metrics:{...result.metrics,...progress,totalRows:job.meta.reviewedRows||job.meta.totalRows}};}finally{db.close();}
  }
  if(result.status==='complete'){const original=JSON.parse(await fs.readFile(path.join(job.directory,'dataset.json'),'utf8')),state=JSON.parse(await fs.readFile(path.join(job.directory,'working.json'),'utf8'));(await contract()).validateWholeReview(original,state.rows);result.rows=state.rows;result.datasetDigest=job.meta.outputDigest;}
  return result;
 }
 async function stop(id){const job=await load(id);job.controller?.abort();await job.work;return {stopped:true};}
 async function close(id){const job=await load(id);if(job.controller)throw failure('CLI_BUSY','Stop the running review before removing its workspace.');if(job.meta.status!=='complete')return {retained:true};jobs.delete(id);await fs.rm(job.directory,{recursive:true,force:true});return {closed:true};}
 let starting=false;const start=async input=>{if(starting)throw failure('CLI_BUSY','Another review is being prepared. Retry automatically.');starting=true;try{return await startImpl(input);}finally{starting=false;}};
 async function prepareOrdinal({header,jobId}){
  await ready();const inputDigest=digest(header);
  // Recover a committed upload even if the renderer died before saving its handle.
  if(!jobId)for(const entry of await fs.readdir(root,{withFileTypes:true})){
   if(!entry.isDirectory()||!/^[-a-f0-9]{36}$/.test(entry.name))continue;
   try{const meta=JSON.parse(await fs.readFile(path.join(root,entry.name,'job.json'),'utf8'));if(meta.format==='ordinal-v1'&&meta.inputDigest===inputDigest){jobId=entry.name;break;}}catch{}
  }
  let job=jobId?await load(jobId):null;
  if(job && (job.meta.format!=='ordinal-v1'||job.meta.inputDigest!==inputDigest))throw failure('CLI_JOB_STALE','The review manifest changed.');
  if(!job){const id=crypto.randomUUID(),directory=folder(id);await fs.mkdir(directory,{mode:0o700});job={id,directory,meta:{format:'ordinal-v1',inputDigest,scope:JSON.stringify(header.scope),totalRows:header.total,status:'uploading',createdAt:Date.now(),touchedAt:Date.now(),ownerPid:process.pid}};
   await require('./ordinalStpaReviewStore.cjs').createOrdinalReview(directory,header);await atomic(path.join(directory,'dataset.json'),{...header,format:'ordinal-v1'});await writeMeta(job);jobs.set(id,job);
  }
  job.meta.touchedAt=Date.now();await writeMeta(job);
  const {openOrdinalReview,get}=require('./ordinalStpaReviewStore.cjs'),db=openOrdinalReview(job.directory,{readOnly:true});try{return {jobId:job.id,progress:get(db,'progress')};}finally{db.close();}
 }
 async function uploadOrdinal(id,kind,offset,values){const job=await load(id);if(job.meta.format!=='ordinal-v1'||job.controller)throw failure('CLI_BUSY','The review is not accepting input pages.');const progress=await require('./ordinalStpaReviewStore.cjs').ingestOrdinalPage(job.directory,kind,offset,values);job.meta.touchedAt=Date.now();await writeMeta(job);return progress;}
 async function startOrdinal(id){const job=await load(id);if(job.meta.format!=='ordinal-v1')throw failure('CLI_JOB_STALE','Expected a paged review job.');if(job.meta.status==='complete'&&job.meta.qualityPolicy!==(await contract()).STPA_REVIEW_QUALITY_VERSION){job.meta.status='pending';await writeMeta(job);}
  if(job.controller||job.meta.status==='complete')return {jobId:id,status:job.meta.status};
  if(job.meta.status==='running'&&job.meta.ownerPid!==process.pid){try{process.kill(job.meta.ownerPid,0);throw failure('CLI_BUSY','This whole-dataset review is already running.');}catch(error){if(error.code==='CLI_BUSY')throw error;}}
  if(running)throw failure('CLI_BUSY','Another review is running.');
  const {openOrdinalReview,get,put}=require('./ordinalStpaReviewStore.cjs'),db=openOrdinalReview(job.directory);try{const header=get(db,'header'),progress=get(db,'progress');if(progress.rows!==header.total||progress.sources!==header.sourceCount)throw failure('CLI_REVIEW_RETRY','Review input upload is incomplete.');put(db,'progress',{...progress,status:'reviewing'});}finally{db.close();}
  running=id;job.work=execute(job).catch(()=>{running=null;job.controller=null;job.meta.status='pending';});return {jobId:id,status:'running'};
 }
 async function ordinalPage(id,offset,limit){const job=await load(id);if(job.meta.format!=='ordinal-v1'||job.meta.status!=='complete')throw failure('CLI_REVIEW_RETRY','Review output is not complete.');return require('./ordinalStpaReviewStore.cjs').ordinalReviewPage(job.directory,offset,limit);}
 return {start,status,stop,close,prepareOrdinal,uploadOrdinal,startOrdinal,ordinalPage,dispose:async()=>{clearInterval(timer);process.removeListener('SIGTERM',terminate);process.removeListener('SIGINT',terminate);process.removeListener('exit',exit);for(const job of jobs.values())await stop(job.id);}};
}
module.exports={createWholeReviewJobs};
