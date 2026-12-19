import {createHash} from 'crypto';
import {hazardJsonKey} from './hazardJson';
import {hazardCsvParts} from './hazardCsvStream';
import {downloadHazardFile} from './downloadHazardFile';
import {createDiskArchiveSink} from '../code-architecture-transfer/diskArchiveSink';
import {validateHazardTableIndex} from './hazardTableIndex';
import {validateHazardRowIndex} from './hazardRowIndex';

jest.mock('../code-architecture-transfer/diskArchiveSink',()=>({createDiskArchiveSink:jest.fn()}));
afterEach(()=>jest.restoreAllMocks());

test('incremental checksums match legacy indexes and detect mutations',()=>{
  const digest='1'.repeat(64);
  const tableIndex={version:1,payloadDigest:digest,paths:[],pages:Array.from({length:1000},(_,sequence)=>({sequence,digest,ranges:[[0,2]]}))};
  const rowIndex={version:2,sourceDigest:digest,headers:['x'.repeat(4095)+'🟢"\n'],partial:{spans:[]},
    spans:Array.from({length:1000},(_,i)=>[i,0,i,2])};
  for(const data of [tableIndex,rowIndex]) {
    const expected=createHash('sha256').update(JSON.stringify(data)).digest('hex');
    expect(hazardJsonKey(data)).toBe(expected);
    data.digest=expected;
  }
  const payload={digest,count:1000,tableIndex,rowIndex};
  expect(validateHazardTableIndex(payload)).toBe(tableIndex);
  expect(validateHazardRowIndex(payload)).toBe(rowIndex);
  tableIndex.pages[999].ranges[0][1]++;
  rowIndex.spans[999][3]++;
  expect(()=>validateHazardTableIndex(payload)).toThrow(/damaged/);
  expect(()=>validateHazardRowIndex(payload)).toThrow(/damaged/);
});

test('large download spills to the local sink in order with one BOM and header',async()=>{
  const sheet=[['ID','Value'],...Array.from({length:550},(_,i)=>[i,'a"\n'+'b'.repeat(1200)])];
  const write=jest.fn(async()=>{});
  createDiskArchiveSink.mockResolvedValueOnce({write,finish:async()=>({url:'/download'})});
  const click=jest.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  const project=jest.fn(batch=>batch);
  await downloadHazardFile('sample.csv','text/csv',hazardCsvParts(sheet,project));
  expect(click).toHaveBeenCalledTimes(1);
  expect(write.mock.calls.length).toBeGreaterThan(2);
  expect(project.mock.calls.every(([batch])=>batch.length<=101)).toBe(true);
  expect(write.mock.calls.flat().join('')).toEqual('\uFEFF'+sheet.map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n'));
});

test('failed write aborts the download before consuming more rows',async()=>{
  const abort=jest.fn(async()=>{});
  createDiskArchiveSink.mockResolvedValueOnce({abort,write:async()=>{throw Error('disk full');}});
  function* parts(){yield 'a'.repeat(262144);throw Error('read ahead');}
  await expect(downloadHazardFile('sample.csv','text/csv',parts())).rejects.toThrow('disk full');
  expect(abort).toHaveBeenCalledTimes(1);
});
