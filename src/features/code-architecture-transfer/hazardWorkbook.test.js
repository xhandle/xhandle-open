import * as XLSX from 'xlsx';
import {appendPagedHazardWorkbook} from './hazardWorkbook';
import {streamHazardSummary} from '../code-architecture-hazard-analysis/streamHazardSummary';
jest.mock('../code-architecture-hazard-analysis/streamHazardSummary',()=>({streamHazardSummary:jest.fn()}));
beforeEach(()=>streamHazardSummary.mockImplementation(async function*(){yield {headers:['ID','Hazard'],rows:[['HA-1','First'],['HA-2','Second']]};yield {headers:['ID','Hazard'],rows:[['HA-3','Third']]};}));
test('paged workbook export preserves every row and splits sheets at the Excel row boundary',async()=>{
 const workbook=XLSX.utils.book_new();
 expect(await appendPagedHazardWorkbook(XLSX,workbook,{}, {name:'Hazards',sheetName:name=>name,rowsPerSheet:2})).toBe(3);
 const restored=XLSX.read(XLSX.write(workbook,{type:'array',bookType:'xlsx'}),{type:'array'});
 expect(restored.SheetNames).toEqual(['Hazards','Hazards 2']);
 expect(restored.SheetNames.flatMap(name=>XLSX.utils.sheet_to_json(restored.Sheets[name]))).toEqual([{ID:'HA-1',Hazard:'First'},{ID:'HA-2',Hazard:'Second'},{ID:'HA-3',Hazard:'Third'}]);
});
test('oversized or changed sources reject the export instead of reporting a complete workbook',async()=>{
 await expect(appendPagedHazardWorkbook(XLSX,XLSX.utils.book_new(),{}, {name:'Hazards',sheetName:name=>name,maxBytes:2})).rejects.toThrow('No partial workbook');
 streamHazardSummary.mockImplementation(async function*(){yield {headers:['ID'],rows:[['HA-1']]};throw Error('Saved results changed');});
 await expect(appendPagedHazardWorkbook(XLSX,XLSX.utils.book_new(),{}, {name:'Hazards',sheetName:name=>name})).rejects.toThrow('Saved results changed');
});
