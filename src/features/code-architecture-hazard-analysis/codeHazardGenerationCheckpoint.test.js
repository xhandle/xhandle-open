import 'fake-indexeddb/auto';
import {openDB} from 'idb';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {createCodeHazardCheckpoint} from './codeHazardGenerationCheckpoint';
import {openCodeArchitectureHazardDB} from './codeArchitectureHazardStore';
import {clearOrganizationPromptCache} from '../organization-profile/organizationPromptContext';
jest.mock('./codeArchitectureHazardStore',()=>({openCodeArchitectureHazardDB:jest.fn()}));

test('hazard checkpoints invalidate enabled profile changes while preserving disabled-profile work',async()=>{
 const priorCrypto=global.crypto,priorEncoder=global.TextEncoder,priorClone=global.structuredClone;
 global.structuredClone=value=>deserialize(serialize(value));global.TextEncoder=TextEncoder;Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});
 localStorage.clear();clearOrganizationPromptCache();
 const db=await openDB('checkpoint-profile-test',1,{upgrade(database){database.createObjectStore('generationCheckpoints',{keyPath:'id'}).createIndex('scope','scope');}});openCodeArchitectureHazardDB.mockResolvedValue(db);
 const scope={projectId:'profile-project',repoId:'r'},basis={row:1};
 try{
  const disabled=await createCodeHazardCheckpoint(scope);await disabled.write(basis,{policy:'disabled'});
  const save=text=>localStorage.setItem('xhandle.organizationProfile',JSON.stringify({enabled:true,markdown:'---\norganization: Hazard fixture\nprofile_version: 1.0\nstatus: approved\n---\n# Engineering Rules\n'+text}));
  save('Use policy A.');const first=await createCodeHazardCheckpoint(scope);expect(await first.read(basis)).toBeUndefined();await first.write(basis,{policy:'A'});
  expect(await (await createCodeHazardCheckpoint(scope)).read(basis)).toEqual({policy:'A'});
  save('Use policy B.');expect(await (await createCodeHazardCheckpoint(scope)).read(basis)).toBeUndefined();
  localStorage.removeItem('xhandle.organizationProfile');expect(await (await createCodeHazardCheckpoint(scope)).read(basis)).toEqual({policy:'disabled'});
 }finally{db.close();localStorage.clear();clearOrganizationPromptCache();Object.defineProperty(global,'crypto',{value:priorCrypto,configurable:true});global.TextEncoder=priorEncoder;global.structuredClone=priorClone;}
});

test('bulk checkpoint I/O preserves individual-key compatibility, scope and cancellation',async()=>{
  const priorCrypto=global.crypto, priorEncoder=global.TextEncoder, priorClone=global.structuredClone;
  global.structuredClone=value=>deserialize(serialize(value));
  Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});
  global.TextEncoder=TextEncoder;
  const db=await openDB('checkpoint-bulk-test',1,{upgrade(database){database.createObjectStore('generationCheckpoints',{keyPath:'id'}).createIndex('scope','scope');}});
  openCodeArchitectureHazardDB.mockResolvedValue(db);
  try {
    const scope={projectId:'a',repoId:'r'}, bases=[{row:1},{row:2}];
    const checkpoint=await createCodeHazardCheckpoint(scope);
    await checkpoint.write(bases[0],{applicable:'Yes'});
    expect(await checkpoint.readMany(bases)).toEqual([{applicable:'Yes'},undefined]);
    await checkpoint.writeMany(bases.map((basis,index)=>({basis,value:{index}})));
    expect(await checkpoint.read(bases[1])).toEqual({index:1});
    const reloaded=await createCodeHazardCheckpoint(scope);
    expect(await reloaded.readMany([{row:1},{row:2}])).toEqual([{index:0},{index:1}]);
    const isolated=await createCodeHazardCheckpoint({...scope,projectId:'b'});
    expect(await isolated.readMany(bases)).toEqual([undefined,undefined]);
    const controller=new AbortController();
    const cancelled=await createCodeHazardCheckpoint(scope,{signal:controller.signal});controller.abort();
    await expect(cancelled.writeMany([{basis:bases[0],value:'wrong'}])).rejects.toHaveProperty('name','AbortError');
    expect(await reloaded.read(bases[0])).toEqual({index:0});
  } finally {
    db.close();
    Object.defineProperty(global,'crypto',{value:priorCrypto,configurable:true});global.TextEncoder=priorEncoder;global.structuredClone=priorClone;
  }
});

// Reproduce request rejection plus a separate tx.done rejection, including a
// synchronous second-request failure. Jest fails on unhandled rejections.
describe('checkpoint transaction failures',()=>{
 let priorCrypto,priorEncoder;
 beforeEach(()=>{
  priorCrypto=global.crypto;priorEncoder=global.TextEncoder;
  Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});global.TextEncoder=TextEncoder;
  jest.spyOn(console,'warn').mockImplementation(()=>{});
 });
 afterEach(()=>{
  Object.defineProperty(global,'crypto',{value:priorCrypto,configurable:true});global.TextEncoder=priorEncoder;jest.restoreAllMocks();
 });
 function failingTransaction(error,controller){
  let rejectDone,rejectFirst,count=0;
  const done=new Promise((_resolve,reject)=>{rejectDone=reject;});
  const first=new Promise((_resolve,reject)=>{rejectFirst=reject;});
  const invoke=()=>{
   if(++count===1)return first;
   controller?.abort();
   rejectFirst(new DOMException('Request aborted','AbortError'));
   rejectDone(new DOMException('Transaction aborted','AbortError'));
   throw error;
  };
  return {done,store:{get:invoke,put:invoke},abort:()=>{rejectDone(new DOMException('aborted','AbortError'));}};
 }
 test.each(['readMany','writeMany'])('%s retries a transient transaction failure once and observes all rejections',async operation=>{
  const native=new DOMException('inactive','TransactionInactiveError');
  const good={done:Promise.resolve(),store:{get:async id=>({value:id}),put:jest.fn(async()=>{})}};
  const db={transaction:jest.fn().mockReturnValueOnce(failingTransaction(native)).mockReturnValue(good)};
  openCodeArchitectureHazardDB.mockResolvedValue(db);
  const cache=await createCodeHazardCheckpoint({projectId:'recover'});
  const bases=[{row:1},{row:2}];
  const result=await cache[operation](operation==='readMany'?bases:bases.map(basis=>({basis,value:'saved'})));
  expect(db.transaction).toHaveBeenCalledTimes(2);
  if(operation==='readMany')expect(result).toHaveLength(2);
  else expect(good.store.put).toHaveBeenCalledTimes(2);
 });
 test('persistent aborts stop after one retry and preserve the original cause',async()=>{
  const native=Object.freeze(new DOMException('inactive','TransactionInactiveError'));
  const db={transaction:jest.fn(()=>failingTransaction(native))};openCodeArchitectureHazardDB.mockResolvedValue(db);
  const cache=await createCodeHazardCheckpoint({projectId:'bounded'});
  await expect(cache.writeMany([{basis:{row:1},value:1},{basis:{row:2},value:2}])).rejects.toBe(native);
  expect(db.transaction).toHaveBeenCalledTimes(2);
 });
 test('quota errors are propagated without retry',async()=>{
  const native=new DOMException('full','QuotaExceededError');
  const db={transaction:jest.fn(()=>failingTransaction(native))};openCodeArchitectureHazardDB.mockResolvedValue(db);
  const cache=await createCodeHazardCheckpoint({projectId:'quota'});
  await expect(cache.readMany([{row:1},{row:2}])).rejects.toBe(native);
  expect(db.transaction).toHaveBeenCalledTimes(1);
 });
 test('user cancellation during a failed transaction is never retried',async()=>{
  const controller=new AbortController();
  const db={transaction:jest.fn(()=>failingTransaction(new DOMException('inactive','TransactionInactiveError'),controller))};
  openCodeArchitectureHazardDB.mockResolvedValue(db);
  const cache=await createCodeHazardCheckpoint({projectId:'cancel'},{signal:controller.signal});
  await expect(cache.readMany([{row:1},{row:2}])).rejects.toHaveProperty('name','AbortError');
  expect(db.transaction).toHaveBeenCalledTimes(1);
 });
});

test('closed connection is reopened without changing checkpoint scope',async()=>{
 const priorCrypto=global.crypto,priorEncoder=global.TextEncoder;
 Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});global.TextEncoder=TextEncoder;
 const warn=jest.spyOn(console,'warn').mockImplementation(()=>{});
 try{
  const stale={transaction:()=>{throw new DOMException('closed','InvalidStateError');}};
  const put=jest.fn(async()=>{}),fresh={transaction:()=>({done:Promise.resolve(),store:{put}})};
  openCodeArchitectureHazardDB.mockResolvedValueOnce(stale).mockResolvedValueOnce(fresh);
  const cache=await createCodeHazardCheckpoint({projectId:'reopen',repoId:'repo'});
  await cache.write({row:1},'result');expect(put).toHaveBeenCalledWith(expect.objectContaining({projectId:'reopen',repoId:'repo',value:'result'}));
 }finally{warn.mockRestore();Object.defineProperty(global,'crypto',{value:priorCrypto,configurable:true});global.TextEncoder=priorEncoder;}
});
test('bulk reads bound hashing and transaction request counts',async()=>{
 const priorCrypto=global.crypto,priorEncoder=global.TextEncoder;
 Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});global.TextEncoder=TextEncoder;
 try{
  const counts=[];
  openCodeArchitectureHazardDB.mockResolvedValue({transaction:()=>{const i=counts.push(0)-1;return {done:Promise.resolve(),store:{get:async()=>{counts[i]++;return {value:'saved'};}}};}});
  const cache=await createCodeHazardCheckpoint({projectId:'large'});
  expect(await cache.readMany(Array.from({length:130},(_,row)=>({row})))).toHaveLength(130);
  expect(counts).toEqual([48,48,34]);
 }finally{Object.defineProperty(global,'crypto',{value:priorCrypto,configurable:true});global.TextEncoder=priorEncoder;}
});
test('retiring a checkpoint owner aborts its active write transaction before commit',async()=>{
 const priorCrypto=global.crypto,priorEncoder=global.TextEncoder;
 Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});global.TextEncoder=TextEncoder;
 try{
  let started,rejectRequest,rejectDone;
  const writing=new Promise(resolve=>{started=resolve;});
  const request=new Promise((_,reject)=>{rejectRequest=reject;});
  const done=new Promise((_,reject)=>{rejectDone=reject;});
  const abort=jest.fn(()=>{rejectRequest(new DOMException('retired','AbortError'));rejectDone(new DOMException('retired','AbortError'));});
  openCodeArchitectureHazardDB.mockResolvedValue({transaction:()=>({done,abort,store:{put:()=>{started();return request;}}})});
  const controller=new AbortController(),cache=await createCodeHazardCheckpoint({projectId:'owner'},{signal:controller.signal});
  const result=cache.write({row:1},'old');const assertion=expect(result).rejects.toHaveProperty('name','AbortError');
  await writing;controller.abort();await assertion;expect(abort).toHaveBeenCalled();
 }finally{Object.defineProperty(global,'crypto',{value:priorCrypto,configurable:true});global.TextEncoder=priorEncoder;}
});

test('streaming checkpoint hashing restores records written with the legacy JSON digest',async()=>{
 const cryptoDescriptor=Object.getOwnPropertyDescriptor(global,'crypto'),priorEncoder=global.TextEncoder,priorClone=global.structuredClone;
 Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));
 localStorage.clear();clearOrganizationPromptCache();
 const db=await openDB('checkpoint-legacy-stream-test',1,{upgrade(database){database.createObjectStore('generationCheckpoints',{keyPath:'id'}).createIndex('scope','scope');}});
 openCodeArchitectureHazardDB.mockResolvedValue(db);
 try{
  const scopeParts={projectId:'synthetic-legacy',repoId:'synthetic'},scope=JSON.stringify(scopeParts);
  const basis={stage:'applicability-v7-coverage-independent',context:{text:'界😀'},source:{id:'HA-1',evidence:'source '.repeat(20000)}};
  const id=require('crypto').createHash('sha256').update(JSON.stringify(['stpa-performance-v1',scope,basis])).digest('hex');
  await db.put('generationCheckpoints',{id,scope,value:{applicable:'No',rationale:'Legacy saved decision'}});
  const checkpoint=await createCodeHazardCheckpoint(scopeParts);
  expect(await checkpoint.read(basis)).toEqual({applicable:'No',rationale:'Legacy saved decision'});
  await checkpoint.write(basis,{applicable:'Yes',rationale:'Updated decision'});
  expect((await db.get('generationCheckpoints',id)).value.applicable).toBe('Yes');
  expect(await db.count('generationCheckpoints')).toBe(1);
 }finally{
  db.close();localStorage.clear();clearOrganizationPromptCache();global.TextEncoder=priorEncoder;global.structuredClone=priorClone;
  if(cryptoDescriptor)Object.defineProperty(global,'crypto',cryptoDescriptor);else delete global.crypto;
 }
});
