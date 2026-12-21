import {IDBFactory,IDBKeyRange} from 'fake-indexeddb';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openCbaIndexedDB,writeCbaRowsToIndexedDB,readFirstArchitectureHazardSource,XHANDLE_IDB_CBA_STORE as store} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord,rawRecord} from '../code-architecture-storage/chunkedRecord';
import {buildFunctionalModelRows,restoreFunctionalCsvSnapshot} from '../code-architecture-context/functionalModel';
import {prepareProjectHazardSources,selectProjectHazardRows} from './projectHazardScope';
import {buildCodeArchitectureHazardInput} from './codeArchitectureHazardUtils';
const scope='cba:synthetic:source',allocation=csci=>({subsystem:'Control',csci});
const make=(index,from='Selected',to=from)=>({traceId:`trace-${index}`,rowRef:index+1,from:`From ${index}`,to:`To ${index}`,action:'Command',fromArchitecture:allocation(from),toArchitecture:allocation(to),architecture:allocation(from),hazardAnalysisEligibility:'Include',codeEvidence:{files:[{filePath:`src/${index}.js`,content:`source-${index} `.repeat(3000)}]}});
const original={indexedDB:global.indexedDB,IDBKeyRange:global.IDBKeyRange,structuredClone:global.structuredClone,TextEncoder:global.TextEncoder,crypto:global.crypto};
beforeEach(()=>{global.indexedDB=new IDBFactory();global.IDBKeyRange=IDBKeyRange;global.structuredClone=value=>deserialize(serialize(value));global.TextEncoder=TextEncoder;global.crypto=webcrypto;});
afterEach(()=>{Object.assign(global,original);jest.restoreAllMocks();});
const keys=csci=>new Set([JSON.stringify(['Control',csci])]);

test('warm picker and selected reads never retrieve unrelated evidence chunks',async()=>{
 const rows=[make(0),make(1,'Selected','Other'),make(2,'Other')];
 expect(await writeCbaRowsToIndexedDB(scope,rows)).toBe(true);
 const db=await openCbaIndexedDB();const probe=db.transaction(store).objectStore(store),prototype=Object.getPrototypeOf(probe),originalGet=prototype.get,seen=[];db.close();
 jest.spyOn(prototype,'get').mockImplementation(function(key){seen.push(key);return originalGet.call(this,key);});
 const catalog=await readFirstArchitectureHazardSource([scope],{catalogOnly:true});
 expect(catalog.rows).toBeUndefined();expect(catalog.groups.map(g=>g.count).sort()).toEqual([2,2]);
 expect(seen.filter(key=>String(key).includes(':$part:')).length).toBeLessThan(10);
 const result=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
 expect(result.rows).toEqual(rows.slice(0,2));expect(result.rows[1].toArchitecture.csci).toBe('Other');
 // Find the chunk containing the unrelated unique source text and verify it
 // was not fetched by either picker or scoped loader.
 const verify=await openCbaIndexedDB();const values=await new Promise(resolve=>{const request=verify.transaction(store).objectStore(store).getAll();request.onsuccess=()=>resolve(request.result);});verify.close();
 const unrelated=values.filter(item=>typeof item.value==='string' && item.value.includes('source-2 source-2')).map(item=>item.key);
 expect(unrelated.length).toBeGreaterThan(0);expect(unrelated.some(key=>seen.includes(key))).toBe(false);
 const both=await readFirstArchitectureHazardSource([scope],{selectedKeys:new Set([...keys('Selected'),...keys('Other')])});expect(both.rows).toHaveLength(3);
});

test('indexed Functional selections match full-model projection, traceability and one-scenario input',async()=>{
 const rows=restoreFunctionalCsvSnapshot([make(0),make(1,'Selected','Other'),make(2,'Other')].map(row=>({...row,functionalCsvSnapshot:{version:1,kind:'interaction'}})));
 expect(await writeCbaRowsToIndexedDB(scope,rows)).toBe(true);
 const result=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
 expect(result.preparedFunctional).toBe(true);
 const expected=buildFunctionalModelRows(rows).filter(row=>row.fromArchitecture.csci==='Selected'||row.toArchitecture.csci==='Selected');
 expect(result.rows).toEqual(expected);
 const old=await prepareProjectHazardSources([{id:'source',label:'Synthetic',repoMeta:{},rows}]);
 const key=JSON.stringify(['source',JSON.stringify(['Control','Selected'])]);
 const selected=await prepareProjectHazardSources([{...result,id:'source',label:'Synthetic',repoMeta:{}}],{selectedKeys:new Set([key])});
 expect(selected.rows).toEqual(selectProjectHazardRows(old,'single',[key]));
 const input=buildCodeArchitectureHazardInput({cbaRows:selected.rows,operationalContexts:[{id:'one',scenario:'Scenario one',mode:'Normal'},{id:'two',scenario:'Scenario two',mode:'Normal'}],selectedOperationalContextId:'one'});
 expect(new Set(input.tableRows.map(row=>row.operationalContextId))).toEqual(new Set(['one']));
 expect(input.tableRows).toHaveLength(expected.length*7);
});

test('revision changes, empty/deleted primaries, alias fallback and cancellation preserve source isolation',async()=>{
 await writeCbaRowsToIndexedDB(scope,[make(0)]);
 const first=await readFirstArchitectureHazardSource([scope],{catalogOnly:true});
 await writeCbaRowsToIndexedDB(scope,[make(1,'Replacement')]);
 const second=await readFirstArchitectureHazardSource([scope],{catalogOnly:true});expect(second.revision).not.toBe(first.revision);
 expect(second.groups[0].label).toContain('Replacement');
 const empty=scope+'-empty';await writeCbaRowsToIndexedDB(empty,[]);
 expect((await readFirstArchitectureHazardSource([empty,scope],{catalogOnly:true})).groups).toEqual([]);
 expect((await readFirstArchitectureHazardSource([scope+'-missing',scope],{catalogOnly:true})).groups).toHaveLength(1);
 const db=await openCbaIndexedDB();await putRawRecord(db,store,`${empty}:storage-deleted`,true);db.close();
 expect((await readFirstArchitectureHazardSource([empty,scope],{catalogOnly:true})).groups).toEqual([]);
 const controller=new AbortController();controller.abort();await expect(readFirstArchitectureHazardSource([scope],{signal:controller.signal})).rejects.toHaveProperty('name','AbortError');
});

test('cold chunked catalogs and monolithic legacy migration preserve the saved source',async()=>{
 const legacy=scope+'-legacy',rows=[make(0),make(1,'Other')];
 const db=await openCbaIndexedDB();await putRawRecord(db,store,legacy,rows);db.close();
 const result=await readFirstArchitectureHazardSource([legacy],{selectedKeys:keys('Selected')});expect(result.rows).toEqual([rows[0]]);
 const verify=await openCbaIndexedDB();expect((await rawRecord(verify,store,legacy)).format).toBe('xhandle-json-tree-v1');verify.close();
});

test('cold Functional catalog retains implementation dependencies and exact global source indices',async()=>{
 const rows=restoreFunctionalCsvSnapshot([make(0,'Selected','Other'),make(1,'Other'),make(2,'Other')].map(row=>({...row,functionalCsvSnapshot:{version:1,kind:'interaction'}}))).map(row=>{
  const {importedSnapshot,importedTraceId,...model}=row.functionalAbstraction;return {...row,functionalAbstraction:model};
 });
 rows[1].functionalAbstraction={...rows[1].functionalAbstraction,source:rows[0].functionalAbstraction.source,target:null,disposition:'internal',kind:'internal'};
 const db=await openCbaIndexedDB();const {writeRecord}=require('../code-architecture-storage/chunkedRecord');await writeRecord(db,store,scope,rows);db.close();
 const selected=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
 const expected=buildFunctionalModelRows(rows).filter(row=>row.fromArchitecture.csci==='Selected'||row.toArchitecture.csci==='Selected');
 expect(selected.rows).toEqual(expected);
 const interaction=selected.rows.find(row=>!row.functionalModel.internal);
 expect(interaction.functionalModel.sourceIndices).toEqual([0,1]);expect(interaction.functionalModel.sourceTraceIds).toContain('trace-1');
 expect(interaction.codeEvidence.files).toEqual(expect.arrayContaining(rows[1].codeEvidence.files));
});

test('foreign lineage and stale Functional input are rejected without rewriting the saved rows',async()=>{
 const rows=restoreFunctionalCsvSnapshot([make(0)].map(row=>({...row,functionalCsvSnapshot:{version:1,kind:'interaction'}})));
 rows[0].action='Changed without reprocessing';
 const db=await openCbaIndexedDB();const {writeRecord}=require('../code-architecture-storage/chunkedRecord');await writeRecord(db,store,scope,rows);db.close();
 expect((await readFirstArchitectureHazardSource([scope],{catalogOnly:true})).groups).toHaveLength(1);
 expect((await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')})).error).toMatch(/Functional processing/);
 const foreign=scope+'-foreign',other=await openCbaIndexedDB();await writeRecord(other,store,foreign,[{...make(0),lineage:{scope:'cba:another-project:source'}}]);other.close();
 await expect(readFirstArchitectureHazardSource([foreign],{catalogOnly:true})).rejects.toThrow(/another project/);
});

test('catalog construction participates in deletion/cleanup barriers',async()=>{
 const {withArchitectureStorageCleanup,architectureStorageBusy,flushProjectArchitectureWrites,beginArchitectureStorageWork}=require('../code-architecture-assurance/codeArchitectureStorage');
 await writeCbaRowsToIndexedDB(scope,[make(0)]);
 const pending=readFirstArchitectureHazardSource([scope],{catalogOnly:true});
 expect(architectureStorageBusy(scope)).toBe(true);
 expect(()=>beginArchitectureStorageWork(scope)).toThrow(/in progress/);
 await expect(withArchitectureStorageCleanup(scope,async()=>{})).rejects.toThrow(/in progress/);
 await flushProjectArchitectureWrites('synthetic');await pending;
 expect(architectureStorageBusy(scope)).toBe(false);
});

test('legacy rows without trace IDs keep global source row references after selection',async()=>{
 const rows=Array.from({length:10},(_,index)=>({from:'Producer '+index,to:'Consumer',action:'Command',architecture:allocation(index===8?'Selected':'Other')}));
 await writeCbaRowsToIndexedDB(scope,rows);
 const result=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
 const full=await prepareProjectHazardSources([{id:'source',label:'Synthetic',repoMeta:{},rows}]);
 const key=JSON.stringify(['source',JSON.stringify(['Control','Selected'])]);
 const selected=await prepareProjectHazardSources([{...result,id:'source',label:'Synthetic',repoMeta:{}}]);
 expect(selected.rows).toEqual(selectProjectHazardRows(full,'single',[key]));expect(result.sourceIndices).toEqual([8]);
});

test('legacy format preparation cannot change the baseline of a running architecture analysis',async()=>{
 const {beginArchitectureStorageWork}=require('../code-architecture-assurance/codeArchitectureStorage');
 const rows=[make(0)],db=await openCbaIndexedDB();await putRawRecord(db,store,scope,rows);db.close();
 const release=beginArchitectureStorageWork(scope);
 try{await expect(readFirstArchitectureHazardSource([scope],{catalogOnly:true})).rejects.toThrow(/pending architecture analysis/);}
 finally{release();}
 const verify=await openCbaIndexedDB();expect(await rawRecord(verify,store,scope)).toEqual(rows);verify.close();
});

test('selected rows share immutable stored evidence while retaining independent row objects',async()=>{
 const evidence={files:[{filePath:'shared.js',content:'shared implementation '.repeat(3000)}]};
 const rows=[{...make(0),codeEvidence:evidence},{...make(1),codeEvidence:evidence}];
 await writeCbaRowsToIndexedDB(scope,rows);
 const selected=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
 expect(selected.rows).toEqual(rows);expect(selected.rows[0]).not.toBe(selected.rows[1]);
 expect(selected.rows[0].codeEvidence.files).toBe(selected.rows[1].codeEvidence.files);expect(Object.isFrozen(selected.rows[0].codeEvidence.files)).toBe(true);
});

test.each([false,true])('cold picker builds only category summaries without membership or projected records: functional=%s',async functional=>{
 const input=[make(0),make(1,'Selected','Other'),make(2,'Other')];
 const rows=functional?restoreFunctionalCsvSnapshot(input.map(row=>({...row,functionalCsvSnapshot:{version:1,kind:'interaction'}}))):input;
 const db=await openCbaIndexedDB();
 const {writeRecord}=require('../code-architecture-storage/chunkedRecord');
 await writeRecord(db,store,scope,rows);
 const before=await rawRecord(db,store,scope);
 const records=await new Promise(resolve=>{const request=db.transaction(store).objectStore(store).getAll();request.onsuccess=()=>resolve(request.result);});
 const evidenceKeys=new Set(records.filter(item=>typeof item.value==='string' && item.value.includes('source-0 source-0')).map(item=>item.key));
 expect(evidenceKeys.size).toBeGreaterThan(0);
 const prototype=Object.getPrototypeOf(db.transaction(store).objectStore(store));
 const originalPut=prototype.put,written=[],reads=[];
 const originalGet=prototype.get;
 jest.spyOn(prototype,'get').mockImplementation(function(key){reads.push(key);return originalGet.call(this,key);});
 jest.spyOn(prototype,'put').mockImplementation(function(value,...args){written.push(value.key);return originalPut.call(this,value,...args);});
 try{
  const outline=await readFirstArchitectureHazardSource([scope],{catalogOnly:true});
  expect(outline.groups.map(group=>group.count).sort()).toEqual([2,2]);
  expect(reads.some(key=>evidenceKeys.has(key))).toBe(false);
  expect(written.length).toBeGreaterThan(0);
  expect(written.every(key=>key.includes(':hazard-summary:v1:'))).toBe(true);
  expect(await rawRecord(db,store,scope)).toEqual(before);
  const selected=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
  expect([...selected.groups].sort((a,b)=>a.key.localeCompare(b.key))).toEqual([...outline.groups].sort((a,b)=>a.key.localeCompare(b.key)));
  expect(selected.rows).toHaveLength(2);
 }finally{db.close();}
});

test('cold Functional selection never reads unrelated evidence and warm selection reuses prepared groups',async()=>{
 const rows=restoreFunctionalCsvSnapshot([make(0),make(1,'Selected','Other'),make(2,'Other')].map(row=>({...row,functionalCsvSnapshot:{version:1,kind:'interaction'}})));
 const db=await openCbaIndexedDB();const {writeRecord}=require('../code-architecture-storage/chunkedRecord');
 await writeRecord(db,store,scope,rows);
 const records=await new Promise(resolve=>{const request=db.transaction(store).objectStore(store).getAll();request.onsuccess=()=>resolve(request.result);});
 const unrelated=new Set(records.filter(item=>typeof item.value==='string' && item.value.includes('source-2 source-2')).map(item=>item.key));
 const prototype=Object.getPrototypeOf(db.transaction(store).objectStore(store)),get=prototype.get,put=prototype.put,reads=[],writes=[];
 jest.spyOn(prototype,'get').mockImplementation(function(key){reads.push(key);return get.call(this,key);});
 jest.spyOn(prototype,'put').mockImplementation(function(value,...args){writes.push(value.key);return put.call(this,value,...args);});
 try{
  const first=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
  expect(first.rows).toEqual(buildFunctionalModelRows(rows).filter(row=>row.fromArchitecture.csci==='Selected'||row.toArchitecture.csci==='Selected'));
  expect(reads.some(key=>unrelated.has(key))).toBe(false);
  expect(writes.filter(key=>key.includes(':hazard-projection:v5:')&&!key.includes(':$part:'))).toHaveLength(2);
  reads.length=0;writes.length=0;
  const warm=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
  expect(warm.rows).toEqual(first.rows);expect(writes).toEqual([]);
  expect(reads.some(key=>unrelated.has(key))).toBe(false);
  const replacement=restoreFunctionalCsvSnapshot([{...make(0),action:'Replacement',functionalCsvSnapshot:{version:1,kind:'interaction'}}]);
  await writeRecord(db,store,scope,replacement);
  const updated=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
  expect(updated.revision).not.toBe(first.revision);expect(updated.rows[0].action).toBe('Replacement');
 }finally{db.close();}
});

test('stale supporting implementation rejects the entire selected Functional scope',async()=>{
 const rows=restoreFunctionalCsvSnapshot([make(0,'Selected','Other'),make(1,'Other')].map(row=>({...row,functionalCsvSnapshot:{version:1,kind:'interaction'}}))).map(row=>{
  const {importedSnapshot,importedTraceId,...model}=row.functionalAbstraction;return {...row,functionalAbstraction:model};
 });
 rows[1].functionalAbstraction={...rows[1].functionalAbstraction,source:rows[0].functionalAbstraction.source,target:null,disposition:'internal',kind:'internal'};
 rows[1].action='Changed implementation';
 const db=await openCbaIndexedDB();const {writeRecord}=require('../code-architecture-storage/chunkedRecord');
 try{
  await writeRecord(db,store,scope,rows);const before=await rawRecord(db,store,scope);
  const result=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
  expect(result.rows).toEqual([]);expect(result.error).toMatch(/Functional processing/);
  expect(await rawRecord(db,store,scope)).toEqual(before);
 }finally{db.close();}
});

test('canceling selected preparation preserves the source and a retry produces complete rows',async()=>{
 const rows=restoreFunctionalCsvSnapshot([make(0),make(1)].map(row=>({...row,functionalCsvSnapshot:{version:1,kind:'interaction'}})));
 await writeCbaRowsToIndexedDB(scope,rows);
 const db=await openCbaIndexedDB(),controller=new AbortController();
 try{
  const before=await rawRecord(db,store,scope);
  await expect(readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected'),signal:controller.signal,onMetrics:()=>controller.abort()})).rejects.toMatchObject({name:'AbortError'});
  expect(await rawRecord(db,store,scope)).toEqual(before);
  const result=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
  expect(result.rows).toEqual(buildFunctionalModelRows(rows));
 }finally{db.close();}
});

test('native Functional grouping keeps all direct and internal support indices in the selected projection',async()=>{
 const rows=restoreFunctionalCsvSnapshot([make(0,'Selected','Other'),make(1,'Selected','Other'),make(2,'Other')].map(row=>({...row,functionalCsvSnapshot:{version:1,kind:'interaction'}}))).map(row=>{
  const {importedSnapshot,importedTraceId,...model}=row.functionalAbstraction;return {...row,functionalAbstraction:model};
 });
 rows[1].functionalAbstraction={...rows[1].functionalAbstraction,source:rows[0].functionalAbstraction.source,target:rows[0].functionalAbstraction.target};
 rows[2].functionalAbstraction={...rows[2].functionalAbstraction,source:rows[0].functionalAbstraction.source,target:null,disposition:'internal',kind:'internal'};
 const db=await openCbaIndexedDB();const {writeRecord}=require('../code-architecture-storage/chunkedRecord');
 try{
  await writeRecord(db,store,scope,rows);
  const selected=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
  expect(selected.rows).toEqual(buildFunctionalModelRows(rows).filter(row=>row.fromArchitecture.csci==='Selected'||row.toArchitecture.csci==='Selected'));
  const interaction=selected.rows.find(row=>!row.functionalModel.internal);
  expect(interaction.functionalModel.directSourceIndices).toEqual([0,1]);
  expect(interaction.functionalModel.sourceIndices).toEqual([0,1,2]);
 }finally{db.close();}
});

test('cold picker persists only a summary; detailed indexing is deferred until selection',async()=>{
 const rows=restoreFunctionalCsvSnapshot([make(0,'Selected','Other'),make(1,'Other'),make(2,'Selected')].map(row=>({...row,functionalCsvSnapshot:{version:1,kind:'interaction'}})));
 const db=await openCbaIndexedDB();const {writeRecord}=require('../code-architecture-storage/chunkedRecord');
 await writeRecord(db,store,scope,rows);
 const original=await rawRecord(db,store,scope);
 const storedKeys=()=>new Promise((resolve,reject)=>{const request=db.transaction(store).objectStore(store).getAllKeys();request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
 const summary=await readFirstArchitectureHazardSource([scope],{catalogOnly:true});
 expect(summary.groups.map(group=>group.count).sort()).toEqual([2,2]);
 const before=await storedKeys();
 expect(before.some(key=>key.includes(':hazard-summary:v1:'))).toBe(true);
 expect(before.some(key=>key.includes(':hazard-membership:')||key.includes(':hazard-projection:'))).toBe(false);
 const selected=await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')});
 expect(selected.rows).toEqual(buildFunctionalModelRows(rows).filter(row=>row.fromArchitecture.csci==='Selected'||row.toArchitecture.csci==='Selected'));
 expect((await storedKeys()).some(key=>key.includes(':hazard-membership:'))).toBe(true);
 expect(await rawRecord(db,store,scope)).toEqual(original);db.close();
});

test('summary batches preserve membership across batch boundaries and reject missing row chunks',async()=>{
 const rows=Array.from({length:260},(_,index)=>make(index,index%2?'Other':'Selected'));
 const db=await openCbaIndexedDB();const {writeRecord,iterateRecordArrayDescriptors}=require('../code-architecture-storage/chunkedRecord');
 const record=await writeRecord(db,store,scope,rows);
 const result=await readFirstArchitectureHazardSource([scope],{catalogOnly:true});
 expect(result.groups.map(group=>group.count)).toEqual([130,130]);
 const broken=scope+'-broken';await putRawRecord(db,store,broken,record);
 for await(const descriptor of iterateRecordArrayDescriptors(db,store,record)){
  await putRawRecord(db,store,descriptor.root,null);break;
 }
 await expect(readFirstArchitectureHazardSource([broken],{catalogOnly:true})).rejects.toThrow(/missing a data chunk/);
 db.close();
});

test('discovery trace distinguishes a cold metadata scan from a summary cache hit',async()=>{
 const {writeRecord}=require('../code-architecture-storage/chunkedRecord');
 const db=await openCbaIndexedDB();await writeRecord(db,store,scope,[make(0)]);db.close();
 const recordDiagnostic=jest.fn();window.xhandleDesktop={recordDiagnostic};
 try{
  await readFirstArchitectureHazardSource([scope],{catalogOnly:true});
  let events=recordDiagnostic.mock.calls.map(([event])=>event);
  for(const operation of ['wait-writes','open-database','read-source','read-v4-cache','read-summary-cache','scan-metadata','build-summary','save-summary','verify-revision'])expect(events.some(event=>event.operation==='hazard.catalog.'+operation&&event.stage==='complete')).toBe(true);
  expect(events.find(event=>event.operation==='hazard.catalog.scan-metadata'&&event.stage==='complete').counts.sourceRows).toBe(1);
  recordDiagnostic.mockClear();await readFirstArchitectureHazardSource([scope],{catalogOnly:true});
  events=recordDiagnostic.mock.calls.map(([event])=>event);
  expect(events.some(event=>event.operation==='hazard.catalog.summary-cache-hit')).toBe(true);
  expect(events.some(event=>event.operation==='hazard.catalog.scan-metadata')).toBe(false);
  expect(JSON.stringify(events)).not.toContain(scope);
 }finally{delete window.xhandleDesktop;}
});

test.each([true,false])('legacy outline reuse requires the exact architecture revision: %s',async matching=>{
 const {ensureArchitectureHazardCatalog}=require('./architectureHazardCatalog');
 const {writeRecord}=require('../code-architecture-storage/chunkedRecord');
 await writeCbaRowsToIndexedDB(scope,[make(0)]);
 const db=await openCbaIndexedDB();
 try{
  const record=await rawRecord(db,store,scope),suffix=record.root.split(':$part:').pop();
  await putRawRecord(db,store,`${scope}:hazard-catalog:v4:${suffix}`,null);
  await putRawRecord(db,store,`${scope}:hazard-summary:v1:${suffix}`,null);
  await writeRecord(db,store,`${scope}:hazard-catalog:v3:${suffix}`,{version:3,root:matching?record.root:'stale',functional:false,sourceRows:150000,
   groups:Array.from({length:640},(_,i)=>({key:String(i),label:`Synthetic ${i}`,count:400,entriesRecord:{format:'xhandle-json-tree-v1',root:'must-not-read'}}))});
  const onProgress=jest.fn();
  const catalog=await ensureArchitectureHazardCatalog(db,store,scope,record,{catalogOnly:true,onProgress});
  expect(catalog.groups).toHaveLength(matching?640:1);
  if(matching){expect(onProgress).not.toHaveBeenCalled();expect(catalog.groups[0]).not.toHaveProperty('entriesRecord');}
  else expect(onProgress).toHaveBeenCalled();
  // Detailed selection ignores the legacy projection and validates current rows.
  expect((await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected')})).rows).toEqual([make(0)]);
 }finally{db.close();}
});

test.each([true,false])('whole-source reads preserve evidence and order without per-link cache writes, functional=%s',async functional=>{
 const input=[make(0),make(1,'Selected','Other'),make(2,'Other')];
 const rows=functional?restoreFunctionalCsvSnapshot(input.map(row=>({...row,functionalCsvSnapshot:{version:1,kind:'interaction'}}))):input;
 const {prepareArchitecturePublication,recoverArchitecturePublication}=require('../code-architecture-assurance/codeArchitectureStorage');
 const checkpoint='functional-decomposition-checkpoint:'+scope+':synthetic';
 await prepareArchitecturePublication(scope,rows,{fingerprint:'synthetic',scope},{},checkpoint,[]);
 await recoverArchitecturePublication(scope,checkpoint,undefined,{summaryOnly:true});
 const db=await openCbaIndexedDB();
 try{
  const prototype=Object.getPrototypeOf(db.transaction(store).objectStore(store));
  const put=jest.spyOn(prototype,'put'),onProgress=jest.fn();
  const result=await readFirstArchitectureHazardSource([scope],{onProgress});
  expect(onProgress).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
  expect(result.groups.map(group=>group.count)).toEqual([2,2]);
  expect(result.preparedFunctional).toBe(functional);
  expect(result.rows).toEqual(functional?buildFunctionalModelRows(rows):rows);
  expect(result.sourceIndices).toEqual(functional?[]:[0,1,2]);
  const controller=new AbortController();
  await expect(readFirstArchitectureHazardSource([scope],{signal:controller.signal,onMetrics:()=>controller.abort()})).rejects.toHaveProperty('name','AbortError');
 }finally{db.close();}
});

test('whole-source batches share immutable evidence across page boundaries and reject stale Functional inputs',async()=>{
 const first=make(0);
 const rows=Array.from({length:130},(_,i)=>({...first,traceId:String(i),rowRef:i+1}));
 await writeCbaRowsToIndexedDB(scope,rows);
 const result=await readFirstArchitectureHazardSource([scope]);
 expect(result.rows.map(row=>row.traceId)).toEqual(rows.map(row=>row.traceId));
 expect(result.rows[129].codeEvidence.files).toBe(result.rows[0].codeEvidence.files);
 expect(Object.isFrozen(result.rows[0].codeEvidence.files)).toBe(true);
 const stale=restoreFunctionalCsvSnapshot([{...first,functionalCsvSnapshot:{version:1,kind:'interaction'}}]);
 stale[0].action='Changed';
 await writeCbaRowsToIndexedDB(scope,stale);
 const invalid=await readFirstArchitectureHazardSource([scope]);
 expect(invalid.rows).toEqual([]);
 expect(invalid.error).toMatch(/Functional processing/);
});

test('reports completed row batches against the correct source and selection totals',async()=>{
 const rows=Array.from({length:130},(_,i)=>({...make(i,i<3?'Selected':'Other'),codeEvidence:undefined}));
 expect(await writeCbaRowsToIndexedDB(scope,rows)).toBe(true);
 const onRows=jest.fn();
 await readFirstArchitectureHazardSource([scope],{onRows});
 expect(onRows.mock.calls).toEqual([[128,130],[130,130]]);
 onRows.mockClear();
 await readFirstArchitectureHazardSource([scope],{selectedKeys:keys('Selected'),onRows});
 expect(onRows.mock.calls).toEqual([[3,3]]);
});
