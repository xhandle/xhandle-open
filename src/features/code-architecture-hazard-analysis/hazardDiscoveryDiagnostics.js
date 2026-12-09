import {beginDiagnosticOperation,diagnosticCheckpoint} from '../../lib/diagnosticOperations';
import {diagnosticCounts} from '../../lib/diagnosticResources';
let sequence=0;
const active=new Map(),recent=[];
const keep=entry=>{recent.push(entry);if(recent.length>24)recent.shift();};
const tick=()=>Math.round(performance.now());
export function attachHazardContext(error){
 const now=tick();
 const steps=[...recent,...[...active.values()].map(entry=>({...entry,durationMs:now-entry.startedMs}))];
 const pages=[];let page='';
 for(const entry of steps){
  const line=JSON.stringify(entry)+'\n';
  if(page.length+line.length>1700){pages.push(page);page='';}
  page+=line;
 }
 if(page)pages.push(page);
 const selected=pages.slice(-3);let parent=error;
 selected.forEach((text,index)=>{const cause=new Error(`Bounded discovery trace ${index+1}/${selected.length} (times are milliseconds since workspace startup):\n${text}`);cause.stack=undefined;parent.cause=cause;parent=cause;});
 return error;
}
export function hazardCheckpoint(operation,stage,counts={},options={}){
 keep({operation,stage,atMs:tick(),counts:diagnosticCounts(counts)});
 return diagnosticCheckpoint(operation,stage,counts,options.error?{...options,error:attachHazardContext(options.error)}:options);
}
const storageNames=new Set(['SyntaxError','RangeError','TypeError','AbortError','QuotaExceededError','VersionError','InvalidStateError','NotFoundError','TransactionInactiveError','DataError','UnknownError','ConstraintError','ReadOnlyError','SecurityError']);
const storageCodes=new Set(['SOURCE_PUBLICATION_CONFLICT','STORAGE_UPGRADE_BLOCKED']);
export function hazardDiagnosticError(error){
 const detail=new Error('Saved architecture discovery failed; see the operation stage and storage error type.');
 if(storageNames.has(error?.name))detail.name=error.name;
 detail.code=storageCodes.has(error?.code)?error.code:error?.message==='Saved analysis is missing a data chunk. Restore its complete backup.'?'HAZARD_STORAGE_CHUNK_MISSING':'HAZARD_DISCOVERY_FAILED';
 return attachHazardContext(detail);
}
// The caller supplies fixed operation names and numeric counts only. Preserve
// the original exception for application behavior, but never export its payload.
export async function withHazardDiagnostic(operation,work,counts={}){
 const diagnostic=beginDiagnosticOperation(operation,counts),id=++sequence;
 if(active.size>=16)active.delete(active.keys().next().value);
 active.set(id,{id,operation,stage:'running',startedMs:tick(),counts:diagnosticCounts(counts)});
 let latest=counts;
 try{
  const result=await work(next=>{latest={...latest,...next};const entry=active.get(id);if(entry){entry.counts=diagnosticCounts(latest);entry.progressMs=tick();}diagnostic.progress(next);});
  const entry=active.get(id);if(entry)keep({...entry,stage:'complete',durationMs:tick()-entry.startedMs});
  diagnostic.finish('complete',latest);return result;
 }catch(error){
  diagnostic.finish(error?.name==='AbortError'?'canceled':'error',latest,hazardDiagnosticError(error));throw error;
 }finally{active.delete(id);}
}
