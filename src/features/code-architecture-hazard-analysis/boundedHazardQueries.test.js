import 'fake-indexeddb/auto';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openBoundedHazardStore} from './boundedHazardStore';
let store;
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
beforeEach(async()=>{store=await openBoundedHazardStore({name:'query-test-'+Math.random()});await store.begin({id:'run',identity:'identity',scope:'scope',total:600,sourceCount:1,metadata:{headers:['Control Action','Guide Phrase','Trace ID','Safety Constraint']}});await store.commitSources('run',0,[{}]);for(let offset=0;offset<600;offset+=100)await store.commitPage('run',offset,Array.from({length:100},(_,i)=>({id:`HA-${offset+i+1}`,cells:{'Control Action':(offset+i)%2?'Brake':'Monitor','Guide Phrase':String((offset+i)%7),'Trace ID':'synthetic-trace','Safety Constraint':'The controller shall apply braking.'}})));await store.publish('run');});
afterEach(()=>store.close());
test('durable filtered/sorted query pages contain exact ordinals without a resident all-row index',async()=>{
 const query=await store.prepareQuery('run',{filters:{'Control Action':['Brake']},sort:'Guide Phrase',direction:'desc'});
 expect(query.count).toBe(300);expect(query.indices).toBeUndefined();
 const first=await store.queryPage(query,0),last=await store.queryPage(query,256);
 expect(first.rows).toHaveLength(256);expect(last.rows).toHaveLength(44);
 const indices=[...first.rowIndices,...last.rowIndices];expect(new Set(indices).size).toBe(300);expect(indices.every(i=>i%2===1)).toBe(true);
 const phrases=[...first.rows,...last.rows].map(row=>row.cells['Guide Phrase']);expect(phrases).toEqual([...phrases].sort().reverse());
 expect(await store.prepareQuery('run',{filters:{'Control Action':['Brake']},sort:'Guide Phrase',direction:'desc'})).toEqual(query);
});
test('analyst edits persist, advance revision and invalidate existing query snapshots',async()=>{
 const query=await store.prepareQuery('run');
 await store.editCells('run',256,{'Safety Constraint':'The controller shall preserve the analyst constraint.'},{expectedRevision:0});
 expect((await store.readPage('run',256,1))[0]).toMatchObject({analystValues:{'Safety Constraint':'The controller shall preserve the analyst constraint.'}});
 await expect(store.queryPage(query)).rejects.toThrow('changed');
 await expect(store.editCells('run',256,{'Safety Constraint':'Outdated write'},{expectedRevision:0})).rejects.toThrow('changed');
 await expect(store.editCells('run',256,{'Trace ID':'changed'},{expectedRevision:1})).rejects.toThrow('Identity');
 const current=await store.prepareQuery('run',{search:'analyst constraint'});expect(current.count).toBe(1);expect((await store.queryPage(current)).rowIndices).toEqual([256]);
});
test('deletion removes durable results and prevents stale producers from committing',async()=>{
 const query=await store.prepareQuery('run');await store.remove('run');
 expect(await store.manifest('run')).toBeUndefined();await expect(store.queryPage(query)).rejects.toThrow('changed');
 await expect(store.commitPage('run',0,[{id:'HA-1'}])).rejects.toHaveProperty('code','HAZARD_RUN_CONFLICT');
});
test('regeneration preserves analyst-owned values by source/phrase/context identity',async()=>{
 await store.editCells('run',0,{'Safety Constraint':'The controller shall preserve this governed constraint.'},{expectedRevision:0});
 await store.begin({id:'replacement',identity:'new-generation',scope:'scope',total:1,sourceCount:1,regenerate:true});await store.commitSources('replacement',0,[{}]);
 const original=(await store.readPage('run',0,1))[0];
 await store.commitPage('replacement',0,[{...original,cells:{...original.cells,'Safety Constraint':'Fresh generated text'},analystValues:undefined}]);await store.publish('replacement');
 expect((await store.readPage('replacement',0,1))[0].cells['Safety Constraint']).toBe('The controller shall preserve this governed constraint.');
});
test('a revision change between scattered page reads cannot return a mixed query snapshot',async()=>{
 const query=await store.prepareQuery('run',{sort:'Guide Phrase'}),read=store.readPage.bind(store);let changed=false;
 store.readPage=async(...args)=>{const rows=await read(...args);if(!changed){changed=true;await store.editCells('run',599,{'Safety Constraint':'A concurrent analyst edit.'},{expectedRevision:0});}return rows;};
 await expect(store.queryPage(query)).rejects.toThrow('changed');
});

test('global filter options reuse bounded durable facets even when the preceding query matched one row',async()=>{
 const query=await store.prepareQuery('run',{search:'HA-does-not-occur',sort:'Guide Phrase'});
 expect(query.count).toBe(0);expect(query.facets['Guide Phrase']).toEqual(['0','1','2','3','4','5','6']);expect(JSON.stringify(query.facets).length).toBeLessThan(22000);
 const pages=jest.spyOn(store,'pages').mockImplementation(()=>{throw Error('Unexpected full scan for cached facet');});
 expect(await store.filterOptions('run','Guide Phrase')).toEqual({options:['0','1','2','3','4','5','6'],truncated:false});
 expect(await store.filterOptions('run','Guide Phrase',{search:'3'})).toEqual({options:['3'],truncated:false});pages.mockRestore();
 await store.editCells('run',0,{'Safety Constraint':'The controller shall reject an expired command.'},{expectedRevision:0});
 const refreshed=await store.prepareQuery('run',{search:'expired command'});expect(refreshed.revision).toBe(1);expect(await store.filterOptions('run','Guide Phrase',{limit:2})).toEqual({options:['0','1'],truncated:true});
});
