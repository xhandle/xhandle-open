import 'fake-indexeddb/auto';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openBoundedHazardStore} from './boundedHazardStore';
import {getLatestCodeArchitectureHazardRun,getCodeArchitectureHazardRunById,resolveCodeArchitectureHazardRun,deleteCodeArchitectureHazardRuns} from './codeArchitectureHazardStore';
import {createHazardRequirementSource} from './hazardRequirementSummary';
let store;
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
beforeEach(async()=>{store=await openBoundedHazardStore();});afterEach(()=>store.close());
test('normal restoration and requirement streaming use ordinal results, preserve old completed head during replacement, and delete scoped rows',async()=>{
 const projectId='synthetic-discovery',scope='synthetic-discovery-scope',id='hazard-ordinal-discovery';
 await store.begin({id,scope,identity:'discovery-input',total:2,sourceCount:1,metadata:{projectId,repoId:'synthetic-repo',hazardMethod:'STPA-Textbook'}});
 await store.commitSources(id,0,[{}]);await store.commitPage(id,0,[1,2].map(n=>({id:`HA-${n}`,cells:{'Raw Analysis Row ID':`HA-${n}`,'Software Safety Requirement':'The software shall apply braking.'}})));await store.publish(id);
 const run=await getLatestCodeArchitectureHazardRun({projectId},{paged:true});expect(run.id).toBe(id);expect(run.generatedSheets).toBeUndefined();expect(run.__xhandlePagedHazard.total).toBe(2);
 expect((await resolveCodeArchitectureHazardRun(run)).generatedSheets).toBeUndefined();expect((await getCodeArchitectureHazardRunById(id)).id).toBe(id);
 const source=createHazardRequirementSource(run);let count=0;for await(const batch of source.readSummaryBatches()){count+=batch.rows.length;expect(batch.headers).toContain('Software Safety Requirement');}expect(count).toBe(2);
 await store.begin({id:'hazard-ordinal-replacement',scope,identity:'replacement-input',total:2,sourceCount:1,metadata:{projectId,repoId:'synthetic-repo',hazardMethod:'STPA-Textbook'}});
 const pending=await getLatestCodeArchitectureHazardRun({projectId});expect(pending.id).toBe(id);expect(pending.pendingAttempt.id).toBe('hazard-ordinal-replacement');
 await deleteCodeArchitectureHazardRuns({projectId});expect(await getLatestCodeArchitectureHazardRun({projectId})).toBeNull();
});

test('existing diagram data-source protocol carries a durable query handle and bounded pages',async()=>{
 const {default:requestHazardRows}=await import('./requestHazardRows');
 const {ordinalRunDescriptor}=await import('./boundedHazardRunAdapter');
 const id='hazard-ordinal-diagram';await store.begin({id,scope:'diagram-scope',identity:'diagram-input',total:300,sourceCount:1});await store.commitSources(id,0,[{}]);
 for(let offset=0;offset<300;offset+=100)await store.commitPage(id,offset,Array.from({length:100},(_,i)=>({id:`HA-${offset+i+1}`,cells:{'Function (From)':'SyntheticController','Control Action':'Brake','Function (To)':'Actuator','Raw Analysis Row ID':`HA-${offset+i+1}`}})));
 const run=ordinalRunDescriptor(await store.publish(id));
 const matches=await requestHazardRows(run,{operation:'query',target:{type:'node',label:'SyntheticController'}});expect(matches.total).toBe(300);expect(Array.isArray(matches.indices)).toBe(false);
 const page=await requestHazardRows(run,{indices:matches.indices,offset:250,limit:50});expect(page.rows).toHaveLength(50);expect(page.rowIndices[0]).toBe(250);expect(page.nextOffset).toBe(300);
 await store.remove(id);
});
