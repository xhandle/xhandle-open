const test=require('node:test'),assert=require('node:assert/strict');
const {semanticIndex}=require('./stpaReviewSemantics.cjs');
const {packageFixture,semanticPackageFixture}=require('../src/lib/claudeCodeStpaReviewFixture.cjs');
const {coherentPackageFixture}=require('../src/lib/claudeCodeStpaReviewFixture.cjs');
const {dependencyPackageFixture}=require('../src/lib/claudeCodeStpaReviewFixture.cjs');
const {interfaceContractPackageFixture}=require('../src/lib/claudeCodeStpaReviewFixture.cjs');
test('misapplied recipes and conditional protections are advisory concerns while valid solver and pose tests are preserved',()=>{
 const index=semanticIndex(interfaceContractPackageFixture());
 for(let i=1;i<=5;i++)for(const kind of ['conditional_protection','test_contract_fit'])assert.ok(index.findings.some(f=>f.id==='row-'+i&&f.kind===kind));
 for(const id of ['row-6','row-7'])assert.ok(!index.findings.some(f=>f.id===id));
 const recipeConcern=index.findings.find(f=>f.kind==='test_contract_fit');assert.match(recipeConcern.issue,/callable's contract/);assert.doesNotMatch(recipeConcern.issue,/Specify a positive joint-frame/);
});
test('dependency and fault-stimulus cues distinguish contradictions from valid controls and separate contexts',()=>{
 const index=semanticIndex(dependencyPackageFixture()),has=(id,kind)=>index.findings.some(f=>f.id===id&&f.kind===kind);
 assert.ok(has('row-1','ordering_dependencies'));assert.ok(has('row-2','ordering_dependencies'));assert.match(index.findings.find(f=>f.id==='row-1'&&f.kind==='ordering_dependencies').issue,/Reciprocal/);
 assert.ok(index.orderingDependencies.some(c=>c.assessmentId==='row-1'&&c.before==='estimate_speed'&&c.after==='smooth_heading'));
 assert.ok(has('row-3','exclusion_scope'));assert.ok(has('row-5','frame_test_validity'));assert.ok(has('row-6','timing_stimulus'));
 for(const id of ['row-7','row-8','row-9','row-10'])assert.ok(!index.findings.some(f=>f.id===id),id);
});
test('consistent before/after aliases stay consistent and numeric units do not change timing interpretation',()=>{
 const pkg=dependencyPackageFixture();pkg.rows[0].cells['Software Safety Requirement']='The software shall compute estimate_speed after invoking smooth_heading.';
 pkg.rows[5].cells['Software Safety Requirement']='The decoder shall warn at 0.08 seconds and reject output at 120 milliseconds.';
 const index=semanticIndex(pkg);assert.ok(!index.findings.some(f=>f.kind==='ordering_dependencies'));assert.ok(index.findings.some(f=>f.id==='row-6'&&f.kind==='timing_stimulus'));
 pkg.rows[5].cells.Verification='Use a controlled baseline fixed at 75 ms and introduce a 50 ms delay; measure total elapsed time and assert warning and rejection at 125 ms.';
 assert.ok(!semanticIndex(pkg).findings.some(f=>f.id==='row-6'&&f.kind==='timing_stimulus'));
});
test('different operation names expose alias review without asserting a proven dependency cycle',()=>{
 const pkg=dependencyPackageFixture();pkg.rows[0].cells['Software Safety Requirement']='The software shall compute velocity before invoking heading_smoothing.';
 const findings=semanticIndex(pkg).findings.filter(f=>f.kind==='ordering_dependencies');assert.equal(findings.length,2);assert.ok(findings.every(f=>/Resolve aliases/.test(f.issue)));
});
test('coherence cues locate five contradictions and respect distinct contexts and adequate protections',()=>{
 const index=semanticIndex(coherentPackageFixture());
 const has=(id,kind)=>index.findings.some(f=>f.id===id&&f.kind===kind);
 assert.ok(has('row-2','requirement_test_conflict'));
 assert.ok(has('row-1','scope_boundary_conflict'));assert.ok(has('row-2','scope_boundary_conflict'));
 assert.ok(has('row-3','mechanism_protection_gap'));
 assert.ok(has('row-4','exclusion_coverage'));assert.ok(has('row-5','classification_harm'));
 assert.ok(!has('row-6','mechanism_protection_gap'));assert.ok(!has('row-7','scope_boundary_conflict'));
 assert.ok(index.findings.find(f=>f.id==='row-1'&&f.kind==='scope_boundary_conflict').related.includes('row-2'));
});
test('prohibited fallback assertions and real applicable sibling coverage are not contradictions',()=>{
 const pkg=coherentPackageFixture();pkg.rows[1].cells.Verification='Delay output; assert rejection and no safe fallback is returned.';
 pkg.rows[2].cells['Software Safety Requirement']='The software shall validate shape and frame consistency against an independent reference transform.';
 Object.assign(pkg.rows[3].cells,{'Function (From)':'Predictor','Control Action':'Publish prediction','Function (To)':'Motion planner'});
 const index=semanticIndex(pkg);assert.ok(!index.findings.some(f=>f.kind==='requirement_test_conflict'||f.kind==='mechanism_protection_gap'||f.kind==='exclusion_coverage'));
});
test('negated direct-harm claims do not fabricate a boundary conflict between external-controller siblings',()=>{
 const pkg=packageFixture();for(const row of pkg.rows)Object.assign(row.cells,{'Assumptions':'An external controller owns actuation.','Safety Significance Rationale':'This does not create a direct physical-harm path to the vehicle; the external controller handles rejection.'});
 assert.ok(!semanticIndex(pkg).findings.some(f=>f.kind==='scope_boundary_conflict'));
});
test('concerns inspect unchanged interface types and related ordering, without labeling matches as proven faults',()=>{
 const pkg=semanticPackageFixture(),index=semanticIndex(pkg),kinds=new Set(index.findings.map(f=>f.kind));
 for(const kind of ['return_type_fit','duration_fit','mechanism_fit','default_response','ordering_conflict'])assert.ok(kinds.has(kind),kind);
 assert.equal(index.interfaces.size,4);assert.equal(index.targets,undefined);
 assert.ok(index.findings.find(f=>f.kind==='ordering_conflict').related.includes('row-5'));
 assert.equal(semanticIndex(packageFixture()).findings.length,0);
});
test('related interface metadata is scoped to the operating context without requiring sign-offs',()=>{
 const pkg=packageFixture(5);
 const define=(i,from,to,context='nominal')=>Object.assign(pkg.rows[i].cells,{'Function (From)':from,'Function (To)':to,'Operational Context ID':context});
 define(0,'Producer','Consumer');define(1,'Producer','Consumer');define(2,'Consumer','Sink');define(3,'Independent','Other');define(4,'Producer','Consumer','other-context');
 const index=semanticIndex(pkg);assert.equal(index.interfaces.size,4);assert.equal(index.rowInterfaces.get('row-1'),index.rowInterfaces.get('row-2'));assert.notEqual(index.rowInterfaces.get('row-1'),index.rowInterfaces.get('row-5'));
 const first=index.interfaces.get(index.rowInterfaces.get('row-1')),related=index.interfaces.get(index.rowInterfaces.get('row-3')),different=index.interfaces.get(index.rowInterfaces.get('row-5'));
 assert.ok(first.nodeIds.some(id=>related.nodeIds.includes(id)));assert.ok(first.nodeIds.every(id=>!different.nodeIds.includes(id)));assert.equal(first.snapshot,undefined);
});
test('large fan-out uses endpoint buckets rather than quadratic neighbor lists',()=>{
 const pkg=packageFixture(10000);for(const [i,row] of pkg.rows.entries())row.cells['Function (To)']='Synthetic consumer '+i;
 const index=semanticIndex(pkg);assert.equal(index.interfaces.size,10000);assert.equal(index.targets,undefined);
 assert.equal([...index.interfaces.values()].reduce((n,group)=>n+group.nodeIds.length,0),20000);
 assert.ok([...index.interfaces.values()].every(group=>!Object.hasOwn(group,'neighbors')));
});
