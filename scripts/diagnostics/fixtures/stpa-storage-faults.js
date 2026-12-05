import {openBoundedHazardStore} from '../../../src/features/code-architecture-hazard-analysis/boundedHazardStore';
export async function testOrdinalStorageFaults(){
 const name='synthetic-ordinal-fault-'+crypto.randomUUID(),store=await openBoundedHazardStore({name}),scope='synthetic-fault';
 const row=n=>({id:`HA-${n}`,cells:{'Trace ID':`synthetic-${n}`,'Safety Constraint':'The controller shall preserve the saved constraint.'},assessment:{applicable:'Yes'}});
 const assert=(value,message)=>{if(!value)throw Error(message);};
 try{
  await store.begin({id:'previous',identity:'previous-input',scope,total:1,sourceCount:1});await store.commitSources('previous',0,[{code:'complete synthetic source'}]);await store.commitPage('previous',0,[row(1)]);await store.publish('previous');
  await store.begin({id:'replacement',identity:'replacement-input',scope,total:2,sourceCount:1,regenerate:true});await store.commitSources('replacement',0,[{code:'complete synthetic replacement source'}]);await store.commitPage('replacement',0,[row(1)]);
  const put=IDBObjectStore.prototype.put;let fault=false;
  IDBObjectStore.prototype.put=function(value,...args){if(this.name==='runs' && value.id==='replacement' && value.committed===2){fault=true;throw new DOMException('Synthetic quota fault after data write.','QuotaExceededError');}return put.call(this,value,...args);};
  let failed=false;try{await store.commitPage('replacement',1,[row(2)]);}catch(error){failed=error.name==='QuotaExceededError';}finally{IDBObjectStore.prototype.put=put;}
  assert(fault&&failed,'Quota fault was not exercised');assert((await store.manifest('replacement')).committed===1,'Manifest advanced after failed transaction');assert((await store.readPage('replacement',0,2)).length===1,'Failed data write became visible');assert((await store.authoritative(scope)).id==='previous','Failed replacement displaced completed head');
  let rejected=false;try{await store.publish('replacement');}catch{rejected=true;}assert(rejected,'Missing result was published');
  await store.commitPage('replacement',1,[row(2)]);await store.commitPage('replacement',1,[row(2)]);assert((await store.manifest('replacement')).committed===2,'Retry duplicated a result');await store.publish('replacement');assert((await store.authoritative(scope)).id==='replacement','Successful replacement was not published');
  return {passed:true,committed:2,reloaded:(await store.readPage('replacement',0,2)).length,checks:['Real IndexedDB quota fault between data and progress writes','Atomic rollback','Prior completed head preserved','Incomplete publication rejected','Idempotent page retry']};
 }finally{store.close();await new Promise((resolve,reject)=>{const request=indexedDB.deleteDatabase(name);request.onsuccess=resolve;request.onerror=()=>reject(request.error);});}
}
