import 'fake-indexeddb/auto';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openBoundedHazardStore} from './boundedHazardStore';
import {saveCodeArchitectureHazardRun,getCodeArchitectureHazardRunById} from './codeArchitectureHazardStore';
import {migrateLegacyHazardOwnership} from './legacyHazardOwnership';
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
test('legacy chunked analyst entries migrate individually with trace identities and values intact',async()=>{
 const headers=['Raw Analysis Row ID','Trace ID','Function (From)','Control Action','Function (To)','Guide Phrase','Operational Context ID','Safety Constraint'];
 const rows=Array.from({length:300},(_,i)=>[`legacy-${i}`,`synthetic-${i}`,'Controller','Brake','Actuator','Not provided','urban','The controller shall stop.']);
 const userPreprocessing=Object.fromEntries(rows.map((row,i)=>[row[0],{values:{'Safety Constraint':'The controller shall preserve this synthetic constraint. '+String(i)+' '+'.'.repeat(300)},basis:{'Control Action':'Brake'}}]));
 await saveCodeArchitectureHazardRun({id:'legacy-ownership-test',projectId:'synthetic-migration',repoId:'synthetic-repo',hazardMethod:'STPA-Textbook',runState:'complete',generatedSheets:{Summary:[headers,...rows]},userPreprocessing});
 const saved=await getCodeArchitectureHazardRunById('legacy-ownership-test',{paged:true});expect(saved.__xhandlePagedHazard).toBeTruthy();expect(saved.userPreprocessing).toBeUndefined();
 const store=await openBoundedHazardStore({name:'migration-test-'+Math.random()});try{
  await migrateLegacyHazardOwnership(store,'new-scope',saved);
  for(const i of [0,255,256,299])expect((await store.ownedValues('new-scope',Object.fromEntries(headers.map((header,column)=>[header,rows[i][column]])))).values).toEqual(userPreprocessing[rows[i][0]].values);
  expect((await getCodeArchitectureHazardRunById(saved.id,{paged:true})).id).toBe(saved.id);
 }finally{store.close();}
});
