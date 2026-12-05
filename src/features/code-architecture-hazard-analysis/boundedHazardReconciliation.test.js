import 'fake-indexeddb/auto';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openBoundedHazardStore} from './boundedHazardStore';
import {reconcileBoundedHazards} from './boundedHazardReconciliation';
import {answer} from './fastHazardTestFixtures';
let store;
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
beforeEach(async()=>{
 store=await openBoundedHazardStore({name:'semantic-'+Math.random()});await store.begin({id:'run',scope:'scope',identity:'input',total:21,sourceCount:1,metadata:{requiresSemanticReview:true}});await store.commitSources('run',0,[{}]);
 for(let offset=0;offset<21;offset+=3)await store.commitPage('run',offset,Array.from({length:3},(_,i)=>{const id=`HA-${offset+i+1}`,assessment=answer('STPA',id);if(id==='HA-1')assessment.uca='Contradictory sibling claim';return {id,family:'shared-family',assessment,cells:{'Trace ID':id,'Safety Constraint':assessment.safetyConstraint}};}));
});
afterEach(()=>store.close());
const sourceAt=ordinal=>({id:`HA-${ordinal+1}`,action:'Apply torque',phrase:String(ordinal%7)});
const makeRow=(ordinal,assessment,previous)=>({...previous,assessment,cells:{...previous.cells,'Safety Constraint':assessment.safetyConstraint}});
test('cross-page sibling findings are corrected, all windows rechecked, and analyst edits retained',async()=>{
 await store.editCells('run',0,{'Safety Constraint':'The controller shall retain the analyst decision.'},{expectedRevision:0});
 await expect(store.publish('run')).rejects.toThrow('semantic review');
 let crossed=false;const metrics=[];
 const review=jest.fn(async({entries,context})=>Object.fromEntries(entries.map(entry=>{
  const peer=context.relatedGuidePhraseCases.some(row=>row.id==='HA-16');if(entry.source.id==='HA-1'&&peer)crossed=true;
  return [entry.source.id,entry.assessment.uca==='Contradictory sibling claim'&&peer?['uca: claim contradicts HA-16']:[]];
 })));
 await reconcileBoundedHazards({store,id:'run',context:{},sourceAt,makeRow,review,request:async()=>[answer('STPA','HA-1')],onResidentState:value=>metrics.push(value)});
 expect(crossed).toBe(true);expect((await store.manifest('run')).semanticReview).toMatchObject({status:'complete',pass:1});
 expect((await store.readPage('run',0,1))[0].cells['Safety Constraint']).toBe('The controller shall retain the analyst decision.');
 expect(metrics.every(value=>value.reviewEntries<=7 && value.reviewPeers<=7)).toBe(true);await store.publish('run');
});
test('failed review retains durable generated rows and resumes without generation',async()=>{
 const fault=jest.fn(async()=>{throw Error('Synthetic reviewer failure');});await expect(reconcileBoundedHazards({store,id:'run',context:{},sourceAt,makeRow,review:fault})).rejects.toThrow('Synthetic reviewer failure');
 expect((await store.manifest('run')).committed).toBe(21);await expect(store.publish('run')).rejects.toThrow('semantic review');
 const review=async({entries})=>Object.fromEntries(entries.map(entry=>[entry.source.id,[]]));await reconcileBoundedHazards({store,id:'run',context:{},sourceAt,makeRow,review});await store.publish('run');expect((await store.manifest('run')).state).toBe('complete');
});
