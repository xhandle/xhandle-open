import {packHazardPage,unpackHazardPage} from './hazardPageCodec';
import 'fake-indexeddb/auto';
import {openDB} from 'idb';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openBoundedHazardStore} from './boundedHazardStore';

let store,dbName;
const rows=(offset,count)=>Array.from({length:count},(_,i)=>({id:`HA-${offset+i+1}`,assessment:{applicable:i%2?'Yes':'No'},cells:{'Trace ID':'synthetic-trace'}}));
const begin=(id='first',total=3)=>store.begin({id,identity:id,scope:'synthetic-scope',total,sourceCount:1});
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
beforeEach(async()=>{dbName='bounded-test-'+Math.random();store=await openBoundedHazardStore({name:dbName});});
afterEach(()=>store.close());
test('atomic page commits, independent reload, streaming export, and idempotent retries',async()=>{
 const run=await begin();await store.commitSources(run.id,0,[{traceId:'synthetic-trace',evidence:'complete source'}]);
 await store.commitPage(run.id,0,rows(0,2));
 expect((await store.commitPage(run.id,0,rows(0,2))).committed).toBe(2);
 await expect(store.commitPage(run.id,0,[{id:'HA-1',different:true}])).rejects.toHaveProperty('code','HAZARD_RUN_CONFLICT');
 await expect(store.publish(run.id)).rejects.toThrow('incomplete');
 await store.commitPage(run.id,2,rows(2,1));await store.publish(run.id);
 store.close();store=await openBoundedHazardStore({name:dbName});
 expect((await store.authoritative('synthetic-scope')).id).toBe(run.id);
 expect(await store.readPage(run.id,1,2)).toEqual([rows(0,2)[1],rows(2,1)[0]]);
 let count=0;expect(await store.exportNDJSON(run.id,async chunk=>{count+=chunk.trim().split('\n').length;})).toBe(3);expect(count).toBe(3);
 expect(await store.source(run.id,0)).toEqual({traceId:'synthetic-trace',evidence:'complete source'});
});
test('failure between data and progress writes rolls back all rows and retains the prior complete head',async()=>{
 await begin();await store.commitSources('first',0,[{}]);await store.commitPage('first',0,rows(0,3));await store.publish('first');
 await begin('replacement');await store.commitSources('replacement',0,[{}]);
 await expect(store.commitPage('replacement',0,rows(0,2),{beforeManifest:()=>{throw new DOMException('Synthetic quota','QuotaExceededError');}})).rejects.toHaveProperty('name','QuotaExceededError');
 expect((await store.manifest('replacement')).committed).toBe(0);
 expect(await store.readPage('replacement')).toEqual([]);
 expect((await store.authoritative('synthetic-scope')).id).toBe('first');
 await store.commitPage('replacement',0,rows(0,3));await store.publish('replacement');
 expect((await store.authoritative('synthetic-scope')).id).toBe('replacement');
 expect(await store.readPage('first')).toHaveLength(3);
});
test('resume discovers partial work and rejects gaps, duplicate identities and oversized pages',async()=>{
 await begin();await store.commitSources('first',0,[{}]);await store.commitPage('first',0,rows(0,2));
 expect((await begin('first')).committed).toBe(2);
 await expect(store.commitPage('first',2,[{id:'HA-2'}])).rejects.toThrow('identity');
 await expect(store.commitPage('first',3,rows(3,1))).rejects.toHaveProperty('code','HAZARD_RUN_CONFLICT');
 await expect(store.commitPage('first',2,[{id:'HA-3',text:'x'.repeat(8*1024*1024)}])).rejects.toThrow('oversized');
 const attempts=[];for await(const run of store.attempts('synthetic-scope'))attempts.push(run.id);
 expect(attempts).toEqual(['first']);
});

test('committed page corruption is detected on bounded reload and export',async()=>{
 await begin();await store.commitSources('first',0,[{}]);await store.commitPage('first',0,rows(0,3));await store.publish('first');
 const db=await openDB(dbName),page=await db.get('pages',['first',0]);const values=await unpackHazardPage(page.packed);values[1]={id:'HA-2',changed:true};await db.put('pages',{...page,packed:await packHazardPage(values)});db.close();
 await expect(store.readPage('first',1,1)).rejects.toThrow('integrity');
 await expect(store.exportNDJSON('first',async()=>{})).rejects.toThrow('integrity');
});

test('resume selects the latest explicit regeneration independently of UUID sort order',async()=>{
 const options={identity:'same-input',scope:'synthetic-scope',total:3,sourceCount:1};
 await store.begin({...options,id:'z-older'});await store.commitSources('z-older',0,[{}]);await store.commitPage('z-older',0,rows(0,3));await store.publish('z-older');
 await store.begin({...options,id:'a-newer',regenerate:true});await store.commitSources('a-newer',0,[{}]);await store.commitPage('a-newer',0,rows(0,2));
 store.close();store=await openBoundedHazardStore({name:dbName});
 expect((await store.begin({...options,id:'unused'})).id).toBe('a-newer');
 expect((await store.authoritative('synthetic-scope')).id).toBe('z-older');
});

test('compressed pages retain complete structured evidence with no redundant row records',async()=>{
 await begin();const source={traceId:'synthetic',missing:undefined,evidence:'function synthetic_controller() { return state; }\n'.repeat(3000),flags:new Set(['synthetic']),bytes:new Uint8Array([1,2,3])};
 await store.commitSources('first',0,[source]);await store.commitPage('first',0,rows(0,3));await store.publish('first');
 expect(await store.source('first',0)).toEqual(source);
 const db=await openDB(dbName);expect(await db.count('rows')).toBe(0);const page=await db.get('sources',['first',0]);expect(page.packed.data.byteLength).toBeLessThan(page.packed.decodedBytes/10);db.close();
});

test('ordinal-v1 uncompressed pages remain readable alongside compressed pages',async()=>{
 await begin();await store.commitSources('first',0,[{}]);
 const db=await openDB(dbName);const {hazardJsonDigest}=await import('./hazardJson');const old=rows(0,2),digest=await hazardJsonDigest(old);
 const tx=db.transaction(['runs','rows','pages'],'readwrite');await tx.objectStore('runs').put({...await tx.objectStore('runs').get('first'),format:'hazard-ordinal-v1',committed:2});
 for(let ordinal=0;ordinal<2;ordinal++)await tx.objectStore('rows').put({runId:'first',ordinal,value:old[ordinal]});
 await tx.objectStore('pages').put({runId:'first',offset:0,count:2,digest});await tx.done;db.close();
 await store.commitPage('first',2,rows(2,1));await store.publish('first');expect(await store.readPage('first')).toEqual([...old,...rows(2,1)]);
});

test('family traversal follows first ordinal and rebuilds its disposable index without retaining all identities',async()=>{
 const name='family-order-'+Math.random(),store=await openBoundedHazardStore({name});
 try{await store.begin({id:'ordered',identity:'input',scope:'scope',total:3,sourceCount:1});await store.commitSources('ordered',0,[{}]);await store.commitPage('ordered',0,[{id:'HA-1',family:'z'},{id:'HA-2',family:'a'},{id:'HA-3',family:'z'}]);
 const families=[];for await(const family of store.families('ordered'))families.push(family);expect(families).toEqual(['z','a']);
 const db=await require('idb').openDB(name);await db.clear('familyOrder');db.close();const restored=[];for await(const family of store.families('ordered'))restored.push(family);expect(restored).toEqual(families);expect((await store.manifest('ordered')).familyCount).toBe(2);
 }finally{store.close();}
});

test('page progress cannot grow the bounded manifest and rejected progress rolls back its page',async()=>{
 await store.begin({id:'metadata',identity:'input',scope:'scope',total:1,sourceCount:1,metadata:{first:'x'.repeat(40000)}});await store.commitSources('metadata',0,[{}]);
 await expect(store.commitPage('metadata',0,[{id:'HA-1'}],{metadataPatch:{second:'y'.repeat(30000)}})).rejects.toThrow('Oversized run metadata');
 expect((await store.manifest('metadata')).committed).toBe(0);expect(await store.readPage('metadata')).toEqual([]);
});


test('publication reconciles analyst edits made after replacement pages were committed',async()=>{
 const row={id:'HA-1',cells:{'Trace ID':'synthetic-owner','Software Safety Requirement':'generated'}};
 await begin('first',1);await store.commitSources('first',0,[{}]);await store.commitPage('first',0,[row]);await store.publish('first');
 await begin('replacement',1);await store.commitSources('replacement',0,[{}]);await store.commitPage('replacement',0,[row]);
 await store.editCells('first',0,{'Software Safety Requirement':'Analyst update during replacement'},{expectedRevision:0});
 expect((await store.readPage('replacement'))[0].cells['Software Safety Requirement']).toBe('generated');
 await store.publish('replacement');
 expect((await store.readPage('replacement'))[0].cells['Software Safety Requirement']).toBe('Analyst update during replacement');
 expect((await store.authoritative('synthetic-scope')).id).toBe('replacement');
});

test('an edit racing the publication pass fences the head, and retry reuses committed pages',async()=>{
 const row={id:'HA-1',cells:{'Trace ID':'synthetic-owner','Safety Constraint':'generated'}};
 await begin('first',1);await store.commitSources('first',0,[{}]);await store.commitPage('first',0,[row]);await store.publish('first');
 await begin('replacement',1);await store.commitSources('replacement',0,[{}]);await store.commitPage('replacement',0,[row]);
 const readPage=store.readPage.bind(store);let edited=false;
 store.readPage=async(...args)=>{const page=await readPage(...args);if(args[0]==='replacement'&&!edited){edited=true;await store.editCells('first',0,{'Safety Constraint':'Concurrent analyst value'},{expectedRevision:0});}return page;};
 await expect(store.publish('replacement')).rejects.toHaveProperty('code','HAZARD_RUN_CONFLICT');
 expect((await store.authoritative('synthetic-scope')).id).toBe('first');
 expect((await store.manifest('replacement')).committed).toBe(1);
 store.readPage=readPage;
 const oldQuery=await store.prepareQuery('replacement',{search:'generated'});
 await store.publish('replacement');
 await expect(store.queryPage(oldQuery,0)).rejects.toThrow();
 expect((await store.readPage('replacement'))[0].cells['Safety Constraint']).toBe('Concurrent analyst value');
});

test('cancellation during ownership finalization preserves the prior head and every generated page',async()=>{
 const row={id:'HA-1',cells:{'Trace ID':'synthetic-owner','Safety Constraint':'generated'}};
 await begin('first',1);await store.commitSources('first',0,[{}]);await store.commitPage('first',0,[row]);await store.publish('first');
 await begin('replacement',1);await store.commitSources('replacement',0,[{}]);await store.commitPage('replacement',0,[row]);
 const controller=new AbortController();
 await expect(store.publish('replacement',{signal:controller.signal,onProgress:()=>controller.abort()})).rejects.toHaveProperty('name','AbortError');
 expect((await store.authoritative('synthetic-scope')).id).toBe('first');expect((await store.manifest('replacement')).committed).toBe(1);
 await store.publish('replacement');expect((await store.authoritative('synthetic-scope')).id).toBe('replacement');
});

test('byte-split commits remain atomic, idempotent and readable across page boundaries',async()=>{
 const large=rows(0,3).map(row=>({...row,assessment:{...row.assessment,narrative:'s'.repeat(1500000)}}));
 await begin();await store.commitSources('first',0,[{}]);
 await expect(store.commitPage('first',0,large,{beforeManifest:()=>{throw Error('Synthetic transaction failure');}})).rejects.toThrow('Synthetic transaction failure');
 const db=await openDB(dbName);
 try{
  expect(await db.count('pages')).toBe(0);expect((await store.manifest('first')).committed).toBe(0);
  expect((await store.commitPage('first',0,large)).committed).toBe(3);
  expect(await db.count('pages')).toBeGreaterThan(1);
  expect((await store.commitPage('first',0,large)).committed).toBe(3);
  expect(await store.readPage('first',1,2)).toEqual(large.slice(1));
  const pages=await db.getAll('pages');expect(pages.map(page=>page.count).reduce((a,b)=>a+b,0)).toBe(3);
 }finally{db.close();}
},30000);

test('byte-split source pages preserve full evidence and resume after a durable prefix',async()=>{
 const {hazardBytePages}=await import('./hazardPageBudget');
 const sources=Array.from({length:3},(_,id)=>({id,evidence:'s'.repeat(1500000)}));
 await store.begin({id:'sources',identity:'sources',scope:'scope',total:1,sourceCount:3});
 for await(const page of hazardBytePages(sources)){await store.commitSources('sources',page.offset,page.rows);break;}
 const committed=(await store.manifest('sources')).sourcesCommitted;expect(committed).toBeGreaterThan(0);expect(committed).toBeLessThan(3);
 for await(const page of hazardBytePages(sources,{offset:committed}))await store.commitSources('sources',page.offset,page.rows);
 expect(await store.readSources('sources',0,3)).toEqual(sources);
},30000);
