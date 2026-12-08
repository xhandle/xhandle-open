import {codeSourceProvenance} from '../../../src/features/code-architecture-context/codeSourceIdentity';
import {runFastCodeArchitectureHazardAnalysis} from '../../../src/features/code-architecture-hazard-analysis/fastHazardRunner';
import {openCodeArchitectureHazardDB,getLatestCodeArchitectureHazardRun,saveCodeArchitectureHazardRun} from '../../../src/features/code-architecture-hazard-analysis/codeArchitectureHazardStore';
import {prepareProjectHazardSources,projectHazardScopeId} from '../../../src/features/code-architecture-hazard-analysis/projectHazardScope';
import {hazardJsonDigest} from '../../../src/features/code-architecture-hazard-analysis/hazardJson';
import {openCbaIndexedDB,readFirstArchitectureHazardSource,XHANDLE_IDB_CBA_STORE as store} from '../../../src/features/code-architecture-assurance/codeArchitectureStorage';
import {writeRecord,rawRecord} from '../../../src/features/code-architecture-storage/chunkedRecord';
import {restoreFunctionalCsvSnapshot} from '../../../src/features/code-architecture-context/functionalModel';
const scope='cba:synthetic-capacity:synthetic/source';
const selectedComponents=()=>JSON.parse(localStorage.getItem('syntheticCsciSelection') || '[0]');
const selectedGroups=()=>selectedComponents().map(index=>JSON.stringify(['Synthetic subsystem',`Component ${index}`]));
window.csciCapacity={scope,async seed(selection=[0]){
 localStorage.setItem('syntheticCsciSelection',JSON.stringify(selection));
 const allocation=index=>({subsystem:'Synthetic subsystem',csci:`Component ${index}`,csc:'Controller'});
 const evidence={files:[{filePath:'synthetic.js',content:'synthetic implementation;\n'.repeat(200)}]};
 let rows=restoreFunctionalCsvSnapshot(Array.from({length:128000},(_,index)=>({traceId:`synthetic-${index}`,rowRef:index+1,
  from:`Producer ${index}`,to:`Consumer ${index}`,action:'Publish',fromArchitecture:allocation(index%640),toArchitecture:allocation((index+1)%640),
  hazardAnalysisEligibility:'Include',codeEvidence:evidence,functionalCsvSnapshot:{version:1,kind:'interaction'}})));
 const db=await openCbaIndexedDB();let record;
 try{record=await writeRecord(db,store,scope,rows);}finally{db.close();rows=null;}
 localStorage.setItem('xhandle.codeArchitectureProjects',JSON.stringify([{id:'synthetic-capacity',name:'Synthetic CSCI capacity',repos:[{id:'synthetic/source',repoId:'synthetic/source',owner:'synthetic',repo:'source',branch:'main'}],activeRepoId:'synthetic/source'}]));
 localStorage.setItem('xhandle.activeCodeArchitectureProjectId','synthetic-capacity');
 localStorage.setItem('xhandle.sidebarCodeArchitectureProjectsOpen','true');
 localStorage.setItem('xhandle.sidebarLocked','true');
 localStorage.setItem('xhandle.lastNonCopilotSection','code-architecture');
 localStorage.setItem(scope+':architecture-abstraction','functional');
 return {root:record.root,interactions:128000,cscis:640};
},async discover(){
 const start=performance.now(),result=await readFirstArchitectureHazardSource([scope],{catalogOnly:true});
 if(result.groups.length!==640||result.sourceRows!==128000||!result.groups.every(group=>group.count===400))throw Error('Incorrect native CSCI membership');
 return {milliseconds:performance.now()-start,groups:result.groups.length,sourceRows:result.sourceRows};
},async selected(cancel=false){
 const controller=new AbortController(),start=performance.now();
 const result=await readFirstArchitectureHazardSource([scope],{selectedKeys:new Set(selectedGroups()),signal:controller.signal,onMetrics:cancel?()=>controller.abort():undefined});
 if(result.rows.length!==selectedComponents().length*400||!result.preparedFunctional||result.rows.some(row=>!selectedComponents().some(index=>[row.fromArchitecture.csci,row.toArchitecture.csci].includes(`Component ${index}`))))throw Error('Incorrect native selected scope');
 return {milliseconds:performance.now()-start,rows:result.rows.length,unique:new Set(result.rows.map(row=>row.traceId)).size};
},async revision(){const db=await openCbaIndexedDB();try{return (await rawRecord(db,store,scope)).root;}finally{db.close();}}};

async function failureOptions(){
 const groups=selectedGroups(),qualified=groups.map(group=>JSON.stringify(['synthetic/source',group]));
 const selected=await readFirstArchitectureHazardSource([scope],{selectedKeys:new Set(groups)});
 const source=JSON.parse(localStorage.getItem('xhandle.codeArchitectureProjects'))[0].repos[0];
 const sourceMeta={...codeSourceProvenance(source),owner:source.owner,repo:source.repo,repoName:source.repoName,repoUrl:source.repoUrl,repoPath:source.repoPath,branch:source.branch,commitSha:source.commitSha,analysisContext:source.analysisContext,repoId:source.repoId,operationalContext:'',contextSources:null};
 const model=await prepareProjectHazardSources([{...selected,id:'synthetic/source',label:'synthetic/source',repoMeta:sourceMeta}],{selectedKeys:new Set(qualified)});
 return {projectId:'synthetic-capacity',cbaRows:model.rows,method:'STPA-Textbook',repoMeta:{...model.context,repoId:projectHazardScopeId('selected',qualified),repoName:'Synthetic CSCI capacity',analysisScope:{version:1,mode:'selected',csciKeys:[...qualified].sort(),sources:model.sources,relationshipCount:model.rows.length}}};
}
window.csciCapacity.checkpoints=async()=>{
 const db=await openCodeArchitectureHazardDB();
 try{
  const records=(await db.getAll('generationCheckpoints')).filter(row=>row.projectId==='synthetic-capacity'&&!JSON.parse(row.scope).boundedAttempt);
  records.sort((a,b)=>a.id.localeCompare(b.id));
  return {count:records.length,generated:records.filter(row=>row.value?.uca).length,digest:await hazardJsonDigest(records.map(({id,value})=>({id,value})))};
 }finally{db.close();}
};
window.csciCapacity.failHazardAt96=async()=>{
 const options=await failureOptions(),controller=new AbortController();
 window.csciSyntheticRequests={generation:0,applicability:0,review:0};let lastProgress,error;
 try{await runFastCodeArchitectureHazardAnalysis({...options,signal:controller.signal,setProgress:patch=>{
  lastProgress={step:patch.step,message:patch.message};
  if(patch.step>=96)controller.abort();
 }});}catch(cause){error=cause;}
 if(error?.name!=='AbortError'||lastProgress?.step!==96)throw Error('Did not reach the intended 96% finalization failure: '+error?.message+' / '+JSON.stringify(lastProgress));
 const checkpoints=await window.csciCapacity.checkpoints();
 if(checkpoints.generated!==selectedComponents().length*2800)throw Error('Expected all selected generated assessments to be checkpointed before finalization. '+JSON.stringify(checkpoints));
 const saved=await getLatestCodeArchitectureHazardRun({projectId:options.projectId,repoId:options.repoMeta.repoId});
 await saveCodeArchitectureHazardRun({...saved,runState:'incomplete',failureMessage:'Synthetic failure at 96% finalization',updatedAt:new Date().toISOString()});
 // Mimic an upgrade needing catalog discovery, without touching source rows,
 // hazard results, or generation checkpoints.
 const db=await openCbaIndexedDB();
 try{await new Promise((resolve,reject)=>{const tx=db.transaction(store,'readwrite'),request=tx.objectStore(store).openCursor(IDBKeyRange.bound(scope+':hazard-catalog:',scope+':hazard-catalog:\uffff'));
  request.onsuccess=()=>{const cursor=request.result;if(cursor){cursor.delete();cursor.continue();}};tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
 });}finally{db.close();}
 return {progress:lastProgress,checkpoints,requests:{...window.csciSyntheticRequests},runId:saved.id,selectedInteractions:selectedComponents().length*400,totalAssessments:selectedComponents().length*2800};
};
window.csciCapacity.resumeFailedHazard=async()=>{
 const options=await failureOptions();window.csciSyntheticRequests={generation:0,applicability:0,review:0};
 const previousRun=await getLatestCodeArchitectureHazardRun({projectId:options.projectId,repoId:options.repoMeta.repoId},{paged:true});
 const start=performance.now();
 const run=await runFastCodeArchitectureHazardAnalysis({...options,previousRun,boundedPipeline:{rawManifest:true,batchSize:64}});
 if(run.state!=='complete'||run.committed!==selectedComponents().length*2800||window.csciSyntheticRequests.generation!==0)throw Error('Recovery did not reuse completed assessments: '+JSON.stringify({state:run.state,committed:run.committed,requests:window.csciSyntheticRequests}));
 return {milliseconds:performance.now()-start,state:run.state,committed:run.committed,requests:{...window.csciSyntheticRequests},checkpoints:await window.csciCapacity.checkpoints()};
};

// Historical-profile checks derive every input from saved records, not fixture selections.
window.csciCapacity.savedRun=()=>getLatestCodeArchitectureHazardRun({projectId:'synthetic-capacity'},{paged:true});
window.csciCapacity.committedDigest=async(count)=>{
 const run=await window.csciCapacity.savedRun();
 const {openBoundedHazardStore,RESULT_PAGE_ROWS}=await import('../../../src/features/code-architecture-hazard-analysis/boundedHazardStore');
 const db=await openBoundedHazardStore();try{const digests=[];for(let offset=0;offset<count;offset+=RESULT_PAGE_ROWS)digests.push(await hazardJsonDigest(await db.readPage(run.id,offset,Math.min(RESULT_PAGE_ROWS,count-offset))));return hazardJsonDigest(digests);}finally{db.close();}
};
window.csciCapacity.installOfflineProvider=async()=>{
 const {fetchLLMResponse}=await import('./csci-synthetic-provider');
 const original=window.fetch.bind(window);window.csciSyntheticRequests={generation:0,applicability:0,review:0};
 window.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url,location.href);
  if(url.pathname!=='/api/chat')return original(input,init);
  const body=JSON.parse(init.body),prompt=body.messages?.find(message=>message.role==='user')?.content || body.prompt;
  const content=await fetchLLMResponse(prompt,null,null,null,{workflow:body.xhandleWorkflow});
  return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]}),{headers:{'Content-Type':'application/json'}});
 };
};
