import {latestOrdinalRun} from './boundedHazardRunAdapter';
import {openBoundedHazardStore} from './boundedHazardStore';
jest.mock('./boundedHazardStore',()=>({openBoundedHazardStore:jest.fn()}));
const flush=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
test('cancelled discovery settles during a blocked open and closes a late connection',async()=>{
 let release;const store={close:jest.fn(),attempts:jest.fn()};
 openBoundedHazardStore.mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
 const controller=new AbortController(),pending=latestOrdinalRun({},{signal:controller.signal});
 await flush();controller.abort();await expect(pending).rejects.toHaveProperty('name','AbortError');
 release(store);await flush();expect(store.close).toHaveBeenCalledTimes(1);expect(store.attempts).not.toHaveBeenCalled();
});
test('cancelled discovery discards a late cursor result and closes its store',async()=>{
 let release;const store={close:jest.fn(),async *attempts(){await new Promise(resolve=>{release=resolve;});yield {id:'synthetic',metadata:{},state:'complete'};}};
 openBoundedHazardStore.mockResolvedValue(store);
 const controller=new AbortController(),pending=latestOrdinalRun({},{signal:controller.signal});
 await flush();controller.abort();await expect(pending).rejects.toHaveProperty('name','AbortError');
 release();await flush();expect(store.close).toHaveBeenCalledTimes(1);
});
