// Deterministic transport fixture; no provider credentials or paid calls.
function inputsFromPrompt(prompt) {
  const end=prompt.lastIndexOf(']')+1;
  for(let start=prompt.lastIndexOf('[',end-1);start>=0;start=prompt.lastIndexOf('[',start-1)){
    try{const rows=JSON.parse(prompt.slice(start,end));if(Array.isArray(rows)&&rows.every(row=>row&&typeof row==='object'&&!Array.isArray(row)))return rows;}catch{}
  }
  throw Error('Stress provider did not recognize the requested row contract.');
}
function assessment(input,action='Brake command') {
 const row=input.row||input.source||input;
 const id=input.id||row.id;
 if(!id)throw Error('Stress provider requires an exact source ID.');
 return {id,assessedAction:action,applicable:'Yes',applicabilityRationale:'The brake actuator depends on the brake command to stop the vehicle.',
  guidePhraseApplicable:'Yes',applicabilityDecision:'Yes',guidePhraseApplicabilityRationale:'The brake actuator depends on the brake command to stop the vehicle.',
  semanticMeaningful:'Yes',receiverCanBeAffected:'Yes',contextSupportsMechanism:'Yes',adverseStateSupported:'Yes',
  applicabilityEvidenceField:'Control Action',applicabilityEvidenceQuote:action,applicabilityMechanism:'An omitted brake command prevents stopping before an occupied crossing.',
  unsafeControlActions:'The vehicle controller omits the brake command at an occupied pedestrian crossing.',uca:'The vehicle controller omits the brake command at an occupied pedestrian crossing.',
  losses:'Pedestrians are injured or killed in a collision.',loss:'Pedestrians are injured or killed in a collision.',
  hazards:'The vehicle enters an occupied crossing without stopping.',hazard:'The vehicle enters an occupied crossing without stopping.',
  rawLossCandidate:'Fatal pedestrian injury',rawHazardCandidate:'Vehicle enters an occupied crossing without stopping',
  causalScenario:'An omitted brake command prevents the brake actuator from stopping the vehicle at an occupied crossing.',
  causalFactors:'Hypothesis: a transmission fault prevents the brake actuator from receiving the brake command.',causalFactor:'Hypothesis: a transmission fault prevents the brake actuator from receiving the brake command.',causalFactorCategory:'Communication / interface',
  mitigationStrategy:'Detect brake command loss and invoke independent braking.',safetyRequirementsConstraints:'The vehicle shall stop before an occupied crossing.',safetyConstraint:'The vehicle shall stop before an occupied crossing.',
  systemRequirement:'The vehicle controller shall command braking before entering an occupied crossing.',softwareRequirement:'The software shall reject a brake command whose validity interval has expired.',
  verificationMethod:'Inject loss of the brake command before an occupied crossing.',verification:'Inject loss of the brake command before an occupied crossing.',acceptanceCriteria:'The vehicle stops before the crossing.',
  safetyClassification:'Safety — Direct',classification:'Safety — Direct',safetyClassificationRule:'D1',causalPathType:'Direct',protectionStatus:'Absent',
  causalEffect:'The brake actuator does not apply braking.',resultingSystemState:'The vehicle fails to stop at the occupied crossing.',classificationEvidence:'Braking directly controls vehicle motion.',classificationConfidence:'High',
  classificationRationale:'The omitted brake command directly causes loss of stopping and a pedestrian collision.',safetySignificant:'Yes',safetySignificanceRationale:'The omitted brake command directly causes loss of stopping and a pedestrian collision.',
  proposedSafetyAssessment:'Safety',proposedSafetyAssessmentRationale:'The omitted brake command directly causes loss of stopping and a pedestrian collision.',
  safetyExposureCategory:'People',safetyExposurePath:'Failure to stop exposes pedestrians at the occupied crossing.',safetyEvidenceField:'Control Action',safetyEvidenceQuote:action,safetyContributionType:'Direct',causalNecessitySupported:'Yes',additionalFailureRequired:'No',safeguardPrecludesPath:'No',
  canonicalLossIds:['L1'],canonicalHazardId:'H1',itemFunction:'Vehicle braking',malfunction:'Loss of commanded braking',
  hazardousEvent:'The vehicle fails to stop at an occupied pedestrian crossing during automated urban driving.',potentialHarm:'Fatal pedestrian injury.',personsAtRisk:'Pedestrians',
  severity:'S3',severityRationale:'A vehicle impact can fatally injure a pedestrian.',exposure:'E4',exposureRationale:'The supplied operating-domain record identifies occupied crossings as frequent.',
  controllability:'C3',controllabilityRationale:'No human driver is present and the exposed pedestrian cannot avoid the impact.',ratingRationale:'Fatal harm is possible at frequent crossings without a driver or pedestrian recovery opportunity.',
  safetyGoal:'The vehicle shall prevent loss of braking at occupied crossings.',safeState:'Controlled standstill with propulsion inhibited.',ftti:'100 ms',fttiRationale:'Allow 100 ms from brake command loss to crossing entry; this allocation assumes a stopping margin compatible with the stated approach speed.',
  itemDefinition:'Automated braking item: vehicle controller and brake actuator; no human driver.',assumptions:'The stopping response is a required measure; implementation is not established by this synthetic source.',gaps:'',
  vehicleHazard:'The vehicle enters an occupied crossing without stopping.',operationalSituation:'Automated urban driving at occupied crossings.',
  hazardOutcome:'Fatal pedestrian impact at an occupied crossing',harmChain:'An omitted brake command prevents stopping at an occupied crossing and the moving vehicle can fatally injure pedestrians.',evidenceBasis:'E/E malfunction',
  exposureEvidence:'Frequent occupied crossings in the intended operating situation.',independentMeasures:'No independent external avoidance is established by the source.',
  safeStateJustification:'Holding the vehicle at standstill before the crossing prevents impact with exposed pedestrians.',safeStateEvidence:'',
  fttiEvidence:'',candidateRequirements:'The vehicle controller shall command braking before entering an occupied crossing.',candidateTiming:'',proposedMitigations:'Independent braking must hold standstill before crossing entry.',
  safetyGoalRationale:'All linked events concern loss of stopping at an occupied crossing.',hazardMappingReview:'Supported: the canonical hazard and event both describe failure to stop at an occupied crossing.',decisionBasis:'Engineering judgment',
  causalBasis:'Hypothesis',causalEvidence:'Assumed brake command transmission fault; inject command loss to verify.',executionDependency:'None',operatorDependency:'None',executionEvidenceQuote:'',operatorContextQuote:'',
 };
}
function respond(prompt,{applicability='all'}={}) {
 if(prompt.startsWith('You are generating human-review-required Safety Findings')){
  const ref=/"hazardRowRef":\s*"(hazard-row-\d+)"/.exec(prompt)?.[1];
  if(!ref)throw Error('Synthetic remediation request has no saved hazard reference.');
  return [{title:'Reject expired braking commands',hazard:'The vehicle enters an occupied crossing without commanded braking.',causalFactor:'A command validity deadline is not enforced.',proposedMitigation:'Reject expired braking commands and verify the allocated stopping interval.',hazardRowRef:ref,coveredHazardRowRefs:[ref],coverageRationale:'The supplied saved assessment identifies the braking-command validity obligation.'}];
 }

 if(prompt.includes('derive_software_requirements_from_functional_decomposition_batch')){
  const payload=JSON.parse(prompt.slice(prompt.indexOf('{'),prompt.lastIndexOf('}')+1));
  return {requirements:payload.functionalDecomposition.map((row,index)=>({id:'SWR-'+String(payload.rowStart+index).padStart(3,'0'),sourceTraceId:row.traceId,requirementText:'The software shall reject a braking command received after its validity deadline.',requirementType:'Functional',derivedFromFunction:row.fromFunction,derivedFromInterface:row.controlAction,linkedSourceCode:row.sourceFiles,rationale:'The complete synthetic function checks the supplied validity deadline.'}))};
 }

 if(prompt.includes('derive_evidence_obligations_v1')){
  const payload=JSON.parse(prompt.slice(prompt.indexOf('{'),prompt.lastIndexOf('}')+1));
  return {obligations:payload.sources.map(source=>({
   actor:'The software',text:'The software shall reject an expired command for '+source.sourceId+'.',
   trigger:'',applicability:'',verificationObjectives:['Submit a command after its validity deadline.'],sourceIds:[source.id],
   contextualArchitectureIds:[],rationale:'The synthetic interface checks command validity.',reviewIssues:[],
  }))};
 }

 if(prompt.startsWith('Identify the HARA Item represented by the FULL functional decomposition below.'))return {
  name:'Automated braking item',
  definition:'The vehicle controller and brake actuator together provide commanded stopping before occupied crossings. The item includes brake-command generation and execution; pedestrians and the crossing environment are external.',
  rationale:'The supplied synthetic decomposition links the vehicle controller brake command to the actuator stopping behavior.',
 };
 if(prompt.includes('Return ONLY one JSON object with arrays losses and hazards'))return {losses:[{id:'L1',statement:'Fatal injury to pedestrians.'}],hazards:[{id:'H1',statement:'The vehicle enters an occupied crossing without stopping.'}]};
 const inputs=inputsFromPrompt(prompt);
 if(prompt.includes('Extract hazard-analysis evidence, not hazard decisions.')){
  // Preserve every reference and executable line. Synthetic comment padding
  // carries no behavior; summarizing it exercises the real evidence chunker.
  const compact=value=>{
   if(typeof value==='string'){const lines=value.split('\n'),kept=lines.filter(line=>!/^\s*\/\/ Complete (?:extended )?synthetic evidence \d+:\d+\s*$/.test(line));return kept.length===lines.length?value:kept.join('\n')+`\n[${lines.length-kept.length} non-executable synthetic comment lines]`;}
   if(Array.isArray(value))return value.map(compact);
   if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,compact(item)]));
   return value;
  };
  return {coveredRefs:inputs.map(item=>item.ref),facts:inputs.map(item=>({text:JSON.stringify(compact(item.value)),refs:[item.ref]})),constraints:[],safeguards:[],conflicts:[],unknowns:[]};
 }
 if(prompt.startsWith('Review the semantic consistency'))return inputs.map(input=>({id:input.source.id,issues:[]}));
 const results=inputs.map(input=>assessment(input));
 if(prompt.startsWith('First-pass '))return results.map(row=>({id:row.id,applicable:applicability==='mixed'&&Number(row.id.slice(3))%3===0?'No':'Yes',rationale:applicability==='mixed'&&Number(row.id.slice(3))%3===0?'This synthetic scenario excludes the selected timing deviation under its stated preconditions.':row.applicabilityRationale}));
 if(prompt.includes('Perform the ISO 26262-3 HARA'))return {assessments:results};
 return results;
}
module.exports={inputsFromPrompt,assessment,respond};
