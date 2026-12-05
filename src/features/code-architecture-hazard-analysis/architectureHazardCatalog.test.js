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
 expect((await readFirstArchitectureHazardSource([scope],{catalogOnly:true})).error).toMatch(/Functional processing/);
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
