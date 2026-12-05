const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {packageFixture}=require('../src/lib/claudeCodeStpaReviewFixture.cjs');
const {createWholeReviewJobs}=require('./stpaWholeReviewJob');
const {createDataTools}=require('./stpaWholeReviewTools.cjs');
const {openOrdinalReview,get}=require('./ordinalStpaReviewStore.cjs');
async function settle(manager,id){for(let i=0;i<600;i++){const result=await manager.status(id);if(result.status!=='running')return result;await new Promise(r=>setTimeout(r,10));}throw Error('Job did not finish');}
test('paged whole-dataset review uploads atomically, preserves source/analyst fields, and resumes without whole result hydration',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'synthetic-ordinal-review-')),pkg=packageFixture();pkg.rows=pkg.rows.map((row,i)=>({...row,id:'HA-'+(i+1),cells:{...row.cells,'Raw Analysis Row ID':'HA-'+(i+1)}}));
 const header={version:pkg.version,columns:pkg.columns,scope:pkg.scope,context:pkg.context,total:pkg.rows.length,sourceCount:1};let manager;
 try{
  manager=createWholeReviewJobs({root,run:async({directory})=>{const engine=await createDataTools(directory);try{const result=await engine.call('query_dataset',{sql:'SELECT count(*) AS total FROM assessments'});assert.equal(result.rows[0].total,pkg.rows.length);await engine.call('apply_corrections',{updates:[{id:'HA-1',values:[{column:'Causal Factor',value:'Synthetic corrected causal factor.'}]}]});throw Object.assign(Error('Synthetic restart'),{code:'CLI_REVIEW_RETRY'});}finally{await engine.close();}}});
  const {jobId}=await manager.prepareOrdinal({header});await manager.uploadOrdinal(jobId,'sources',0,[{traceId:'synthetic',codeEvidence:{files:[{filePath:'synthetic.js',content:'function synthetic() { return true; }'}]}}]);
  await manager.uploadOrdinal(jobId,'rows',0,pkg.rows);await manager.uploadOrdinal(jobId,'rows',0,pkg.rows);
  await assert.rejects(manager.uploadOrdinal(jobId,'rows',0,pkg.rows.map(row=>({...row,cells:{...row.cells,Loss:'changed'}}))),/differs/);
  await manager.startOrdinal(jobId);assert.equal((await settle(manager,jobId)).status,'pending');await manager.dispose();
  manager=createWholeReviewJobs({root,run:async({directory})=>{const engine=await createDataTools(directory);try{const result=await engine.call('query_dataset',{sql:'SELECT "Causal Factor" AS value FROM assessments WHERE _assessment_id=\'HA-1\''});assert.equal(result.rows[0].value,'Synthetic corrected causal factor.');await engine.call('complete_review');}finally{await engine.close();}}});
  assert.equal((await manager.prepareOrdinal({header,jobId})).progress.rows,pkg.rows.length);await manager.startOrdinal(jobId);const final=await settle(manager,jobId);assert.equal(final.status,'complete',JSON.stringify(final));assert.equal(final.rows,undefined);
  const page=await manager.ordinalPage(jobId,0,1);assert.equal(page.rows.length,1);assert.equal(page.rows[0].cells['Causal Factor'],'Synthetic corrected causal factor.');
  const db=openOrdinalReview(path.join(root,jobId),{readOnly:true});assert.equal(get(db,'progress').completed,true);db.close();
 }finally{await manager?.dispose();await fs.rm(root,{recursive:true,force:true});}
});
test('a lost renderer handle discovers the same durable upload and analyst locks reject corrections',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'synthetic-ordinal-handle-')),pkg=packageFixture();const rows=pkg.rows.map((row,i)=>({...row,id:'HA-'+(i+1),cells:{...row.cells,'Raw Analysis Row ID':'HA-'+(i+1)},analystValues:{'Safety Constraint':row.cells['Safety Constraint']}}));
 const header={version:pkg.version,columns:pkg.columns,scope:pkg.scope,context:pkg.context,total:rows.length,sourceCount:1};const manager=createWholeReviewJobs({root,run:async()=>{}});let engine;
 try{const first=await manager.prepareOrdinal({header});await manager.uploadOrdinal(first.jobId,'rows',0,rows);const recovered=await manager.prepareOrdinal({header});assert.equal(recovered.jobId,first.jobId);assert.equal(recovered.progress.rows,rows.length);
 engine=await createDataTools(path.join(root,first.jobId));await assert.rejects(engine.call('apply_corrections',{updates:[{id:'HA-1',values:[{column:'Safety Constraint',value:'Changed locked text'}]}]}),/analyst-owned/);
 const row=(await require('./ordinalStpaReviewStore.cjs').ordinalReviewPage(path.join(root,first.jobId),0,1)).rows[0];assert.equal(row.cells['Safety Constraint'],rows[0].cells['Safety Constraint']);
 }finally{await engine?.close();await manager.dispose();await fs.rm(root,{recursive:true,force:true});}
});
test('semantic dependency and complete evidence indexes cross upload and review windows',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'synthetic-ordinal-semantics-')),pkg=packageFixture(130);pkg.rows=pkg.rows.map((row,i)=>({...row,id:'HA-'+(i+1),cells:{...row.cells,'Raw Analysis Row ID':'HA-'+(i+1),'Software Safety Requirement':i===129?'The controller shall call beta before calling alpha.':'The controller shall call alpha before calling beta.'}}));
 const source={fromFunction:'Controller',controlAction:'Publish target',toFunction:'Consumer',code:'Complete synthetic source.\n'.repeat(1500)},header={version:pkg.version,columns:pkg.columns,scope:pkg.scope,context:pkg.context,total:pkg.rows.length,sourceCount:1};const manager=createWholeReviewJobs({root,run:async()=>{}});let engine;
 try{const {jobId}=await manager.prepareOrdinal({header});await manager.uploadOrdinal(jobId,'sources',0,[source]);await manager.uploadOrdinal(jobId,'rows',0,pkg.rows.slice(0,64));await manager.uploadOrdinal(jobId,'rows',64,pkg.rows.slice(64));engine=await createDataTools(path.join(root,jobId));
 const found=await engine.call('query_dataset',{sql:"SELECT assessment_id,issue FROM review_findings WHERE assessment_id='HA-1' AND kind='ordering_dependencies'"});assert(found.rows.some(row=>/Reciprocal/.test(row.issue)),'Cross-window reciprocal dependency was lost');
 const ordered=await engine.call('query_dataset',{sql:'SELECT count(*) AS count FROM ordering_dependencies'});assert.equal(ordered.rows[0].count,130);
 const link=await engine.call('query_dataset',{sql:'SELECT count(*) AS count FROM interface_evidence'});assert.equal(link.rows[0].count,2);
 const parts=await engine.call('query_dataset',{sql:"SELECT p.value FROM source_parts p JOIN evidence_fields f ON p.content_id=f.content_id WHERE f.source_table='evidence' AND f.path='/code' ORDER BY p.part"});assert.equal(parts.rows.map(row=>row.value).join(''),source.code);
 const advisory=await engine.call('validate_dataset');assert(advisory.reviewAdvisory.concerns>0);
 }finally{await engine?.close();await manager.dispose();await fs.rm(root,{recursive:true,force:true});}
});
