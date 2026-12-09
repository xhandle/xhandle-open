import 'fake-indexeddb/auto';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {createCodeHazardCheckpoint} from './codeHazardGenerationCheckpoint';
import {createBoundedHazardCheckpoint} from './boundedHazardCheckpoint';

beforeAll(()=>{
  global.TextEncoder=TextEncoder;
  global.structuredClone=value=>deserialize(serialize(value));
  Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});
});
beforeEach(()=>localStorage.clear());
const scope={pipeline:'synthetic-v1',projectId:'synthetic-checkpoint-upgrade',repoId:'synthetic',method:'STPA',provider:'synthetic',model:'synthetic',effort:'medium'};
const bounded={pipeline:scope.pipeline,projectId:scope.projectId,repoId:scope.repoId,method:scope.method,boundedAttempt:'synthetic-attempt',boundedOffset:0,provider:scope.provider,model:scope.model,effort:scope.effort};

test('legacy fallback preserves original checkpoints, prefers new writes, and isolates changed inputs',async()=>{
  const bases=[{source:{id:'HA-1'},context:'original'},{source:{id:'HA-2'},context:'original'}];
  const old=await createCodeHazardCheckpoint(scope);
  const next=await createBoundedHazardCheckpoint(bounded,{reuseLegacy:true,trackUsed:false});
  const changed=await createBoundedHazardCheckpoint({...bounded,model:'different'},{reuseLegacy:true,trackUsed:false});
  try {
    await old.writeMany(bases.map((basis,i)=>({basis,value:{id:`HA-${i+1}`,text:'original'}})));
    expect(await next.readMany(bases)).toEqual([{id:'HA-1',text:'original'},{id:'HA-2',text:'original'}]);
    expect(await changed.read(bases[0])).toBeUndefined();
    expect(await next.read({...bases[0],context:'changed'})).toBeUndefined();
    await next.write(bases[0],{id:'HA-1',text:'bounded correction'});
    expect(await next.read(bases[0])).toEqual({id:'HA-1',text:'bounded correction'});
    expect(await old.read(bases[0])).toEqual({id:'HA-1',text:'original'});
    await next.retireCommittedBatch();
    expect(await old.readMany(bases)).toEqual([{id:'HA-1',text:'original'},{id:'HA-2',text:'original'}]);
  } finally {old.close();next.close();changed.close();}
});

test('explicit regeneration can disable legacy reuse without deleting saved work',async()=>{
  const basis={source:{id:'HA-3'}};
  const old=await createCodeHazardCheckpoint(scope);
  const next=await createBoundedHazardCheckpoint({...bounded,boundedAttempt:'regenerated'},{reuseLegacy:false,trackUsed:false});
  try {
    await old.write(basis,{id:'HA-3'});
    expect(await next.read(basis)).toBeUndefined();
    expect(await old.read(basis)).toEqual({id:'HA-3'});
  } finally {old.close();next.close();}
});
