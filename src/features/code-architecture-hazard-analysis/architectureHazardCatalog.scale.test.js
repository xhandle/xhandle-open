import {IDBFactory,IDBKeyRange} from 'fake-indexeddb';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {performance} from 'perf_hooks';
import {openCbaIndexedDB,readFirstArchitectureHazardSource,XHANDLE_IDB_CBA_STORE as store} from '../code-architecture-assurance/codeArchitectureStorage';
import {writeRecord,rawRecord} from '../code-architecture-storage/chunkedRecord';
import {restoreFunctionalCsvSnapshot} from '../code-architecture-context/functionalModel';

// Deliberately synthetic capacity benchmark. Opt in because fixture publication
// and full Functional preparation are substantially heavier than unit tests.
const scaleTest=process.env.XHANDLE_CSCI_SCALE==='1'?test:test.skip;
scaleTest('discovers and selects a saved 640-CSCI / 128000-interaction Functional architecture',async()=>{
 global.indexedDB=new IDBFactory();global.IDBKeyRange=IDBKeyRange;
 global.structuredClone=value=>deserialize(serialize(value));global.TextEncoder=TextEncoder;
 Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});
 const scope='cba:synthetic-capacity:source',count=128000,csciCount=640;
 const evidence={files:[{filePath:'synthetic.js',content:'synthetic implementation;\n'.repeat(200)}]};
 const allocation=index=>({subsystem:'Synthetic subsystem',csci:`Component ${index}`,csc:'Controller'});
 process.stdout.write('Synthetic CSCI capacity: generating fixture\n');
 let rows=restoreFunctionalCsvSnapshot(Array.from({length:count},(_,index)=>({
  traceId:`synthetic-${index}`,rowRef:index+1,from:`Producer ${index}`,to:`Consumer ${index}`,action:'Publish',
  fromArchitecture:allocation(index%csciCount),toArchitecture:allocation((index+1)%csciCount),
  hazardAnalysisEligibility:'Include',codeEvidence:evidence,functionalCsvSnapshot:{version:1,kind:'interaction'},
 })));
 process.stdout.write('Synthetic CSCI capacity: publishing fixture\n');
 const db=await openCbaIndexedDB();
 const measurements={interactions:count,cscis:csciCount};
 let phase='fixture',reads=0,writes=0,evidenceReads=0,maxGap=0,last=performance.now();
 // fake-indexeddb retains every completed transaction and scans that history
 // for scheduling. Retire finished emulator bookkeeping only; leave all active
 // transactions and database contents intact. This is not a native-OS benchmark.
 const heartbeat=setInterval(()=>{
  db._rawDatabase.transactions=db._rawDatabase.transactions.filter(tx=>tx._state!=='finished');
  const now=performance.now();maxGap=Math.max(maxGap,now-last);last=now;
 },20);
 const prototype=Object.getPrototypeOf(db.transaction(store).objectStore(store));
 const get=prototype.get,put=prototype.put;
 const trackedGet=function(key){
  reads++;const request=get.call(this,key);
  if(phase==='cold'||phase==='warm')request.addEventListener('success',()=>{
   if(typeof request.result?.value==='string' && request.result.value.includes('synthetic implementation;'))evidenceReads++;
  });
  return request;
 };
 prototype.get=trackedGet;
 prototype.put=function(...args){writes++;return put.apply(this,args);};
 const measure=async(name,operation)=>{
  phase=name;reads=0;writes=0;maxGap=0;last=performance.now();const start=last;
  const result=await operation();
  measurements[name]={milliseconds:Math.round(performance.now()-start),reads,writes,maxHeartbeatGapMs:Math.round(maxGap),heapBytes:process.memoryUsage().heapUsed};
  process.stdout.write('Synthetic CSCI capacity '+name+' '+JSON.stringify(measurements[name])+'\n');
  return result;
 };
 try{
  await measure('fixture',()=>writeRecord(db,store,scope,rows));rows=null;
  const original=await rawRecord(db,store,scope);
  const cold=await measure('cold',()=>readFirstArchitectureHazardSource([scope],{catalogOnly:true}));
  expect(cold.groups).toHaveLength(csciCount);expect(cold.sourceRows).toBe(count);
  expect(cold.groups.every(group=>group.count===400)).toBe(true);expect(cold.rows).toBeUndefined();
  expect(evidenceReads).toBe(0);
  const warm=await measure('warm',()=>readFirstArchitectureHazardSource([scope],{catalogOnly:true}));
  expect(warm.groups).toEqual(cold.groups);expect(evidenceReads).toBe(0);
  expect(measurements.warm.reads).toBeLessThan(100);expect(measurements.warm.writes).toBe(0);
  expect(measurements.cold.milliseconds).toBeLessThan(60000);
  expect(measurements.warm.milliseconds).toBeLessThan(5000);
  const selectedKey=JSON.stringify(['Synthetic subsystem','Component 0']);
  const controller=new AbortController();
  const deadline=setTimeout(()=>controller.abort(),120000);
  let selected;
  try{selected=await measure('selection',()=>readFirstArchitectureHazardSource([scope],{selectedKeys:new Set([selectedKey]),signal:controller.signal}));}
  finally{clearTimeout(deadline);}
  expect(selected.rows).toHaveLength(400);expect(selected.preparedFunctional).toBe(true);
  expect(selected.rows.every(row=>row.fromArchitecture.csci==='Component 0'||row.toArchitecture.csci==='Component 0')).toBe(true);
  expect(new Set(selected.rows.map(row=>row.traceId)).size).toBe(400);
  const reopened=await measure('selectionWarm',()=>readFirstArchitectureHazardSource([scope],{selectedKeys:new Set([selectedKey])}));
  expect(reopened.rows).toEqual(selected.rows);expect(measurements.selectionWarm.writes).toBe(0);
  expect(measurements.selectionWarm.milliseconds).toBeLessThan(5000);
  expect(await rawRecord(db,store,scope)).toEqual(original);
  process.stdout.write('Synthetic CSCI capacity complete '+JSON.stringify(measurements)+'\n');
 }finally{clearInterval(heartbeat);prototype.get=get;prototype.put=put;db.close();}
},1800000);
