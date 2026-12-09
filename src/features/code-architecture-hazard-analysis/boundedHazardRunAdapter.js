import {abortableHazardTask} from './abortableHazardTask';
import {openBoundedHazardStore,BOUNDED_HAZARD_DB} from './boundedHazardStore';
import {PAGED_HAZARD} from './hazardRowIndex';
export const ORDINAL_HAZARD='__xhandleOrdinalHazard';
export const isOrdinalHazard=run=>Boolean(run?.[ORDINAL_HAZARD]);
export function ordinalRunDescriptor(run){
 if(!run || run.clearedSnapshot)return null;
 return {...run.metadata,id:run.id,sourceRunId:run.id,createdAt:run.createdAt,updatedAt:run.updatedAt || run.completedAt || run.createdAt,
  runState:run.state!=='complete' && run.metadata.requiresCliReview && run.committed===run.total?'reviewing':run.state,totalAssessments:run.total,validatedAssessments:run.committed,hazardGenerationMode:'bounded',
  [ORDINAL_HAZARD]:{format:run.format,scope:run.scope,identity:run.identity,revision:run.revision||0},
  [PAGED_HAZARD]:{kind:'ordinal',generation:run.id,revision:`${run.id}:${run.revision||0}:${run.committed}`,total:run.committed,headers:run.metadata.headers || [],details:[]}};
}
const matches=(run,filters)=>!run.clearedSnapshot && Object.entries(filters).every(([key,value])=>value==null || value==='' || String(run.metadata[key]??run[key]??'')===String(value));
export async function readOrdinalRun(id){const store=await openBoundedHazardStore();try{return ordinalRunDescriptor(await store.manifest(id));}finally{store.close();}}
export async function latestOrdinalRun(filters,{signal}={}){
 const check=()=>{if(signal?.aborted)throw new DOMException('Hazard discovery cancelled.','AbortError');};
 return abortableHazardTask(async()=>{
 check();const store=await openBoundedHazardStore();
 let closed=false;const close=()=>{if(!closed){closed=true;store.close();}};
 signal?.addEventListener('abort',close,{once:true});
 try{
 check();
  let latest;for await(const run of store.attempts()){check();if(matches(run,filters) && (!latest || (run.updatedAt||run.createdAt)>(latest.updatedAt||latest.createdAt)))latest=run;}
  check();
  if(!latest)return null;
  if(latest.state!=='complete' && latest.previousCompleted){const prior=await store.manifest(latest.previousCompleted);check();if(prior)return {...ordinalRunDescriptor(prior),pendingAttempt:ordinalRunDescriptor(latest)};}
  return ordinalRunDescriptor(latest);
 }finally{signal?.removeEventListener('abort',close);close();}
 },signal);
}
export async function listOrdinalRuns(filters){if(typeof indexedDB==='undefined')return [];const store=await openBoundedHazardStore();try{const runs=[];for await(const run of store.attempts())if(matches(run,filters))runs.push(ordinalRunDescriptor(run));return runs;}finally{store.close();}}
export async function deleteOrdinalRuns(filters){if(typeof indexedDB==='undefined')return 0;if(indexedDB.databases && !(await indexedDB.databases()).some(db=>db.name===BOUNDED_HAZARD_DB))return 0;const store=await openBoundedHazardStore();try{let count=0;for await(const run of store.attempts())if(Object.entries(filters).every(([key,value])=>value==null||value===''||String(run.metadata[key]??run[key]??'')===String(value))){await store.remove(run.id);count++;}return count;}finally{store.close();}}
export function notifyOrdinalRun(run){
 try{window.dispatchEvent(new CustomEvent('xhandle:code-architecture-hazard-analysis:changed',{detail:{projectId:run.metadata.projectId,repoId:run.metadata.repoId,runId:run.id}}));}catch{}
}

export async function legacyVisibleAfterOrdinalReset(run){
 if(!run || typeof indexedDB==='undefined' || indexedDB.databases && !(await indexedDB.databases()).some(db=>db.name===BOUNDED_HAZARD_DB))return true;
 const store=await openBoundedHazardStore();try{const reset=await store.readReset({projectId:run.projectId,repoId:run.repoId});return !reset || reset.restored || String(run.updatedAt||run.createdAt||'')>reset.createdAt;}finally{store.close();}
}
