import {relationshipIndex,reviewDescriptors,pinnedReviewReader} from './repositoryReviewPlan';
import {iterateRecordDescriptorBatches} from '../code-architecture-storage/chunkedRecord';
jest.mock('../code-architecture-storage/chunkedRecord',()=>({iterateRecordDescriptorBatches:jest.fn()}));

test('indexed boundaries preserve order, historical evidence, repeated rows and rename aliases',async()=>{
 const rows=[{fromFile:'a',toFile:'b'},{fromFile:'b',toFile:'b',lineage:{status:'historical'}},
   {fromFile:'other',toFile:'other'},{fromFile:'old',toFile:'a'},{fromFile:'a',toFile:'b'}];
 const index=relationshipIndex();
 rows.forEach(row=>index.add(row));
 iterateRecordDescriptorBatches.mockImplementation(function*(){yield rows.slice(0,2);yield rows.slice(2);});
 async function read(change,root='one'){
   const result=[];
   for await(const batch of reviewDescriptors(null,null,{root},change,null,index.finish('one')))result.push(...batch);
   return result;
 }
 expect(await read({path:'b',previousPath:'old'})).toEqual([rows[0],rows[1],rows[3],rows[4]]);
 expect(await read(new Set(['a','b']))).toEqual([rows[0],rows[1],rows[3],rows[4]]);
 expect(await read({path:'missing'})).toEqual([]);
 expect(await read({path:'missing'},'new')).toEqual(rows);
 expect(await read(new Set([undefined]))).toEqual(rows);
});

test('pinned files are shared only within the same revision, path and read limit',async()=>{
 const read=jest.fn().mockRejectedValueOnce(Error('retry')).mockResolvedValue({content:'synthetic'});
 const cached=pinnedReviewReader(read);
 const options={ref:'a'.repeat(40),path:'main.js',maxBytes:100};
 await expect(cached(options)).rejects.toThrow('retry');
 await cached(options);await cached(options);
 await cached({...options,ref:'b'.repeat(40)});
 await cached({...options,path:'lib.js'});
 await cached({...options,maxBytes:90});
 expect(read).toHaveBeenCalledTimes(5);
 const stop=new AbortController();stop.abort();
 await expect(cached({...options,signal:stop.signal})).rejects.toMatchObject({name:'AbortError'});
});
