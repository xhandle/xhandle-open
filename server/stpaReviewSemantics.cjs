// Review concerns guide engineering judgment; keyword matches are not safety proofs.
const crypto=require('node:crypto');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const value=(row,key)=>String(row.cells[key]||'').trim();
const normalized=text=>text.toLowerCase().replace(/\s+/g,' ').trim();
const scopeKey=row=>JSON.stringify(['Operational Context ID','Operational Context'].map(key=>value(row,key)));
const interfaceKey=row=>JSON.stringify(['Architecture Row Ref','Control Edge ID','Function (From)','Control Action','Function (To)'].map(key=>value(row,key)));
const relatedIds=(rows,id)=>{const ids=[];for(const row of rows){if(row.id!==id)ids.push(row.id);if(ids.length===8)break;}return ids;};
const externalBoundary=row=>/no (?:direct )?actuator authority|(?:external|downstream) (?:planner(?:\/controller)?|controller|safety monitor).{0,55}(?:owns?|holds?|responsib|authority|handles?)/i.test([value(row,'Assumptions'),value(row,'Safety Significance Rationale')].join(' '));
const directBoundary=row=>{
 const text=[value(row,'Assumptions'),value(row,'Safety Significance Rationale')].join(' ').replace(/\b(?:no|not|without|cannot|does not)\b[^.;]{0,55}(?:direct physical.harm path|directly (?:affect|govern|command|control))[^.;]*/gi,'');
 return /vehicle (?:control (?:system|loop)|controller).{0,50}(?:depends|consumes|interprets)|(?:directly (?:govern|command|control)|no fallback).{0,50}(?:motion|actuat|steer|accel)|(?:direct physical.harm path|directly affect).{0,100}(?:vehicle|steer|accel)/i.test(text);
};
const permittedDefault=test=>{
 const pattern=/\b(?:or|and|expect|verify|assert|confirm)\b[^.;]{0,55}\bsafe (?:default|fallback)\b/gi;
 return [...test.matchAll(pattern)].some(match=>!/\b(?:no|not|never|without|absence|reject\w*|prohibit\w*)\b/i.test(match[0]));
};
// These intentionally conservative extracts expose clauses for model interpretation.
// Exact identifiers can reveal reciprocal edges; aliases still require source review.
const operation=text=>{
 const matches=[...text.matchAll(/\b(?:invok(?:e|ing)|call(?:ing)?|comput(?:e|ing)|deriv(?:e|ing)|initializ(?:e|ing)|run(?:ning)?|finish(?:ing)?|complet(?:e|ing))\s+(?:the\s+)?([a-z_]\w*)/gi)];
 return matches.length?normalized(matches[matches.length-1][1]):'';
};
const orderingClauses=row=>{
 const clauses=[];
 for(const field of ['Software Safety Requirement','Safety Constraint'])for(const statement of value(row,field).split(/(?<=[.!?])\s+/)){
  const match=/\b(before|after|prior to)\b/i.exec(statement);if(!match)continue;
  const left=operation(statement.slice(0,match.index)),right=operation(statement.slice(match.index+match[0].length));
  clauses.push({assessmentId:row.id,field,before:match[1].toLowerCase()==='after'?right:left,after:match[1].toLowerCase()==='after'?left:right,statement});
 }
 return clauses;
};
const milliseconds=text=>[...text.matchAll(/\b(\d+(?:\.\d+)?)\s*(ms|milliseconds?|seconds?)\b/gi)].map(match=>({value:Number(match[1])*(/^s/i.test(match[2])?1000:1),at:match.index}));
const uncontrolledTiming=(requirement,test)=>{
 const thresholds=milliseconds(requirement).map(item=>item.value),injections=milliseconds(test).filter(item=>/inject|introduce|mock|delay/i.test(test.slice(Math.max(0,item.at-90),item.at+50)));
 if(!thresholds.length||!injections.length)return false;
 const controlled=/fake (?:monotonic )?clock|mock(?:ed)? (?:monotonic )?clock|controlled (?:clock|baseline|elapsed)|(?:set|control|advance).{0,35}(?:total |end.to.end )?elapsed|baseline.{0,40}(?:fixed|set to|\d+\s*ms)/i.test(test);
 return !controlled&&injections.some(item=>item.value<Math.max(...thresholds));
};
function semanticIndex(pkg){
 const interfaces=new Map(),rowInterfaces=new Map(),findings=[],orderingDependencies=[];
 for(const row of pkg.rows){
  const scope=scopeKey(row),id=hash([scope,interfaceKey(row)]);
  if(!interfaces.has(id))interfaces.set(id,{id,scope,rows:[],nodeIds:[]});
  interfaces.get(id).rows.push(row);rowInterfaces.set(row.id,id);
 }
 for(const group of interfaces.values()){
  const row=group.rows[0];
  for(const name of new Set([value(row,'Function (From)'),value(row,'Function (To)')].filter(Boolean))){
   const key=hash([group.scope,name]);group.nodeIds.push(key);
  }
 }
 const add=(row,kind,field,issue,related=[])=>findings.push({id:row.id,kind,field,issue,related});
 for(const group of interfaces.values()){
  const ordering=group.rows.filter(row=>value(row,'Guide Phrase Applicable')==='Yes'&&/\bbefore\b/i.test([value(row,'Software Safety Requirement'),value(row,'Safety Constraint')].join(' ')));
  const applicableRows=group.rows.filter(row=>value(row,'Guide Phrase Applicable')==='Yes');
  const externalRows=applicableRows.filter(externalBoundary),directRows=applicableRows.filter(directBoundary);
  const dependencies=applicableRows.flatMap(orderingClauses).map(clause=>({...clause,interfaceId:group.id}));orderingDependencies.push(...dependencies);
  const pairs=new Map();for(const clause of dependencies){if(!clause.before||!clause.after||clause.before===clause.after)continue;const key=JSON.stringify([clause.before,clause.after]);if(!pairs.has(key))pairs.set(key,[]);pairs.get(key).push(clause);}
  const distinctRequirements=new Set(dependencies.filter(clause=>clause.field==='Software Safety Requirement'&&clause.before&&clause.after).map(clause=>JSON.stringify([clause.before,clause.after])));
  if(distinctRequirements.size>1){
   const dependencyIds=new Set(dependencies.map(clause=>clause.assessmentId)),reciprocalIds=new Set(dependencies.filter(clause=>clause.before!==clause.after&&pairs.has(JSON.stringify([clause.after,clause.before]))).map(clause=>clause.assessmentId));
   const rows=applicableRows.filter(row=>dependencyIds.has(row.id));
   for(const row of rows){const reciprocal=reciprocalIds.has(row.id);
    add(row,'ordering_dependencies','Software Safety Requirement',reciprocal?'Reciprocal before/after requirements on this interface suggest a dependency cycle. Resolve the actual producer/consumer order and update scenarios, requirements and tests together.':'Multiple ordering requirements use different operation names on the same interface. Resolve aliases and input dependencies against source evidence; reconcile any opposing order, rather than treating each requirement independently.',relatedIds(rows,row.id));
   }
  }
  for(const row of group.rows){
   const action=[value(row,'Control Action'),value(row,'Function (To)')].join(' '),scenario=value(row,'Causal Scenario'),test=value(row,'Verification');
   const applicable=value(row,'Guide Phrase Applicable')==='Yes';
   if(applicable){
    const requirement=value(row,'Software Safety Requirement');
    if(uncontrolledTiming(requirement,test))add(row,'timing_stimulus','Verification','An injected delay is smaller than a stated latency threshold without a controlled baseline/clock. Specify total elapsed time and just-below/at/above cases for every warning/error threshold, with exact expected status/output behavior.');
    if(/world (?:coordinate )?frame.{0,65}rotat|rotat.{0,65}world (?:coordinate )?frame/i.test(test)&&/reject|error|invalid/i.test(test)&&!/mismatch|inconsistent|only (?:the )?(?:input|reference)|independent (?:anchor|reference)|invarian|equivarian|jointly|together/i.test(test))add(row,'frame_test_validity','Verification','Establish this callable\'s actual inputs and output before deciding whether the frame change is a fault. Select an applicable stimulus and expected response from that contract; do not prescribe a shared transform or reference-pose test to unrelated helpers.');
    if(/where (?:a )?runtime invariant exists|where (?:a )?runtime invariant applies/i.test(requirement))add(row,'conditional_protection','Software Safety Requirement','Replace the conditional invariant placeholder with a specific behavior/check applicable to this exact interface, a concrete fault and an observable response. Distinguish a proposed test oracle from a runtime guard; do not invent an unavailable solver, inverse or reference input.');
    if(/world frame/i.test(test)&&/(?:arctan2|atan2)/i.test(test)&&/composition order/i.test(test)&&/time.step/i.test(test))add(row,'test_contract_fit','Verification','This test mixes several mathematical mechanisms and inputs. Check each stimulus, oracle and expected output against this callable\'s contract; replace copied recipe fragments with operation-specific verification and preserve valid tests.');
    if(/(?:shall not|must not|not substitute|never).{0,110}(?:default|fallback|zero (?:steering|acceleration))/i.test(requirement)&&permittedDefault(test))add(row,'requirement_test_conflict','Verification','The requirement prohibits a default response while verification permits a safe default/fallback. Update the test to inject the fault and assert the required rejection/signaling and absence of the prohibited response.');
    const geometryFailure=/wrong (?:sign|quadrant|frame)|geometrically (?:wrong|incorrect)|rotation offset|quaternion.{0,30}(?:order|convention)|unit convention|(?:non-finite or biased|finite.{0,30}(?:wrong|incorrect))/i.test(scenario);
    const semanticProtection=/independent reference|reference (?:implementation|transform)|round.trip|orthogon|determinant|continuity|atan2.{0,100}(?:frame|radians)|(?:frame|unit|sign|quadrant|geometric|semantic).{0,40}(?:check|valid|consisten|invariant)|(?:check|valid).{0,40}(?:frame|unit convention|sign|quadrant|geometric)|known.{0,20}(?:transform|rotation)/i.test(requirement);
    if(geometryFailure&&/finite|shape|dtype|device/i.test(requirement)&&!semanticProtection)add(row,'mechanism_protection_gap','Software Safety Requirement','The scenario includes plausible finite but geometrically incorrect output. Shape/device/finiteness checks alone do not detect it. Reconcile the mechanism, interface-specific protection and proposed fault/reference test.');
    const conflictingPeers=relatedIds(externalBoundary(row)?directRows:directBoundary(row)?externalRows:[],row.id);
    if(conflictingPeers.length)add(row,'scope_boundary_conflict','Assumptions','Same-interface/context assessments claim incompatible control authority or handling ownership. Resolve from supplied context/evidence and update every dependent narrative, classification, requirement and test; external control alone does not eliminate contributory harm.',conflictingPeers);
    if(/\blogger\b|logging service|log handler/i.test(action)&&/truncated tensor|return (?:a |an )?(?:partial |malformed )?tensor/i.test(test))add(row,'return_type_fit','Verification','Check logger/service return type: the proposed tensor stimulus may belong to another interface.');
    if(/query|lookup|get_seq_length|retrieve.*dimension/i.test(action)&&/stopped too soon|applied too long/i.test(value(row,'Guide Phrase')))add(row,'duration_fit','Guide Phrase Applicability Rationale','Establish a duration-bearing control action; a discrete lookup or interrupted computation is not automatically a continuous control action.');
    if(/get_seq_length|query.*(?:length|dimension|count)|dimension.*lookup/i.test(action)&&/lock.{0,60}releas|releas.{0,60}lock|before output readout/i.test(scenario))add(row,'mechanism_fit','Causal Scenario','A metadata query is assigned a lock/readout mechanism. Establish the actual local failure and downstream propagation, not a shared-file mechanism.');
    if(/safe (?:default|fallback).{0,120}zero (?:steering|acceleration)|zero (?:steering|acceleration).{0,80}safe (?:default|fallback)/i.test(value(row,'Software Safety Requirement')))add(row,'default_response','Software Safety Requirement','Justify the default response for the operating envelope; zero steering/acceleration does not by itself establish a safe response.');
    const hazard=[value(row,'Hazard'),value(row,'Loss')].join(' ');
    const physicalHarm=/collision|injur|pedestrian strike|uncontrolled (?:vehicle )?motion/i.test(hazard)&&!/\bno\b.{0,30}(?:collision|injur|pedestrian strike|uncontrolled)/i.test(hazard);
    const boundaryDenial=/no safety.critical|does not create.{0,35}physical.harm|no.{0,25}physical.harm path/i.test([value(row,'Assumptions'),value(row,'Safety Significance Rationale')].join(' '));
    const operationalHarm=/vehicle|robot|mobile platform/i.test(hazard)&&/stale (?:perception|planning)|unsafe (?:motion|trajectory)|pedestrian.{0,30}(?:approach|maneuver)|(?:approach|maneuver).{0,30}pedestrian/i.test(hazard);
    if(value(row,'Safety Classification')==='Mission/Reliability'&&(physicalHarm||(boundaryDenial&&operationalHarm)))add(row,'classification_harm','Safety Classification','Reconcile the stated physical-harm/operating path with Mission/Reliability and assumptions denying a safety-critical dependency. Correct all dependent fields using one explicit boundary, not just the classification label.');
   }else{
    const rationale=value(row,'Guide Phrase Applicability Rationale');
    if(!applicableRows.length&&/this edge.s applicable|this interface.s applicable|(?:applicable|retained) sibling assessments/i.test(rationale))add(row,'exclusion_coverage','Guide Phrase Applicability Rationale','All assessments on this interface/context are excluded, but this rationale claims applicable sibling coverage. Name an actual retained case elsewhere or give a truthful scope-specific exclusion; do not invent applicability to clear this concern.',relatedIds(group.rows,row.id));
    if(/does not (?:directly )?(?:command|control)|not a commanded|no (?:direct )?actuator|not a control action.{0,80}direct|data (?:transformation|indexing|processing).{0,100}direct/i.test(rationale))add(row,'exclusion_scope','Guide Phrase Applicability Rationale','Data transformation/indexing and lack of direct actuation do not alone dispose of incorrect-information effects. Inspect and, if needed, correct the actual retained control/feedback scenario covering this mechanism; identify that real case or explain where the effect terminates. Do not merely exclude the row to clear a mechanism concern.');
    if(/wrong order|out of (?:sequence|order)/i.test(value(row,'Guide Phrase'))&&/single (?:setup )?step|ordering.{0,30}(?:not apply|does not apply)/i.test(rationale)&&ordering.length)add(row,'ordering_conflict','Guide Phrase Applicability Rationale','An ordering exclusion conflicts with a sibling before-use requirement. Reconcile initialization and other prerequisites.',ordering.map(other=>other.id));
   }
  }
 }
 const byEndpoints=new Map();
 for(const group of interfaces.values()){
  const row=group.rows[0],key=JSON.stringify(['Function (From)','Control Action','Function (To)'].map(name=>normalized(value(row,name))));
  if(!byEndpoints.has(key))byEndpoints.set(key,[]);byEndpoints.get(key).push(group.id);
 }
 const evidenceLinks=[];
 for(const [kind,records] of [['evidence',pkg.context?.sourceEvidence],['architecture',pkg.context?.functionalArchitecture]]){
  if(!Array.isArray(records))continue;
  for(const [ordinal,record] of records.entries()){
   if(!record||typeof record!=='object'||Array.isArray(record))continue;
   const pick=keys=>keys.map(key=>record[key]).find(item=>typeof item==='string'&&item.trim())||'';
   const names=[pick(['fromFunction','from_function','from','Function (From)']),pick(['controlAction','control_action','action','Control Action']),pick(['toFunction','to_function','to','Function (To)'])];
   if(names.some(name=>!name))continue;
   const key=JSON.stringify(names.map(normalized));for(const id of byEndpoints.get(key)||[])evidenceLinks.push({interfaceId:id,kind,ordinal});
  }
 }
 return {interfaces,rowInterfaces,findings,evidenceLinks,orderingDependencies};
}
module.exports={semanticIndex};
