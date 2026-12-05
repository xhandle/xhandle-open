import 'fake-indexeddb/auto';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openBoundedHazardStore} from './boundedHazardStore';
let store;
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
beforeEach(async()=>{store=await openBoundedHazardStore({name:'reset-test-'+Math.random()});await store.begin({id:'run',identity:'input',scope:'scope',total:2,sourceCount:1,metadata:{projectId:'p',repoId:'r'}});await store.commitSources('run',0,[{code:'complete synthetic evidence'}]);await store.commitPage('run',0,[1,2].map(n=>({id:`HA-${n}`,cells:{'Trace ID':String(n),'Safety Constraint':'Preserve the constraint.'}})));await store.publish('run');});
afterEach(()=>store.close());
test('clear and restore move discovery pointers without copying pages or losing analyst edits',async()=>{
 await store.editCells('run',1,{'Safety Constraint':'Saved analyst constraint.'},{expectedRevision:0});const scope={projectId:'p',repoId:'r'},query=await store.prepareQuery('run');
 await store.clearResults({...scope,expectedRunId:'run',expectedRevision:'run:1:2'});
 expect(await store.authoritative('scope')).toBeNull();await expect(store.queryPage(query)).rejects.toThrow('changed');expect((await store.manifest('run')).clearedSnapshot).toBeTruthy();
 await store.restoreResults(scope);expect((await store.authoritative('scope')).id).toBe('run');expect((await store.readPage('run',1,1))[0].cells['Safety Constraint']).toBe('Saved analyst constraint.');
 expect((await store.restoreResults(scope)).restored).toBe(true);
});
test('regeneration after clearing cannot accidentally resume a hidden run, and blocks undo',async()=>{
 const scope={projectId:'p',repoId:'r'};await store.clearResults({...scope,expectedRunId:'run'});
 const next=await store.begin({id:'next',identity:'input',scope:'scope',total:2,sourceCount:1,metadata:scope});expect(next.id).toBe('next');expect(next.previousCompleted).toBeNull();
 await expect(store.restoreResults(scope)).rejects.toThrow('New hazard results');expect((await store.manifest('run')).clearedSnapshot).toBeTruthy();
});
