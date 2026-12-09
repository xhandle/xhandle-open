import 'fake-indexeddb/auto';
import {openDB} from 'idb';
import {summarizeAssurance,loadAssuranceSummary,assuranceSummaryText} from './assuranceSummary';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord} from '../code-architecture-storage/chunkedRecord';

global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));

const baselineSha='a'.repeat(40),targetSha='b'.repeat(40);
const metadata={assuranceBaselineSha:baselineSha,assuranceUpdate:{baselineSha,targetSha,pendingImpactCount:1,synchronized:false}};
const review=(file,id,decision)=>({file,id,operations:{added:1,modified:2,retired:3},diffAssessment:decision?{decision,reason:'Saved evidence-based decision'}:null,examples:[{kind:'added',from:'dispatch',to:'publish',traceId:'REL-1'}]});

test('reports saved outcomes without confusing files, operations, or repeat reviews',()=>{
 const report=summarizeAssurance({sequence:6,metadata,observationAvailable:true,changes:[{path:'src/core.js',kind:'modified'},{path:'new.svg',kind:'added'},{path:'old.js',kind:'deleted'}],reviews:[review('src/core.js',2,'analyze'),review('new.svg',4,'outside-scope'),review('src/core.js',6,'no-impact')]});
 expect(report.complete).toBe(false);expect(report.reviewedFiles).toBe(2);expect(report.reviewEvents).toBe(3);
 expect(report.counts).toEqual({added:1,modified:1,deleted:1,renamed:0});
 expect(report.decisions).toEqual({retained:1,outsideScope:1,analyzed:0,other:0});
 expect(report.totals.added).toBe(3);
 expect(report.entries.find(f=>f.path==='old.js').decision).toBe('Pending');
 expect(assuranceSummaryText(report)).toContain('partial report');
 expect(assuranceSummaryText(report)).toContain('not a net count');
 expect(assuranceSummaryText(report)).toContain('dispatch → publish');
});

test('requires matching completion evidence and an advanced baseline',()=>{
 const completeMetadata={...metadata,assuranceUpdate:{...metadata.assuranceUpdate,synchronized:true,pendingImpactCount:0},automaticAssurance:{baselineSha,targetSha,completedAt:'2026-01-01T00:00:00Z'}};
 const args={sequence:2,metadata:completeMetadata,reviews:[],changes:[],observationAvailable:true};
 expect(summarizeAssurance(args).complete).toBe(false);
 expect(summarizeAssurance({...args,metadata:{...completeMetadata,assuranceBaselineSha:targetSha}}).complete).toBe(true);
});

test('does not infer repository additions or dependent files when comparison evidence is missing',()=>{
 const report=summarizeAssurance({sequence:2,metadata,reviews:[review('src/core.js',2)],changes:[],observationAvailable:false});
 expect(report.text.join(' ')).toContain('unavailable');expect(report.entries[0].kind).toBe('unavailable');
});

test('loads existing immutable review history and original comparison after a completion check',async()=>{
 const scope='summary-test',source='synthetic-source',db=await openCbaIndexedDB();
 try {
  await putRawRecord(db,STORE,scope+':assurance:sequence',2);
  await putRawRecord(db,STORE,scope+':metadata',metadata);
  await putRawRecord(db,STORE,scope+':assurance:version:1:summary',{kind:'Before merge'});
  const summary={kind:'Merged',automatic:true,targetSha,file:'src/core.js',id:2,pages:1,pagesKey:'summary-test:operations:',operations:{added:1}};
  await putRawRecord(db,STORE,scope+':assurance:version:2:summary',summary);
  await putRawRecord(db,STORE,scope+':assurance:version:2',{metadata:{assuranceUpdate:{...metadata.assuranceUpdate,diffAssessment:{decision:'analyze',reason:'Interface changed'}}},rows:{root:'must-not-be-hydrated'}});
  await putRawRecord(db,STORE,'summary-test:operations:0',[{kind:'added',from:'dispatch',to:'publish'}]);
 }finally{db.close();}
 const openObservations=()=>openDB('summary-test-observations',1,{upgrade(database){database.createObjectStore('observations',{keyPath:'id'}).createIndex('source','source');database.createObjectStore('changes');}});
 const observations=await openObservations();
 await observations.put('observations',{id:1,source,baselineSha,targetSha,total:1,origin:'repository'});
 await observations.put('changes',[{kind:'modified',path:'src/core.js'}],[1,0]);
 await observations.put('observations',{id:2,source,baselineSha:targetSha,targetSha,total:0,origin:'repository'});
 observations.close();
 const report=await loadAssuranceSummary({scope,source,openObservations});
 expect(report.counts.modified).toBe(1);expect(report.entries[0].reason).toBe('Interface changed');
 expect(report.entries[0].review.examples[0].from).toBe('dispatch');
 const history=await openCbaIndexedDB();
 await putRawRecord(history,STORE,scope+':assurance:sequence',4);
 await putRawRecord(history,STORE,scope+':assurance:version:4:summary',{kind:'Restored',restoredFrom:0});
 history.close();
 const restored=await loadAssuranceSummary({scope,source,openObservations});
 expect(restored.reviewedFiles).toBe(0);
 const reset=await openCbaIndexedDB();await putRawRecord(reset,STORE,scope+':assurance:sequence',2);reset.close();
 const broken=await openObservations();await broken.delete('changes',[1,0]);broken.close();
 await expect(loadAssuranceSummary({scope,source,openObservations})).rejects.toThrow('incomplete');
});

test('does not describe an invalidated earlier review as a final triage decision',()=>{
 const report=summarizeAssurance({sequence:4,metadata,reviews:[review('src/caller.js',2,'no-impact')],changes:[],observationAvailable:true,pendingDependencies:['src/caller.js','src/other.js']});
 expect(report.entries).toHaveLength(2);
 expect(report.entries.every(file=>file.decision==='Pending dependency review')).toBe(true);
 expect(report.decisions.retained).toBe(0);
});
