import {findHazardReviewRow} from './findHazardReviewRow';
import {openBoundedHazardStore} from './boundedHazardStore';
import {ordinalRunDescriptor} from './boundedHazardRunAdapter';
jest.mock('./boundedHazardStore',()=>({openBoundedHazardStore:jest.fn()}));
const manifest={id:'synthetic-run',revision:2,committed:6776000,metadata:{}};
const run=ordinalRunDescriptor(manifest);
let store;
beforeEach(()=>{store={manifest:jest.fn(async()=>manifest),readPage:jest.fn(async()=>[{cells:{'Raw Analysis Row ID':'HA-6776000'}}]),close:jest.fn(),prepareQuery:jest.fn(async()=>({count:1})),queryPage:jest.fn(async()=>({rowIndices:[300],rows:[{cells:{'Raw Analysis Row ID':'synthetic-imported-id'}}]}))};openBoundedHazardStore.mockResolvedValue(store);});
test('ordinal trace reads only one committed row and does not prepare a whole-run query',async()=>{
 expect(await findHazardReviewRow(run,'HA-6776000')).toEqual({ordinal:6775999,cells:{'Raw Analysis Row ID':'HA-6776000'}});
 expect(store.readPage).toHaveBeenCalledWith(run.id,6775999,1,{signal:undefined});expect(store.prepareQuery).not.toHaveBeenCalled();expect(store.close).toHaveBeenCalled();
});
test('imported identities use a durable exact query and ambiguous identities are rejected',async()=>{
 expect((await findHazardReviewRow(run,'synthetic-imported-id')).ordinal).toBe(300);
 expect(store.prepareQuery).toHaveBeenCalledWith(run.id,{filters:{'Raw Analysis Row ID':['synthetic-imported-id']},signal:undefined});
 store.prepareQuery.mockResolvedValue({count:2});await expect(findHazardReviewRow(run,'synthetic-imported-id')).rejects.toThrow('ambiguous');
});
test('a stale descriptor cannot navigate a changed source',async()=>{
 store.manifest.mockResolvedValue({...manifest,revision:3});await expect(findHazardReviewRow(run,'HA-1')).rejects.toThrow('changed');expect(store.readPage).not.toHaveBeenCalled();
});
