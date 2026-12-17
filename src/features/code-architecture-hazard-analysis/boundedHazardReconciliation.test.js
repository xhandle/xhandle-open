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

test('35 durable assessments recover output-limited corrections and pass review before publication',async()=>{
 const id='output-limit-run';
 await store.begin({id,scope:'synthetic-scope',identity:'synthetic-input',total:35,sourceCount:1,metadata:{requiresSemanticReview:true}});
 await store.commitSources(id,0,[{}]);
 await store.commitPage(id,0,Array.from({length:35},(_,index)=>{
  const rowId=`HA-${index+1}`;
  return {id:rowId,family:'synthetic-family',assessment:answer('STPA',rowId),cells:{'Trace ID':rowId}};
 }));
 const review=async({entries})=>Object.fromEntries(entries.map(entry=>[entry.source.id,entry.assessment.uca==='Corrected synthetic scenario'?[]:['Correct the synthetic source inconsistency.']]));
 const request=jest.fn(async prompt=>{
  const rows=JSON.parse(prompt.split('\nRows: ')[1]);
  if(rows.length>2)throw Object.assign(new Error('Synthetic output limit'),{name:'TruncatedResponseError'});
  return rows.map(row=>({...answer('STPA',row.id),uca:'Corrected synthetic scenario'}));
 });
 const diagnostics=jest.fn();
 await expect(store.publish(id)).rejects.toThrow('semantic review');
 await reconcileBoundedHazards({store,id,context:{},sourceAt,makeRow,review,request,onDiagnostic:diagnostics});
 expect(diagnostics.mock.calls.some(([event])=>event.event==='split' && event.reason==='output-limit')).toBe(true);
 expect((await store.manifest(id)).committed).toBe(35);
 expect((await store.manifest(id)).semanticReview.status).toBe('complete');
 expect((await store.readPage(id,0,35)).every(row=>row.assessment.uca==='Corrected synthetic scenario')).toBe(true);
 await store.publish(id);expect((await store.manifest(id)).state).toBe('complete');
});

test('partial corrections survive failure and continuation rechecks earlier siblings without regenerating saved corrections',async()=>{
 const review=async({entries})=>Object.fromEntries(entries.map(entry=>[entry.source.id,entry.assessment.uca==='Repaired'?[]:['Repair synthetic inconsistency.']]));
 let failing=true;
 const correctedIds=[];
 const request=jest.fn(async prompt=>{
  const rows=JSON.parse(prompt.split('\nRows: ')[1].split('\nThe preceding correction')[0]);
  if(failing && rows.some(row=>row.id==='HA-3'))throw Object.assign(new Error('Synthetic limit'),{name:'TruncatedResponseError'});
  correctedIds.push(...rows.map(row=>row.id));
  return rows.map(row=>({...answer('STPA',row.id),uca:'Repaired'}));
 });
 const options={store,id:'run',context:{},sourceAt,makeRow,review,request,onDiagnostic:()=>{}};
 await expect(reconcileBoundedHazards(options)).rejects.toMatchObject({code:'HAZARD_CORRECTION_INCOMPLETE'});
 expect(correctedIds).toEqual(expect.arrayContaining(['HA-1','HA-2','HA-4','HA-7']));
 expect(correctedIds).not.toContain('HA-3');
 const saved=[...correctedIds];
 expect((await store.manifest('run')).semanticReview).toMatchObject({pass:0,changed:true});
 await expect(store.publish('run')).rejects.toThrow('semantic review');
 failing=false;correctedIds.length=0;
 await reconcileBoundedHazards(options);
 expect(correctedIds).toContain('HA-3');
 expect(correctedIds.some(id=>saved.includes(id))).toBe(false);
 expect((await store.manifest('run')).semanticReview).toMatchObject({status:'complete',pass:1});
});

test('a rejected consistency correction gets field-specific feedback before publication', async () => {
 const review=async({entries})=>Object.fromEntries(entries.map(({source,assessment})=>[
  source.id,assessment.uca==='Contradictory sibling claim'?['Correct the inconsistent claim.']:[]
 ]));
 const request=jest.fn()
  .mockResolvedValueOnce([{...answer('STPA','HA-1'),softwareRequirement:'TBD',assessedAction:'Wrong action'}])
  .mockResolvedValueOnce([answer('STPA','HA-1')]);
 await reconcileBoundedHazards({store,id:'run',context:{},sourceAt,makeRow,review,request});
 expect(request).toHaveBeenCalledTimes(2);
 expect(request.mock.calls[1][0]).toContain('assessedAction must match the modeled action');
 expect(JSON.parse(request.mock.calls[1][0].split('\n')[1])).toEqual([{id:'HA-1',assessedAction:'Apply torque',applicable:'Yes'}]);
 expect(request.mock.calls[1][0]).toContain('Provide softwareRequirement');
 expect((await store.manifest('run')).semanticReview.status).toBe('complete');
});
