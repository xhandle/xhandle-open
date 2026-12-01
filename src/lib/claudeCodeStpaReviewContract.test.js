const {assertPackage,assessmentIssues,applyCorrections,genericStpaFallbacks,validateWholeReview}=require('./claudeCodeStpaReviewContract.mjs');
const {packageFixture}=require('./claudeCodeStpaReviewFixture.cjs');
const {bestEffortStpaDraft}=require('../features/code-architecture-hazard-analysis/stpaCompletionPolicy');
const response=(ids,updates=[],additions=[],deletions=[])=>({reviewedIds:ids,updates,additions,deletions});
test('full typed package and stable IDs are mandatory',()=>{
 const pkg=packageFixture();expect(assertPackage(pkg)).toBe(pkg);expect(assessmentIssues(pkg)).toEqual([]);
 expect(()=>assertPackage({...pkg,rows:[...pkg.rows,pkg.rows[0]]})).toThrow(/unique/);
 expect(()=>assertPackage({...pkg,rows:[{...pkg.rows[0],cells:{}}]})).toThrow(/every/);
});
test('applies corrections while preserving source data, requiring exact review coverage',()=>{
 const pkg=packageFixture();const next=applyCorrections(pkg,['row-1'],response(['row-1'],[{id:'row-1',values:[{column:'Causal Factor',value:'Validity deadline is not checked.'}]}]));
 expect(next.changed).toBe(true);expect(next.package.rows[0].cells['Causal Factor']).toMatch(/deadline/);expect(pkg.rows[0].cells['Causal Factor']).toBe('Missing deadline validation');
 expect(()=>applyCorrections(pkg,['row-1'],response([]))).toThrow(/coverage/);
 expect(()=>applyCorrections(pkg,['row-1'],response(['row-1'],[{id:'row-1',values:[{column:'Control Action',value:'Stop vehicle'}]}]))).toThrow(/protected/);
});
test('allows a new scenario and deduplication without dropping modeled cases',()=>{
 const pkg=packageFixture();const result=applyCorrections(pkg,['row-1'],response(['row-1'],[],[{id:'cli:scenario-1',sourceRowId:'row-1',values:[{column:'Causal Scenario',value:'A stale timestamp causes acceptance of an expired target.'}]}],[{id:'row-1',duplicateOf:'row-2'}]));
 expect(result.package.rows.map(r=>r.id)).toEqual(['row-2','cli:scenario-1']);expect(result.issues).toEqual([]);
 const different=packageFixture();different.rows[1].cells['Guide Phrase']='Not provided';
 expect(()=>applyCorrections(different,['row-1'],response(['row-1'],[],[],[{id:'row-1',duplicateOf:'row-2'}]))).toThrow(/same modeled case/);
});
test('semantic structure catches broken links, incomplete assessments and conflicting classification',()=>{
 const pkg=packageFixture();pkg.rows[0].cells['Safety Constraint → UCA ID']='missing';pkg.rows[0].cells['Safety Constraint']='TBD';pkg.rows[0].cells['Safety Significant']='Yes';
 expect(assessmentIssues(pkg).join(' ')).toMatch(/Broken.*reference/);expect(assessmentIssues(pkg).join(' ')).toMatch(/shall/);expect(assessmentIssues(pkg).join(' ')).toMatch(/classification/);
});
test.each(['Not provided','Provided too early','Provided too late','Provided in wrong order','Stopped too soon','Applied too long','Provided incorrectly'])('detects actual generator recovery narratives: %s',phrase=>{
 const pkg=packageFixture(1),draft=bestEffortStpaDraft({id:'row-1',action:'Publish target',to:'Consumer',phrase});
 const fields={uca:'Unsafe Control Action',loss:'Loss',hazard:'Hazard',causalScenario:'Causal Scenario',causalFactor:'Causal Factor',safetyConstraint:'Safety Constraint',softwareRequirement:'Software Safety Requirement',verification:'Verification',assumptions:'Assumptions',applicabilityRationale:'Guide Phrase Applicability Rationale'};
 for(const [key,column] of Object.entries(fields))pkg.rows[0].cells[column]=draft[key];
 expect(genericStpaFallbacks(pkg)).toEqual([{id:'row-1',columns:expect.arrayContaining(Object.values(fields))}]);
 expect(()=>validateWholeReview(pkg,pkg.rows)).not.toThrow(); // Detected narratives are review cues, not semantic completion gates.
 const classified=JSON.parse(JSON.stringify(pkg));classified.rows[0].cells['Safety Classification']='Safety — Related';classified.rows[0].cells['Safety Significant']='Yes';
 expect(()=>validateWholeReview(pkg,classified.rows)).not.toThrow();
 const excluded=JSON.parse(JSON.stringify(pkg));Object.assign(excluded.rows[0].cells,{'Guide Phrase Applicable':'No','Safety Classification':'Not applicable','Safety Significant':'No'});
 expect(()=>validateWholeReview(pkg,excluded.rows)).toThrow(/case-specific applicability/);
 excluded.rows[0].cells['Guide Phrase Applicability Rationale']='This operating mode does not consume published targets; its static target is selected before entry.';
 expect(()=>validateWholeReview(pkg,excluded.rows)).not.toThrow();
 const corrected=packageFixture(1);expect(genericStpaFallbacks(corrected)).toEqual([]);expect(()=>validateWholeReview(pkg,corrected.rows)).not.toThrow();
});
