const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const completeReview=engine=>engine.call('complete_review');
const {createDataTools}=require('./stpaWholeReviewTools.cjs');const {packageFixture,fallbackPackageFixture}=require('../src/lib/claudeCodeStpaReviewFixture.cjs');
async function setup(count=2,options,factory=packageFixture){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'synthetic-stpa-whole-'));const pkg=factory(count);await fs.writeFile(path.join(dir,'dataset.json'),JSON.stringify(pkg),{mode:0o600});const engine=await createDataTools(dir,options);return {dir,pkg,engine,dispose:async()=>{await engine.close();await fs.rm(dir,{recursive:true,force:true});}};}
test('ordering clauses remain queryable and new exclusions expose the previous mechanism without a sign-off gate',async()=>{
 const {dependencyPackageFixture}=require('../src/lib/claudeCodeStpaReviewFixture.cjs');const t=await setup(10,undefined,dependencyPackageFixture);
 try{
  const info=await t.engine.call('inspect_dataset');assert.match(info.tables.ordering_dependencies,/before_operation/);
  const result=await t.engine.call('query_dataset',{sql:"SELECT assessment_id,before_operation,after_operation FROM ordering_dependencies WHERE assessment_id='row-1' AND field='Software Safety Requirement'"});assert.deepEqual(result.rows,[{assessment_id:'row-1',before_operation:'estimate_speed',after_operation:'smooth_heading'}]);
  const applied=await t.engine.call('apply_corrections',{updates:[{id:'row-1',values:[{column:'Software Safety Requirement',value:'The software shall invoke smooth_heading before computing estimate_speed.'}]}]});assert.equal(applied.applied,true);assert.equal(applied.affectedReview.byKind.ordering_dependencies,undefined);
  const excluded=await t.engine.call('apply_corrections',{updates:[{id:'row-4',values:[{column:'Guide Phrase Applicable',value:'No'},{column:'Guide Phrase Applicability Rationale',value:'This synthetic exclusion must be checked for lost information coverage.'},{column:'Safety Classification',value:'Not applicable'},{column:'Safety Significant',value:'No'}]}]});assert.equal(excluded.applied,true);assert.equal(excluded.newExclusions.count,1);assert.match(excluded.newExclusions.examples[0].previousMechanism,/wrong-sign yaw/);assert.equal(excluded.newExclusions.advisory,true);
  assert.equal((await t.engine.call('validate_dataset')).valid,true);assert.equal((await t.engine.call('complete_review')).completed,true);
 }finally{await t.dispose();}
});
test('multi-field correction feedback refreshes sibling concerns and remains advisory',async()=>{
 const {coherentPackageFixture}=require('../src/lib/claudeCodeStpaReviewFixture.cjs');const t=await setup(7,undefined,coherentPackageFixture);
 try{
  const info=await t.engine.call('inspect_dataset');assert.equal(info.reviewAdvisory.byKind.requirement_test_conflict,1);assert.equal(info.reviewAdvisory.byKind.scope_boundary_conflict,2);
  const patch=await t.engine.call('apply_corrections',{updates:[{id:'row-1',values:[
   {column:'Safety Classification',value:'Safety — Related'},{column:'Safety Significant',value:'Yes'},
   {column:'Safety Significance Rationale',value:'An external controller owns actuation; invalid model data can contribute only if its guard fails.'},
   {column:'Assumptions',value:'The predictor has no actuator authority; an external controller owns actuation and missing-prediction handling.'},
  ]},{id:'row-2',values:[{column:'Verification',value:'Delay output beyond its configured window; assert rejection, invalid-status signaling and no safe fallback is returned.'}]}]});
  assert.equal(patch.applied,true);assert.equal(patch.affectedReview.scope,'affected_interfaces');assert.equal(patch.affectedReview.concerns,0);
  const findings=await t.engine.call('query_dataset',{sql:"SELECT kind FROM review_findings WHERE kind IN ('requirement_test_conflict','scope_boundary_conflict')"});assert.equal(findings.rows.length,0);
  const validation=await t.engine.call('validate_dataset');assert.equal(validation.valid,true);assert.equal(validation.reviewAdvisory.advisory,true);assert.equal(validation.reviewAdvisory.byKind.exclusion_coverage,1);assert.equal(validation.reviewAdvisory.byKind.mechanism_protection_gap,1);
  assert.equal((await t.engine.call('complete_review')).completed,true);
 }finally{await t.dispose();}
});
test('whole-table SQL analyzes and corrects a large export locally, retaining every identity',async()=>{const t=await setup(10000);try{
 const inspected=await t.engine.call('inspect_dataset');assert.equal(inspected.totalRows,10000);
 const result=await t.engine.call('query_dataset',{sql:'SELECT COUNT(*) AS total, COUNT(DISTINCT "Control Action") AS actions FROM assessments'});assert.equal(result.rows[0].total,10000);
 const applied=await t.engine.call('apply_corrections',{updatesSql:`SELECT _assessment_id AS id, 'Causal Factor' AS column, 'Missing validity guard.' AS value FROM assessments`});assert.equal(applied.updated,10000);assert.equal(applied.applied,true);
 assert.equal((await completeReview(t.engine)).completed,true);const saved=JSON.parse(await fs.readFile(path.join(t.dir,'working.json'),'utf8'));assert.equal(saved.rows.length,10000);assert.ok(saved.rows.every((r,i)=>r.id===t.pkg.rows[i].id&&r.cells['Causal Factor']==='Missing validity guard.'));
 }finally{await t.dispose();}});
test('protected mutations and invalid requirements are rejected with repair feedback in the same engine',async()=>{const t=await setup();try{
 await t.engine.call('inspect_dataset');await assert.rejects(t.engine.call('apply_corrections',{updatesSql:`SELECT _assessment_id AS id, 'Control Action' AS column, 'Unknown' AS value FROM assessments`}),{code:'CLAUDE_CODE_REVIEW_INVALID'});
 const invalid=await t.engine.call('apply_corrections',{updatesSql:`SELECT _assessment_id AS id, 'Safety Constraint' AS column, 'Prevent stale inputs' AS value FROM assessments`});assert.equal(invalid.applied,false);
 assert.equal((await completeReview(t.engine)).completed,true);
 }finally{await t.dispose();}});
test('SQL tools cannot write databases, attach files, load extensions or execute unbounded queries',async()=>{const t=await setup(2,{queryTimeoutMs:100});try{
 for(const sql of ['ATTACH DATABASE \'/tmp/forbidden\' AS external','DELETE FROM assessments',"SELECT load_extension('/tmp/forbidden')"]){await assert.rejects(t.engine.call('query_dataset',{sql}));}
 await assert.rejects(t.engine.call('query_dataset',{sql:'WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<500) SELECT x FROM n'}));
 await assert.rejects(t.engine.call('query_dataset',{sql:'WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n) SELECT sum(x) FROM n'}),/time limit/);
 assert.equal((await t.engine.call('query_dataset',{sql:'SELECT COUNT(*) AS n FROM assessments'})).rows[0].n,2);
 }finally{await t.dispose();}});
test('corrections survive reopening the tool engine and completion cannot bypass analysis',async()=>{const t=await setup();let reopened;try{
 await assert.rejects(t.engine.call('complete_review'),/Analyze/);await t.engine.call('inspect_dataset');await t.engine.call('apply_corrections',{updatesSql:`SELECT _assessment_id AS id, 'Causal Factor' AS column, 'Saved correction.' AS value FROM assessments`});await t.engine.close();reopened=await createDataTools(t.dir);assert.equal((await reopened.call('query_dataset',{sql:'SELECT DISTINCT "Causal Factor" AS factor FROM assessments'})).rows[0].factor,'Saved correction.');assert.equal((await completeReview(reopened)).completed,true);
 }finally{await reopened?.close();await t.dispose();}});
test('failed SQL initialization returns feedback instead of leaving the review hanging',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'synthetic-whole-init-')),pkg=packageFixture();pkg.columns.push({name:'loss'});for(const row of pkg.rows)row.cells.loss='Synthetic duplicate SQL column';await fs.writeFile(path.join(dir,'dataset.json'),JSON.stringify(pkg));const engine=await createDataTools(dir);try{await assert.rejects(engine.call('inspect_dataset'),/could not initialize/);}finally{await engine.close();await fs.rm(dir,{recursive:true,force:true});}
});
test('fallback fields remain indexed advisory cues and automatic concrete repairs persist across the complete export',async()=>{
 const t=await setup(2506,undefined,fallbackPackageFixture);let reopened;
 try{
  const info=await t.engine.call('inspect_dataset');assert.equal(info.genericFallbackReview.remainingAssessments,2506);assert.equal(info.genericFallbackReview.affectedFields.Loss,2506);
  const findings=await t.engine.call('query_dataset',{sql:'SELECT COUNT(DISTINCT assessment_id) AS rows, COUNT(*) AS fields FROM review_findings'});assert.equal(findings.rows[0].rows,2506);assert.equal(findings.rows[0].fields,25060);
  assert.equal((await t.engine.call('validate_dataset')).valid,true);
  await t.engine.call('apply_corrections',{updatesSql:`SELECT _assessment_id AS id, 'Safety Significance Rationale' AS column, 'Only target freshness and task completion are in scope.' AS value FROM assessments`});
  assert.equal((await t.engine.call('validate_dataset')).valid,true);
  // A valid correction of one field must not be blocked by other preexisting fallback fields.
  const normal=packageFixture(1).rows[0].cells;
  const partial=await t.engine.call('apply_corrections',{updatesSql:`SELECT _assessment_id AS id, 'Loss' AS column, 'Loss of the target-dependent operation' AS value FROM assessments`});assert.equal(partial.applied,true);
  assert.equal((await t.engine.call('validate_dataset')).genericFallbackAssessments,2506);
  const columns=Object.keys(info.genericFallbackReview.affectedFields);
  const sql=columns.map(column=>`SELECT _assessment_id AS id, '${column}' AS column, '${normal[column].replace(/'/g,"''")}' AS value FROM assessments`).join(' UNION ALL ');
  const applied=await t.engine.call('apply_corrections',{updatesSql:sql});assert.equal(applied.applied,true);assert.equal(applied.updated,2506);
  assert.equal((await t.engine.call('query_dataset',{sql:'SELECT COUNT(*) AS n FROM review_findings'})).rows[0].n,0);
  assert.equal((await t.engine.call('validate_dataset')).valid,true);await completeReview(t.engine);
  const progress=JSON.parse(await fs.readFile(path.join(t.dir,'progress.json'),'utf8'));assert.equal(progress.genericFallbackInitial,2506);assert.equal(progress.genericFallbackRemaining,0);
  await t.engine.close();reopened=await createDataTools(t.dir);assert.equal((await reopened.call('inspect_dataset')).genericFallbackReview.remainingAssessments,0);
  const saved=JSON.parse(await fs.readFile(path.join(t.dir,'working.json'),'utf8'));assert.equal(saved.completed,true);assert.equal(saved.rows.length,2506);assert.equal(saved.rows.at(-1).id,'row-2506');
 }finally{await reopened?.close();await t.dispose();}
});
test('practical review can complete without semantic receipts or a zero advisory-finding count',async()=>{
 const {semanticPackageFixture}=require('../src/lib/claudeCodeStpaReviewFixture.cjs');const t=await setup(5,undefined,semanticPackageFixture);
 try{const inspected=await t.engine.call('inspect_dataset');assert.equal(inspected.genericFallbackReview.advisory,true);const validation=await t.engine.call('validate_dataset');assert.equal(validation.validationScope,'data_integrity');assert.equal(validation.valid,true);assert.equal((await t.engine.call('complete_review')).completed,true);await assert.rejects(t.engine.call('record_interface_checks',{}),/Unknown/);await assert.rejects(t.engine.call('record_global_consistency',{}),/Unknown/);
 }finally{await t.dispose();}
});
test('legacy sign-off checkpoints retain corrections and investigation notes without reinstating certification gates',async()=>{
 const t=await setup();let reopened;
 try{
  await t.engine.close();const rows=JSON.parse(JSON.stringify(t.pkg.rows));rows[0].cells['Causal Factor']='Retained correction: the consumer omits the configured expiry guard.';
  await fs.writeFile(path.join(t.dir,'working.json'),JSON.stringify({rows,analysisCalls:12,correctionCalls:1,changedRecords:1,completed:false,qualityPolicy:'interface-fit-review-v2',verificationPolicy:'interface-fit-review-v2',interfaceChecks:{},reconciliation:null,reviewNotes:'Retain the saved expiry-guard correction and continue the remaining practical review.'}));
  reopened=await createDataTools(t.dir);const info=await reopened.call('inspect_dataset');assert.match(info.reviewNotes,/Retain the saved expiry/);assert.equal(info.interfaceReview,undefined);await reopened.call('complete_review');
  const saved=JSON.parse(await fs.readFile(path.join(t.dir,'working.json'),'utf8'));assert.equal(saved.rows[0].cells['Causal Factor'],rows[0].cells['Causal Factor']);assert.equal(saved.interfaceChecks,undefined);assert.equal(saved.reconciliation,undefined);assert.equal(saved.qualityPolicy,'interface-contract-review-v6');assert.equal(saved.completed,true);
 }finally{await reopened?.close();await t.dispose();}
});
test('semantic concerns and exact evidence links cover unchanged results without accepting file-topic substitution',async()=>{
 const {semanticPackageFixture}=require('../src/lib/claudeCodeStpaReviewFixture.cjs');const t=await setup(5,undefined,semanticPackageFixture);
 try{
  const info=await t.engine.call('inspect_dataset');assert.ok(info.reviewContext.concerns>=5);
  const kinds=(await t.engine.call('query_dataset',{sql:'SELECT DISTINCT kind FROM review_findings'})).rows.map(row=>row.kind);assert.ok(kinds.includes('ordering_conflict'));assert.ok(kinds.includes('classification_harm'));
  const linked=(await t.engine.call('query_dataset',{sql:"SELECT i.control_action,e.value FROM interfaces i JOIN interface_evidence l ON l.interface_id=i.interface_id JOIN evidence e ON e.ordinal=l.ordinal WHERE i.interface_id=(SELECT interface_id FROM assessment_interfaces WHERE assessment_id='row-2') AND l.source_table='evidence'"})).rows;assert.equal(linked.length,1);assert.match(linked[0].value,/Acquire audit logger/);
  assert.equal((await t.engine.call('complete_review')).completed,true);
 }finally{await t.dispose();}
});
test('tool activity reports real stages and timestamps without treating polling as work',async()=>{
 const t=await setup();try{
  const progress=async()=>JSON.parse(await fs.readFile(path.join(t.dir,'progress.json'),'utf8'));
  await t.engine.call('inspect_dataset');const inspected=await progress();assert.equal(inspected.reviewPhase,'analyzing');assert.ok(inspected.lastActivityAt>0);
  await new Promise(resolve=>setTimeout(resolve,20));assert.equal((await progress()).lastActivityAt,inspected.lastActivityAt);
  await t.engine.call('apply_corrections',{updates:[]});assert.equal((await progress()).reviewPhase,'correcting');
  await t.engine.call('validate_dataset');assert.equal((await progress()).reviewPhase,'verifying');assert.ok((await progress()).lastActivityAt>inspected.lastActivityAt);
  await completeReview(t.engine);assert.equal((await progress()).reviewPhase,'verifying');
 }finally{await t.dispose();}
});
test('wide duplicated evidence remains fully readable in bounded indexed parts and investigation notes survive restart',async()=>{
 const source='Synthetic source text with unicode \u{1f680} and complete lines.\n'.repeat(1800);
 const factory=count=>({...packageFixture(count),context:{sourceEvidence:[{fromFunction:'Controller',controlAction:'Publish target',toFunction:'Consumer',file:{body:source},original:{body:source}},{file:{body:source}}]}});
 const t=await setup(2,undefined,factory);let reopened;
 try{
  const info=await t.engine.call('inspect_dataset');assert.equal(info.sourceAccess.wideRecords,2);assert.equal(info.sourceAccess.uniqueLongValues,1);
  await assert.rejects(t.engine.call('query_dataset',{sql:'SELECT value FROM evidence LIMIT 1'}),/evidence_fields/);
  const fields=await t.engine.call('query_dataset',{sql:"SELECT content_id FROM evidence_fields WHERE source_table='evidence' AND ordinal=0 AND path='/file/body'"});const id=fields.rows[0].content_id;
  let restored='';for(let offset=0;;offset+=2){const parts=await t.engine.call('query_dataset',{sql:`SELECT part,value FROM source_parts WHERE content_id='${id}' ORDER BY part LIMIT 2 OFFSET ${offset}`});restored+=parts.rows.map(row=>row.value).join('');if(parts.rows.length<2)break;}
  assert.equal(restored,source);
  await t.engine.call('save_review_notes',{notes:'Inspected the exact target-publication contract. Next: repair the consumer expiry guard, then verify the target timing cases.'});
  await t.engine.close();reopened=await createDataTools(t.dir);const resumed=await reopened.call('inspect_dataset');assert.match(resumed.reviewNotes,/repair the consumer expiry guard/);
  const progress=JSON.parse(await fs.readFile(path.join(t.dir,'progress.json'),'utf8'));assert.equal(progress.lastToolError,'output_limit');assert.equal(progress.toolErrors,1);
 }finally{await reopened?.close();await t.dispose();}
});
