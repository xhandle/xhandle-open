import 'fake-indexeddb/auto';
import {IDBFactory,IDBKeyRange} from 'fake-indexeddb';
import {webcrypto} from 'crypto';
import {serialize,deserialize} from 'v8';
import {sha256} from 'hash.js';
import {saveCodeArchitectureHazardRun,getLatestCodeArchitectureHazardRun,getCodeArchitectureHazardRunById,openCodeArchitectureHazardDB,resolveCodeArchitectureHazardRun,deletePagedHazardRow} from './codeArchitectureHazardStore';
import {filterPreparedHazardLayout} from './hazardFilterOptions';
import {queryHazardRows} from './pagedHazardRows';
import {diagramHazardIndices} from './diagramHazardIndex';
import {PAGED_HAZARD} from './hazardRowIndex';
import {prepareHazardTableIndex} from './prepareHazardTableIndex';
import {buildCodeArchitectureHazardGroups} from './codeArchitectureHazardGrouping';
import {streamHazardSummary} from './streamHazardSummary';
import {sheetReadOptions} from './hazardSheetProjection';
import * as tableIndex from './hazardTableIndex';
beforeEach(()=>{global.indexedDB=new IDBFactory();global.IDBKeyRange=IDBKeyRange;global.structuredClone=v=>deserialize(serialize(v));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});localStorage.clear();});
const fixture=()=>({id:'paged',projectId:'page',repoId:'r',runState:'complete',architectureRowsSnapshot:['evidence '.repeat(20000)],generatedSheets:{Summary:[['Raw Analysis Row ID','Hazard','Operational Context ID'],...Array.from({length:1000},(_,i)=>['HA-'+i,`row ${i} `+'value '.repeat(100),i%2?'a':'b'])]},pendingAttempt:{runState:'incomplete',generatedSheets:{Summary:[['Raw Analysis Row ID','Hazard'],['partial','saved partial']]}}});
const read=()=>getLatestCodeArchitectureHazardRun({projectId:'page'},{workingSet:true,paged:true});
test.each([false,true])('saved failure details load separately from table rows (pending attempt: %s)',async partial=>{
 const run=fixture(),attempt=partial?run.pendingAttempt:run;
 Object.assign(attempt,{runState:'incomplete',validatedAssessments:3,totalAssessments:5,
  failureMessage:'Some assessments remain unfinished.',failedAssessments:[
   {id:'SYN-4',action:'Apply command',phrase:'Too late',reasons:['Missing verification']},
   {id:'SYN-5',action:'Check state',phrase:'Not provided',reasons:['Additional evidence required']},
  ]});
 await saveCodeArchitectureHazardRun(run);const descriptor=await read();
 expect(descriptor.failedAssessments).toBeUndefined();
 expect(await queryHazardRows(descriptor,{operation:'detail',field:'failedAssessments',partial})).toEqual({value:attempt.failedAssessments});
 expect(await getCodeArchitectureHazardRunById(run.id)).toMatchObject(run);
});
test('existing row indexes recover failure details without rewriting the saved analysis',async()=>{
 const run=fixture();run.pendingAttempt.failedAssessments=[{id:'SYN-2',reasons:['Missing safety constraint']}];
 await saveCodeArchitectureHazardRun(run);
 const db=await openCodeArchitectureHazardDB(),stored=await db.get('hazardAnalysisRuns',run.id);
 const index=stored.payload.rowIndex;
 delete index.failureDetailsVersion;delete index.details.failedAssessments;delete index.partial.details;
 const {digest,...data}=index;index.digest=sha256().update(JSON.stringify(data)).digest('hex');
 await db.put('hazardAnalysisRuns',stored);db.close();
 const descriptor=await read();
 expect(await queryHazardRows(descriptor,{operation:'detail',field:'failedAssessments',partial:true})).toEqual({value:run.pendingAttempt.failedAssessments});
 const after=await openCodeArchitectureHazardDB();expect(await after.get('hazardAnalysisRuns',run.id)).toEqual(stored);after.close();
});
test('cold descriptor and first page read bounded data without assembling all rows',async()=>{
 const run=fixture();await saveCodeArchitectureHazardRun(run);const get=jest.spyOn(IDBObjectStore.prototype,'get');
 try{
  const descriptor=await read();expect(descriptor[PAGED_HAZARD].total).toBe(1000);expect(descriptor.generatedSheets).toBeUndefined();expect(get.mock.instances.filter(s=>s.name==='hazardRunChunks')).toHaveLength(0);
  const page=await queryHazardRows(descriptor);expect(page.rows).toHaveLength(100);expect(page.rowIndices[99]).toBe(99);expect(page.rows[0][0]).toBe('HA-0');
  expect(get.mock.instances.filter(s=>s.name==='hazardRunChunks').length).toBeLessThan(20);
  expect((await queryHazardRows(descriptor,{offset:900})).rows[99][0]).toBe('HA-999');
 }finally{get.mockRestore();}
});
test('filter, option search, partial inspection and continuation use the complete saved source',async()=>{
 const run=fixture();await saveCodeArchitectureHazardRun(run);const descriptor=await read();
 const match=await queryHazardRows(descriptor,{operation:'query',search:'row 999',context:'a'});expect(match.indices).toEqual([999]);
 expect((await queryHazardRows(descriptor,{indices:match.indices})).rows[0][0]).toBe('HA-999');
 const layout=await queryHazardRows(descriptor,{operation:'layout'});
 expect(layout.optionIndex.columns[0].truncated).toBe(true);
 expect(layout.optionIndex.columns[2]).toMatchObject({options:['a','b'],truncated:false});
 expect((await queryHazardRows(descriptor,{operation:'options',column:0,optionSearch:'HA-999'})).options).toEqual(['HA-999']);
 expect((await queryHazardRows(descriptor,{partial:true})).rows[0][0]).toBe('partial');
 expect(await resolveCodeArchitectureHazardRun(descriptor)).toMatchObject(run);
});
test('streamed row deletion preserves evidence, pending results, and absolute row identity',async()=>{
 const run=fixture();await saveCodeArchitectureHazardRun(run);const descriptor=await read();await deletePagedHazardRow(descriptor,901);
 const full=await getCodeArchitectureHazardRunById(run.id);
 expect(full.generatedSheets.Summary).toEqual(run.generatedSheets.Summary.filter((_,i)=>i!==902));
 expect(full.architectureRowsSnapshot).toEqual(run.architectureRowsSnapshot);expect(full.pendingAttempt).toEqual(run.pendingAttempt);
 await expect(queryHazardRows(descriptor)).rejects.toThrow('changed');
 const next=await read();expect(next[PAGED_HAZARD].total).toBe(999);
});
test('explicit legacy upgrade builds row coordinates without changing original data',async()=>{
 const run=fixture();await saveCodeArchitectureHazardRun(run);const db=await openCodeArchitectureHazardDB(),root=await db.get('hazardAnalysisRuns',run.id);delete root.payload.rowIndex;await db.put('hazardAnalysisRuns',root);
 await expect(read()).rejects.toHaveProperty('code','HAZARD_TABLE_UPGRADE_REQUIRED');await prepareHazardTableIndex(db,run.id);db.close();
 expect((await queryHazardRows(await read())).rows[0][0]).toBe('HA-0');expect(await getCodeArchitectureHazardRunById(run.id)).toMatchObject(run);
});

test('complete layout keeps first-seen grouping and absolute source order without retaining row bodies',async()=>{
 const run=fixture();
 run.generatedSheets.Summary=[['Raw Analysis Row ID','From Function','Action','Target Function','Hazard','Operational Context ID'],
  ['a','Plan','Command','Control','private evidence A','normal'],
  ['b','Control','Feedback','Plan','private evidence B','normal'],
  ['c',' plan ',' command ','control','private evidence C','degraded'],
  ['d','Control','Feedback','Plan','private evidence D','degraded']];
 await saveCodeArchitectureHazardRun(run);const descriptor=await read();
 const layout=await queryHazardRows(descriptor,{operation:'layout'});
 const page=await queryHazardRows(descriptor);
 const expected=buildCodeArchitectureHazardGroups(page.headers,page.rows.map((row,rowIndex)=>({row,rowIndex})))
  .map(({key,label,rowCount,items})=>({key:sha256().update(key).digest('hex'),label,rowCount,rowIndices:items.map(item=>item.rowIndex)}));
 expect(layout.groups).toEqual(expected);
 expect(layout.groups.map(group=>group.rowIndices)).toEqual([[0,2],[1,3]]);
 expect(layout.indices).toEqual([0,1,2,3]);expect(layout.total).toBe(4);
 expect(layout.rows).toBeUndefined();expect(JSON.stringify(layout.groups)).not.toContain('private evidence');
 expect(layout.optionIndex.columns[4]).toMatchObject({options:['private evidence A','private evidence B','private evidence C','private evidence D'],truncated:false});
 const selected=await queryHazardRows(descriptor,{operation:'layout',context:'degraded',search:'private evidence',filters:{4:['private evidence C']}});
 expect(selected.optionIndex).toEqual(layout.optionIndex);
 const base=await queryHazardRows(descriptor,{operation:'layout',context:'degraded',search:'private evidence'});
 expect(filterPreparedHazardLayout(base,{4:['private evidence C']}).groups).toEqual(selected.groups);
 expect(selected.indices).toEqual([2]);expect(selected.groups[0].rowIndices).toEqual([2]);
 expect((await queryHazardRows(descriptor,{operation:'layout',search:'absent'})).groups).toEqual([]);
 const partial=await queryHazardRows(descriptor,{operation:'layout',partial:true});
 expect(partial.total).toBe(1);expect(partial.indices).toEqual([0]);
 expect(JSON.stringify(partial.groups)).not.toContain('saved partial');
 expect(partial.optionIndex.columns[1].options).toEqual(['saved partial']);
});

test('remote grouping retains full identity but only bounded previews for unusually long control actions',async()=>{
 const run=fixture(),prefix='Very long action '.repeat(10000);
 run.generatedSheets.Summary=[['Raw Analysis Row ID','From Function','Action','Target Function','Hazard'],
  ['a','Plan',prefix+'suffix A','Control','first evidence'],
  ['b','Plan',prefix+'suffix B','Control','second evidence'],
  ['c',' plan ',(prefix+'suffix A').toUpperCase(),'control','third evidence']];
 await saveCodeArchitectureHazardRun(run);const descriptor=await read();
 const layout=await queryHazardRows(descriptor,{operation:'layout'});
 expect(layout.groups.map(group=>group.rowIndices)).toEqual([[0,2],[1]]);
 expect(new Set(layout.groups.map(group=>group.key)).size).toBe(2);
 for(const group of layout.groups){expect(group.key).toMatch(/^[a-f0-9]{64}$/);expect(group.label).toHaveLength(512);expect(group.label.endsWith('…')).toBe(true);}
 expect(layout.groups[0].label).toBe(layout.groups[1].label);
 expect(JSON.stringify(layout).length).toBeLessThan(3000);
 expect(layout.metadataBytes-layout.optionIndex.metadataBytes).toBeLessThan(5000);
 expect(layout.optionIndex.metadataBytes).toBeLessThan(3000);
 expect(layout.optionIndex.columns[2]).toMatchObject({options:[],truncated:true});
 const page=await queryHazardRows(descriptor,{indices:[1]});
 expect(page.rows[0][2]).toBe(prefix+'suffix B');
});

test('explicit index pages honor the byte-limited prefix and expose per-row estimates',async()=>{
 const run=fixture();run.generatedSheets.Summary=[['Raw Analysis Row ID','Hazard'],
  ...Array.from({length:4},(_,i)=>['large-'+i,'x'.repeat(300000)])];
 await saveCodeArchitectureHazardRun(run);const descriptor=await read();
 const first=await queryHazardRows(descriptor,{indices:[3,1,2],limit:3});
 expect(first.rowIndices).toEqual([3]);expect(first.nextOffset).toBe(1);
 expect(first.rowBytes[0]).toBeGreaterThan(600000);
 const next=await queryHazardRows(descriptor,{indices:[3,1,2],offset:first.nextOffset,limit:3});
 expect(next.rowIndices).toEqual([1]);expect(next.nextOffset).toBe(2);
});

test('outline validation reads no chunk bodies and rejects replaced/deleted saved runs',async()=>{
 await saveCodeArchitectureHazardRun(fixture());const descriptor=await read();
 const get=jest.spyOn(IDBObjectStore.prototype,'get');
 try{
  expect(await queryHazardRows(descriptor,{operation:'validate'})).toEqual({valid:true});
  expect(get.mock.instances.filter(s=>s.name==='hazardRunChunks')).toHaveLength(0);
 }finally{get.mockRestore();}
 await saveCodeArchitectureHazardRun({...fixture(),runState:'incomplete'});
 await expect(queryHazardRows(descriptor,{operation:'validate'})).rejects.toThrow('changed');
 const next=await read(),db=await openCodeArchitectureHazardDB();await db.delete('hazardAnalysisRuns',next.id);db.close();
 await expect(queryHazardRows(next,{operation:'validate'})).rejects.toThrow('changed');
});

test('retired status columns are omitted from paged display, filters and exports while raw storage stays intact',async()=>{
 const run=fixture();
 run.generatedSheets.Summary=[['Raw Analysis Row ID','Classification Resolution Status','Hazard','Safety Significant'],['RAW-SYNTHETIC','Policy Validation Gap','A receiver consumes an obsolete state.','Yes']];
 await saveCodeArchitectureHazardRun(run);const descriptor=await read();
 const displayed=await queryHazardRows(descriptor);
 expect(displayed.headers).toEqual(['Raw Analysis Row ID','Hazard','Safety Significant']);
 expect(displayed.rows).toEqual([['RAW-SYNTHETIC','A receiver consumes an obsolete state.','Yes']]);
 expect((await queryHazardRows(descriptor,{operation:'options',column:2})).options).toEqual(['Yes']);
 expect((await queryHazardRows(descriptor,{operation:'query',filters:{2:['Yes']}})).indices).toEqual([0]);
 expect((await queryHazardRows(descriptor,{raw:true})).rows).toEqual(run.generatedSheets.Summary.slice(1));
 expect((await getCodeArchitectureHazardRunById(run.id)).generatedSheets.Summary).toEqual(run.generatedSheets.Summary);
});

test('cold paged STPA restoration retains automatic-review status and resolves the complete review checkpoint',async()=>{
 const run={...fixture(),pendingAttempt:undefined,runState:'reviewing',reviewMessage:'Automatic CLI review pending.',reviewRetryAt:12345,postProcessingReview:{version:'stpa-cli-review-v1',phase:'verify',remaining:['HA-999'],dirty:false}};
 await saveCodeArchitectureHazardRun(run);const descriptor=await read();expect(descriptor.runState).toBe('reviewing');expect(descriptor.reviewRetryAt).toBe(12345);expect(descriptor.generatedSheets).toBeUndefined();
 const full=await resolveCodeArchitectureHazardRun(descriptor);expect(full.postProcessingReview).toEqual(run.postProcessingReview);expect(full.generatedSheets.Summary).toHaveLength(1001);
});

test('historical scenario labels retire from page, filters and exports without inventing decisions or editing source data', async()=>{
 const run=fixture();
 run.generatedSheets.Summary=[
  ['Scenario ID','UCA / SD ID','Source Records (Header = 1)','Profile Review','Safety Significance','Verification Type','Review Status','Source Coverage','Safety Significance Rationale'],
  ['OS-01','SD-001','2','Check threshold','Needs Review','Conformance','Engineering review pending','1 of 2. Review cross-part interactions.','No authority established.'],
 ];
 await saveCodeArchitectureHazardRun(run);
 const descriptor=await read();
 const displayed=await queryHazardRows(descriptor);
 expect(displayed.headers).not.toContain('Profile Review');
 expect(displayed.headers).not.toContain('Review Status');
 expect(displayed.rows[0].slice(3,7)).toEqual(['No prior decision','Conformance','1 of 2.','No authority established.']);
 expect((await queryHazardRows(descriptor,{operation:'options',column:3})).options).toEqual(['No prior decision']);
 expect((await queryHazardRows(descriptor,{operation:'query',search:'Engineering review pending'})).indices).toEqual([]);
 expect((await queryHazardRows(descriptor,{raw:true})).rows).toEqual(run.generatedSheets.Summary.slice(1));
});

test('diagram query keeps every cited scenario and the original table indices across repositories', async()=>{
 const run=fixture();
 const trace='functional-relationship:shared';
 const local=JSON.stringify(['repo-a',trace]), other=JSON.stringify(['repo-b',trace]);
 run.generatedSheets.Summary=[
  ['Scenario ID','UCA / SD ID','Source Records (Header = 1)','Trace ID','Source Trace IDs','Safety Significance','Function (From)'],
  ['OS-01','SD-001','2',other,other,'Safety — Related','Send'],
  ['OS-02','SD-002','3; 4','',other+'; '+local,'Mission/Reliability','Dispatch'],
  ['OS-03','SD-003','4',local,local,'Safety — Direct','Dispatch'],
  ['OS-04','SD-004','','','','Safety — Related','Send'],
 ];
 await saveCodeArchitectureHazardRun(run);
 const descriptor=await read();
 const target={type:'node',traceIds:[trace],hazardSourceId:'repo-a',label:'Send'};
 const {indices}=await queryHazardRows(descriptor,{operation:'query',target});
 expect(Array.from(indices)).toEqual([1,2]);
 expect(await queryHazardRows(descriptor,{operation:'query',target,analysisGroup:'hazards'})).toEqual({indices:[2],total:1});
 expect(await queryHazardRows(descriptor,{operation:'query',target,analysisGroup:'mission-reliability'})).toEqual({indices:[1],total:1});
 const page=await queryHazardRows(descriptor,{indices});
 expect(page.rows.map(row=>row[5])).toEqual(['Mission/Reliability','Safety — Direct']);
 expect(Array.from(page.rowIndices)).toEqual([1,2]);
});

test('selected rows share validation across batches and reject a changed revision',async()=>{
 const run=fixture();
 await saveCodeArchitectureHazardRun(run);
 const descriptor=await read();
 const validate=jest.spyOn(tableIndex,'validateHazardTableIndex');
 try {
  const indices=Array.from({length:205},(_,i)=>999-i);
  const ids=[];
  for await(const page of streamHazardSummary(descriptor,{indices})) ids.push(...page.rows.map(row=>row[0]));
  expect(ids).toEqual(indices.map(i=>'HA-'+i));
  expect(validate).toHaveBeenCalledTimes(1);
 } finally {validate.mockRestore();}
 await expect(streamHazardSummary(descriptor,{indices:[1000]}).next()).rejects.toThrow(/selection/);
 const stream=streamHazardSummary(descriptor);
 await stream.next();
 await saveCodeArchitectureHazardRun({...run,updatedAt:new Date().toISOString()});
 await expect(stream.next()).rejects.toThrow(/changed/);
},30000);

test('line items and audit restore only their requested saved sheets',async()=>{
 const run=fixture();
 run.generatedSheets.Summary=[['UCA / SD ID','Source Evidence','Source Records (Header = 1)'],['F1','detail','2']];
 run.generatedSheets['Scenario Audit']=[['ID','JSON'],['S1','{}']];
 run.generatedSheets['Functional Decomposition']=[['Control Action','Source Line Ranges','Trace ID'],['command','line 1','T1']];
 await saveCodeArchitectureHazardRun(run);
 const descriptor=await read();
 expect(descriptor[PAGED_HAZARD]).toBeTruthy();
 const view=await resolveCodeArchitectureHazardRun(descriptor,sheetReadOptions(descriptor));
 expect(view.architectureRowsSnapshot).toBeUndefined();
 expect(view.generatedSheets).toEqual({Summary:[['UCA / SD ID','Source Records (Header = 1)'],['F1','2']],
 'Functional Decomposition':[['Control Action','Trace ID'],['command','T1']]});
 const audit=await resolveCodeArchitectureHazardRun(descriptor,sheetReadOptions(descriptor,true));
 expect(audit.generatedSheets.Summary).toBeUndefined();
 expect(audit.generatedSheets['Scenario Audit']).toEqual(run.generatedSheets['Scenario Audit']);
 expect(audit.generatedSheets['Functional Decomposition']).toEqual(run.generatedSheets['Functional Decomposition']);
});
test('diagram trace scan returns just the matching endpoints across saved pages',async()=>{
 const run=fixture();
 const sheet=run.generatedSheets.Summary;
 sheet[0].push('Trace ID','Safety Classification');
 sheet.slice(1).forEach((row,i)=>row.push(i===999?'linked':'other',i===999?'Safety — Direct':'Mission/Reliability'));
 await saveCodeArchitectureHazardRun(run);
 const targets=['linked','other'].map(id=>({traces:[id],ref:id,ends:[{id,label:id}]}));
 const descriptor=await read();
 const levels=[['other','Mission/Reliability'],['linked','Safety Critical']];
 expect(await queryHazardRows(descriptor,{operation:'diagramSafety',targets})).toEqual(levels);
 const result=await queryHazardRows(descriptor,{operation:'diagramSafety',targets,includeAssociations:true});
 expect(result.levels).toEqual(levels);
 expect(diagramHazardIndices(result.index,{type:'node',traceIds:['linked']})).toEqual({hazards:[999],'mission-reliability':[]});
 const mission=diagramHazardIndices(result.index,{type:'node',traceIds:['other']})['mission-reliability'];
 expect(mission).toHaveLength(999);
 expect(result.index.previews.size).toBe(21);
 expect(result.index.previews.get(999)[0]).toBe('HA-999');
});

test('hazard grouping keeps original finding ordinals across pages and excludes source evidence',async()=>{
 const run=fixture(),sheet=run.generatedSheets.Summary;
 sheet[0].push('Scenario ID','UCA / SD ID','Source Evidence');
 sheet.slice(1).forEach((row,i)=>{
  row[1]='H-001 Missing signal'+(i===999?'\nH-002 Late command':'');
  row.push(i===999?'OS-02':'OS-01','F'+i,'synthetic evidence');
 });
 await saveCodeArchitectureHazardRun(run);
 const descriptor=await read();
 const index=await queryHazardRows(descriptor,{operation:'hazardGroups'});
 expect(index.terms).toHaveLength(2);
 expect(index.terms[0].rows).toHaveLength(1000);
 expect(index.terms[1].rows).toEqual([999]);
 expect(index.findings[999]).toMatchObject({id:'F999',scenario:'OS-02',terms:[0,1]});
 expect(JSON.stringify(index)).not.toContain('synthetic evidence');
 const page=await queryHazardRows(descriptor,{operation:'page',indices:index.terms[1].rows,limit:1});
 expect(page.rows[0][page.headers.indexOf('Source Evidence')]).toBe('synthetic evidence');
});
