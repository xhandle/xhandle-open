import 'fake-indexeddb/auto';
import {openDB} from 'idb';
import {streamLocalBackup} from './streamLocalBackup';
import {serialize,deserialize} from 'v8';
beforeAll(()=>{global.structuredClone=value=>deserialize(serialize(value));});
test('streams bounded pages with exact keys, values and schema in the existing backup format',async()=>{
 const open=()=>openDB('synthetic-stream-backup',1,{upgrade(db){const store=db.createObjectStore('rows');store.createIndex('label','label');}});
 const db=await open();for(let i=0;i<103;i++)await db.put('rows',{label:'synthetic-'+i,text:'x'.repeat(4096)},['project',i]);db.close();
 const original=IDBObjectStore.prototype.getAll;
 const reads=jest.spyOn(IDBObjectStore.prototype,'getAll').mockImplementation(function(range,count){expect(count).toBe(32);return original.call(this,range,count);});
 const chunks=[];
 try {
  const summary=await streamLocalBackup({configs:[{name:'synthetic',open}],localEntries:[{key:'setting',value:'retained'}],write:async chunk=>chunks.push(chunk)});
  const saved=JSON.parse(chunks.join(''));
  expect(saved.manifest.indexedDbRecordCount).toBe(103);
  expect(saved.data.indexedDB.synthetic.stores.rows.records).toHaveLength(103);
  expect(saved.data.indexedDB.synthetic.stores.rows.records[102]).toEqual({key:['project',102],value:{label:'synthetic-102',text:'x'.repeat(4096)}});
  expect(saved.data.indexedDB.synthetic.stores.rows.indexes[0].name).toBe('label');
  expect(summary.data.indexedDB.synthetic.stores.rows.records).toBeUndefined();
  expect(reads).toHaveBeenCalledTimes(5);
 } finally {reads.mockRestore();}
});
test('destination failure closes the database without reading later pages',async()=>{
 const db={objectStoreNames:{contains:()=>false},close:jest.fn(),version:1};
 await expect(streamLocalBackup({configs:[{name:'synthetic',stores:{},open:async()=>db}],localEntries:[],write:async chunk=>{if(chunk.includes('synthetic'))throw Error('disk full');}})).rejects.toThrow('disk full');
 expect(db.close).toHaveBeenCalledTimes(1);
});
