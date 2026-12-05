import 'fake-indexeddb/auto';
import {IDBFactory} from 'fake-indexeddb';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openBoundedHazardStore} from '../code-architecture-hazard-analysis/boundedHazardStore';
import {ordinalRunDescriptor} from '../code-architecture-hazard-analysis/boundedHazardRunAdapter';
import {deriveBoundedSafetyFindings,focusedSavedHazards,openBoundedFindingStore,findingScope} from './boundedSafetyFindings';
import {focusedHazardRowsForElement} from './safetyRemediationAi';
let hazard,sourceRows;
const element={id:'synthetic-element',label:'Synthetic selected controller',rowRef:'target',row:{from:'Target controller',action:'Command',to:'Actuator'}};
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
beforeEach(async()=>{
 global.indexedDB=new IDBFactory();localStorage.clear();
 global.fetch=jest.fn(async()=>({ok:true,json:async()=>({result:JSON.stringify([{title:'Synthetic command validity finding',hazard:'Expired command reaches the actuator.',causalFactor:'Validity guard absent.',proposedMitigation:'Reject expired commands.',hazardRowRef:'hazard-row-561',coveredHazardRowRefs:['hazard-row-561']}])})}));
 sourceRows=Array.from({length:600},(_,i)=>({id:`hazard-row-${i+1}`,'Raw Analysis Row ID':`HA-${i+1}`,'Function (From)':i>=560?'Target controller':'Other controller','Control Action':'Command','Function (To)':'Actuator',Hazard:`Synthetic unsafe actuation ${i}`,'Safety Constraint':'Reject expired commands.','Software Safety Requirement':'The software shall reject expired commands.'}));
 const store=await openBoundedHazardStore();try{await store.begin({id:'synthetic-hazards',identity:'synthetic-input',scope:'synthetic-scope',total:600,sourceCount:1,metadata:{projectId:'synthetic-project',repoId:'synthetic-repo',hazardMethod:'STPA-Textbook'}});await store.commitSources('synthetic-hazards',0,[{evidence:'complete synthetic source'}]);for(let offset=0;offset<600;offset+=256)await store.commitPage('synthetic-hazards',offset,sourceRows.slice(offset,offset+256).map((row,index)=>({id:`HA-${offset+index+1}`,cells:row})));hazard=ordinalRunDescriptor(await store.publish('synthetic-hazards'));}finally{store.close();}
});
test('global remediation focus is equivalent across source page boundaries',async()=>{
 const selected=await focusedSavedHazards(hazard,element);
 expect(selected.map(row=>row.id)).toEqual(focusedHazardRowsForElement({element,hazardSummaryRows:sourceRows}).map(row=>row.id));
 expect(selected).toHaveLength(30);expect(selected[0].id).toBe('hazard-row-561');
});
test('production remediation coverage commits and resumes without repeating its provider request',async()=>{
 const args={hazardAnalysis:hazard,element,project:{id:'synthetic-project'},repoMeta:{repoId:'synthetic-repo'}};
 const controller=new AbortController();
 await expect(deriveBoundedSafetyFindings({...args,signal:controller.signal,onProgress:progress=>{if(progress.completed>30)controller.abort();}})).rejects.toHaveProperty('name','AbortError');
 expect(global.fetch).toHaveBeenCalledTimes(1);
 const run=await deriveBoundedSafetyFindings(args);expect(global.fetch).toHaveBeenCalledTimes(1);expect(run.state).toBe('complete');expect(run.committed).toBe(600);
 const store=await openBoundedFindingStore();try{
  let count=0;const covered=new Set();for await(const page of store.pages(run.id)){expect(page.rows.length).toBeLessThanOrEqual(256);for(const row of page.rows){expect(row.cells.id).toBe(`FND-${++count}`);for(const ref of row.cells.coveredHazardRowRefs)covered.add(ref);}}
  expect(covered.size).toBe(600);for(let i=1;i<=600;i++)expect(covered.has(`hazard-row-${i}`)).toBe(true);
  await store.editCells(run.id,256,{description:'Synthetic analyst finding rationale'},{expectedRevision:0});
  expect((await store.prepareQuery(run.id,{search:'Synthetic analyst finding rationale'})).count).toBe(1);
  expect((await store.authoritative(findingScope(args.project.id,args.repoMeta.repoId,element))).id).toBe(run.id);
 }finally{store.close();}
},30000);
