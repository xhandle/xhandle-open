// This registry owns numeric counters only. It never owns an application value.
const resources = new Map(), guards = new Map();
let sequence = 0;
const fields = ['sourceRows','resultRows','hazardRows','nodes','edges','batchStart','batchEnd','completed','total',
  'retainedRows','loadedSources','activeWorkers','pendingSnapshots','snapshotBytes','activeTransfers',
  'transferBytes','transferFrames','maxTransferFrameBytes','metadataBytes'];
const guardFields = new Set(['graphPartLimitBytes','graphValueLimitBytes','snapshotBudgetBytes','scopedSourceLoading','activeLoadReuse','inactiveModelCleanup']);
export function diagnosticCounts(value){
  const result={};
  for(const key of fields)try{if(Number.isSafeInteger(value?.[key])&&value[key]>=0)result[key]=value[key];}catch{}
  return result;
}
export function diagnosticMemory() {
  try {
    const memory = typeof performance !== 'undefined' && performance.memory;
    const result = {};
    for (const [key,source] of [['heapUsedBytes','usedJSHeapSize'],['heapTotalBytes','totalJSHeapSize'],['heapLimitBytes','jsHeapSizeLimit']])
      if (Number.isFinite(memory?.[source])&&memory[source]>=0) result[key]=memory[source];
    return result;
  } catch { return {}; }
}
export function registerDiagnosticGuard(name,value) {
  if(guardFields.has(name)&&Number.isSafeInteger(value)&&value>=0)guards.set(name,value);
}
export function diagnosticGuardSnapshot(){return Object.fromEntries(guards);}
export function diagnosticResource(name,counts={}) {
  let enabled=false;
  try {enabled=typeof window!=='undefined'&&window.xhandleDesktop?.diagnosticsEnabled!==false&&typeof window.xhandleDesktop?.recordDiagnostic==='function';} catch {}
  if(!enabled||resources.size>=64||!(/^[a-z][a-z0-9.-]{0,60}$/).test(name))return {update(){},release(){}};
  const id=++sequence;
  resources.set(id,{owner:name,counts:diagnosticCounts(counts)});
  return {
    update(next){if(resources.has(id))resources.set(id,{owner:name,counts:diagnosticCounts(next)});},
    release(){resources.delete(id);},
  };
}
export function diagnosticResourceSnapshot() {
  const counts={retainedRows:0,loadedSources:0,activeWorkers:0,pendingSnapshots:0,snapshotBytes:0,activeTransfers:0,maxTransferFrameBytes:0};
  const owners=[];
  for(const entry of resources.values()){
    owners.push({owner:entry.owner,counts:{...entry.counts}});
    for(const key of Object.keys(counts))counts[key]=key==='maxTransferFrameBytes'?Math.max(counts[key],entry.counts[key]||0):counts[key]+(entry.counts[key]||0);
  }
  return {counts,owners};
}
