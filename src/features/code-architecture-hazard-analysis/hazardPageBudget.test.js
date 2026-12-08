import {hazardJsonBytes,hazardRecordBudget,hazardBytePages,assertHazardRecordBudget} from './hazardPageBudget';
import {TextEncoder} from 'util';

test('fragment byte counting matches JSON UTF-8, including surrogate boundaries',()=>{
 const value={text:'x'.repeat(4095)+'😀é\ud800\n',missing:undefined,array:[undefined,'安全']};
 expect(hazardJsonBytes(value)).toBe(new TextEncoder().encode(JSON.stringify(value)).byteLength);
 expect(hazardJsonBytes(value,128)).toBeGreaterThan(128);
});
test('structured evidence is budgeted and oversized input is rejected without whole-value serialization',async()=>{
 const record={evidence:new Set(['x'.repeat(100000)]),binary:new Uint8Array(100000)};
 const original=JSON.stringify,spy=jest.spyOn(JSON,'stringify').mockImplementation((value,...args)=>{
  expect(value).not.toBe(record);
  if(Array.isArray(value) && value[0]==='text')expect(value[1].length).toBeLessThanOrEqual(8192);
  return original(value,...args);
 });
 try{await expect(assertHazardRecordBudget(record,{limit:4096})).rejects.toHaveProperty('code','HAZARD_RECORD_TOO_LARGE');}finally{spy.mockRestore();}
});
test('byte pages preserve every ordinal and support resume across variable boundaries',async()=>{
 const values=Array.from({length:9},(_,id)=>({id,evidence:'e'.repeat(id%2?80:250)}));
 const pages=[];for await(const page of hazardBytePages(values,{maxBytes:1800,maxRows:5,offset:2}))pages.push(page);
 expect(pages.flatMap(page=>page.rows)).toEqual(values.slice(2));
 expect(new Set(pages.map(page=>page.rows.length)).size).toBeGreaterThan(1);
 let next=2;for(const page of pages){expect(page.offset).toBe(next);next+=page.rows.length;expect(page.bytes).toBeLessThanOrEqual(1800);}
 const controller=new AbortController();controller.abort();
 await expect(hazardRecordBudget(values,{signal:controller.signal})).rejects.toHaveProperty('name','AbortError');
});
