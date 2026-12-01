/* Shared browser/backend contract. No workspace data or credentials belong here. */
const VERSION = 'stpa-cli-review-v1';
const STPA_REVIEW_QUALITY_VERSION = 'interface-contract-review-v6';
// These are generated recovery narratives, not evidence of an action-specific analysis.
// Keep detection independent of classification so relabeling cannot satisfy review.
const GENERIC_FALLBACK_PATTERNS = {
 'Unsafe Control Action': /^When .+ requires the interaction in the stated operating context, [“"].+[”"] (?:is not provided when the receiver requires it|is provided before its input preconditions hold|is provided after the receiver needs its result|is provided out of sequence with its prerequisites|stops before its required result is complete|continues after its result should cease to be used|is provided with an incorrect or unusable result)\.?$/i,
 Loss:/^Loss of reliable completion of the operation supported by .+\.?$/i,
 Hazard:/operates without the usable interaction result required for its current operation/i,
 'Causal Scenario':/(?:can|may|could) receive an absent, obsolete or incorrect result and the dependent operation (?:can|may|could) fail or produce incorrect output/i,
 'Causal Factor':/^Incorrect provision or enforcement of input, sequence or completion conditions for /i,
 'Safety Constraint':/according to its operating preconditions and the receiving function['’]s result-validity contract/i,
 'Software Safety Requirement':/^The software shall provide a valid result for .+ before .+ accepts it for the dependent operation and shall prevent acceptance of an invalid or obsolete result\.?$/i,
 Verification:/^Stub or mutate .+ to exercise the selected deviation\./i,
 Assumptions:/The guide phrase concerns this interaction['’]s input, sequence, result validity or completion contract/i,
 'Guide Phrase Applicability Rationale':/^The modeled interaction supplies a result to .+; assess the selected deviation of that responsibility\.?$/i,
};
function genericStpaFallbacks(pkg){
 return pkg.rows.flatMap(row=>{
  const columns=Object.entries(GENERIC_FALLBACK_PATTERNS).filter(([column,pattern])=>
   (row.cells['Guide Phrase Applicable']!=='No'||column==='Guide Phrase Applicability Rationale')&&pattern.test(String(row.cells[column]||'').replace(/\s+/g,' ').trim())).map(([column])=>column);
  return columns.length?[{id:row.id,columns}]:[];
 });
}
const EDITABLE = new Set([
  'Guide Phrase Applicable','Guide Phrase Applicability Rationale','Unsafe Control Action','Loss','Hazard',
  'Causal Scenario','Causal Factor','Safety Constraint','Software Safety Requirement','Verification',
  'Safety Classification','Safety Significant','Safety Significance Rationale','Assumptions','Assessment Basis',
  'Causal Assessment Basis','Causal Evidence / Assumption','Causal Evidence Quote','Execution Dependency',
  'Execution Evidence Quote','Operator Dependency','Operator Context Quote','Assessed Control Action',
  'Loss ID','Hazard ID','UCA ID','Hazard → Loss ID','UCA → Hazard ID','Causal Scenario → UCA ID','Safety Constraint → UCA ID',
]);
const DEFINITIONS = {
 'Unsafe Control Action':'Context-specific unsafe provision, omission, timing, sequence or duration of the modeled control action.',
 Loss:'Unacceptable stakeholder loss; distinguish losses from hazardous system states.',
 Hazard:'System state or conditions that can lead to a loss in the operating context.',
 'Causal Scenario':'Mechanism connecting controller/process-model, feedback or execution deficiencies to the UCA and hazard.',
 'Safety Constraint':'System/controller shall constraint preventing the UCA.',
 'Software Safety Requirement':'Concrete software shall requirement implementing the constraint.',
 Verification:'Proposed test or inspection with a stimulus and observable expected result; never claim execution.',
 'Safety Classification':'Exactly Safety — Direct, Safety — Related, or Mission/Reliability. Use Mission/Reliability for non-safety operational effects.',
 Assumptions:'Explicit engineering premises; do not invent source observations or deployment authority.',
 'Raw Analysis Row ID':'Immutable assessment identifier used to apply corrections.',
};
const text = value => String(value ?? '').trim();
const caseKey = row => JSON.stringify(['Function (From)','Control Action','Function (To)','Operational Context ID','Operational Context','Guide Phrase','Architecture Row Ref','Control Edge ID'].map(k=>text(row.cells[k])));
function invalid(message){return Object.assign(new Error(message),{code:'CLAUDE_CODE_REVIEW_INVALID'});}
function assertPackage(pkg){
 if(pkg?.version!==VERSION || !Array.isArray(pkg.columns) || !pkg.columns.length || !Array.isArray(pkg.rows) || !pkg.rows.length)throw invalid('The review package must contain the complete STPA table.');
 const columns=pkg.columns.map(c=>c.name);
 if(columns.some(c=>typeof c!=='string'||!c) || new Set(columns).size!==columns.length)throw invalid('Review columns must be unique.');
 const ids=new Set();
 for(const row of pkg.rows){
  if(typeof row?.id!=='string'||!row.id||row.id.length>240||ids.has(row.id))throw invalid('Assessment IDs must be unique and stable.');
  ids.add(row.id);
  if(!row.cells || Object.keys(row.cells).length!==columns.length || columns.some(c=>typeof row.cells[c]!=='string'))throw invalid('Each assessment must contain every table column.');
  if(row.cells['Raw Analysis Row ID']!==row.id)throw invalid('Assessment identity changed.');
 }
 return pkg;
}
function assessmentIssues(pkg){
 const errors=[];
 for(const row of pkg.rows){
  const c=row.cells,prefix=row.id+': ';
  if(!['Yes','No'].includes(c['Guide Phrase Applicable'])){errors.push(prefix+'Conclude guide phrase applicability as Yes or No.');continue;}
  if(!text(c['Guide Phrase Applicability Rationale']))errors.push(prefix+'Provide an applicability rationale.');
  if(c['Guide Phrase Applicable']==='No'){
   if(!/^Not applicable(?:$|\s*[—-])/i.test(c['Safety Classification']||''))errors.push(prefix+'Excluded assessments require Not applicable classification.');
   if(c['Safety Significant']!==undefined && c['Safety Significant']!=='No')errors.push(prefix+'Excluded assessments require Safety Significant No.');
   continue;
  }
  for(const name of ['Unsafe Control Action','Loss','Hazard','Causal Scenario','Causal Factor','Safety Constraint','Software Safety Requirement','Verification','Safety Significance Rationale','Assumptions']){
   if(!text(c[name]) || /^(?:TBD|TODO|TBC|unknown|unresolved|pending|needs? review|n\/a)(?:$|\s*[:—-])/i.test(c[name]))errors.push(prefix+'Provide '+name+'.');
  }
  if(!['Safety — Direct','Safety — Related','Mission/Reliability'].includes(c['Safety Classification']))errors.push(prefix+'Safety Classification must be exactly Safety — Direct, Safety — Related, or Mission/Reliability. Non-safety operational effects use Mission/Reliability.');
  for(const name of ['Safety Constraint','Software Safety Requirement'])if(!/\bshall\b/i.test(c[name]))errors.push(prefix+name+' must contain a shall requirement.');
  const expected=c['Safety Classification']==='Mission/Reliability'?'No':'Yes';
  if(c['Safety Significant']!==undefined && c['Safety Significant']!==expected)errors.push(prefix+'Safety Significant conflicts with the classification.');
  if(c['Assessed Control Action']!==undefined && c['Assessed Control Action']!==c['Control Action'])errors.push(prefix+'Assessed Control Action must match the modeled action.');
 }
 for(const [ref,entity] of [['Hazard → Loss ID','Loss ID'],['UCA → Hazard ID','Hazard ID'],['Causal Scenario → UCA ID','UCA ID'],['Safety Constraint → UCA ID','UCA ID']]){
  if(!pkg.columns.some(c=>c.name===ref))continue;
  const ids=new Set(pkg.rows.filter(r=>r.cells['Guide Phrase Applicable']==='Yes').flatMap(r=>text(r.cells[entity]).split(/[;,\n]+/).map(text).filter(Boolean)));
  for(const row of pkg.rows.filter(r=>r.cells['Guide Phrase Applicable']==='Yes')){
   const references=text(row.cells[ref]).split(/[;,\n]+/).map(text).filter(Boolean);
   if(!references.length || references.some(id=>!ids.has(id)))errors.push(row.id+': Broken '+ref+' reference.');
  }
 }
 return errors;
}
function applyCorrections(pkg,targets,result){
 assertPackage(pkg);
 if(!result || !['reviewedIds','updates','additions','deletions'].every(k=>Array.isArray(result[k])))throw invalid('Return the required correction object.');
 if(Object.keys(result).some(k=>!['reviewedIds','updates','additions','deletions'].includes(k)))throw invalid('Unexpected correction fields.');
 if(new Set(result.reviewedIds).size!==targets.length || result.reviewedIds.length!==targets.length || targets.some(id=>!result.reviewedIds.includes(id)))throw invalid('Review coverage does not match the assigned assessment IDs.');
 const selected=new Set(targets),byId=new Map(pkg.rows.map(r=>[r.id,{...r,cells:{...r.cells}}])),original=new Map(pkg.rows.map(r=>[r.id,r]));
 const cases=new Set(pkg.rows.map(caseKey)),touched=new Set();let changed=false;
 const setValues=(row,values)=>{
  if(!Array.isArray(values))throw invalid('Corrections must specify column/value pairs.');
  const seen=new Set();
  for(const field of values){
   if(!field || Object.keys(field).some(k=>!['column','value'].includes(k)) || !EDITABLE.has(field.column) || !Object.prototype.hasOwnProperty.call(row.cells,field.column) || typeof field.value!=='string' || field.value.length>32000 || seen.has(field.column))throw invalid('A correction changes a protected/unknown column or has an invalid value.');
   seen.add(field.column);if(row.cells[field.column]!==field.value)changed=true;row.cells[field.column]=field.value;
  }
 };
 for(const patch of result.updates){
  if(!byId.has(patch?.id)||touched.has(patch.id)||Object.keys(patch).some(k=>!['id','values'].includes(k)))throw invalid('Update references an unknown or duplicate ID.');
  touched.add(patch.id);setValues(byId.get(patch.id),patch.values);
 }
 for(const addition of result.additions){
  if(!selected.has(addition?.sourceRowId)||typeof addition.id!=='string'||!/^cli:[A-Za-z0-9_.:-]{1,200}$/.test(addition.id)||byId.has(addition.id)||Object.keys(addition).some(k=>!['id','sourceRowId','values'].includes(k)))throw invalid('Addition requires a new cli: ID and an assigned source row.');
  const row={id:addition.id,cells:{...original.get(addition.sourceRowId).cells,'Raw Analysis Row ID':addition.id}};setValues(row,addition.values);byId.set(row.id,row);changed=true;
 }
 for(const deletion of result.deletions){
  const row=byId.get(deletion?.id),duplicate=byId.get(deletion?.duplicateOf);
  if(!selected.has(deletion?.id)||touched.has(deletion.id)||!row||!duplicate||row.id===duplicate.id||caseKey(row)!==caseKey(duplicate)||Object.keys(deletion).some(k=>!['id','duplicateOf'].includes(k)))throw invalid('Only a duplicate of the same modeled case can be removed.');
  touched.add(deletion.id);byId.delete(deletion.id);changed=true;
 }
 const next={...pkg,rows:[...byId.values()]};assertPackage(next);
 const nextCases=new Set(next.rows.map(caseKey));if([...cases].some(key=>!nextCases.has(key)))throw invalid('Corrections removed modeled assessment coverage.');
 return {package:next,changed,issues:assessmentIssues(next)};
}
const pair={type:'object',additionalProperties:false,properties:{column:{type:'string',enum:[...EDITABLE]},value:{type:'string'}},required:['column','value']};
const object=properties=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)});
const array=items=>({type:'array',items});
const RESULT_SCHEMA=object({reviewedIds:array({type:'string'}),updates:array(object({id:{type:'string'},values:array(pair)})),additions:array(object({id:{type:'string'},sourceRowId:{type:'string'},values:array(pair)})),deletions:array(object({id:{type:'string'},duplicateOf:{type:'string'}}))});
function applyReviewCorrections(pkg,targets,result,phase){
 if(phase!=='global')return applyCorrections(pkg,targets,result);
 if(targets.length||!Array.isArray(result?.reviewedIds)||result.reviewedIds.length)throw invalid('Global consistency tasks require empty reviewedIds.');
 const all=pkg.rows.map(r=>r.id);
 return applyCorrections(pkg,all,{...result,reviewedIds:all});
}
function validateWholeReview(original,rows){
 const next=assertPackage({...original,rows}),old=new Map(original.rows.map(row=>[row.id,row]));
 const originalFallbacks=new Set(genericStpaFallbacks(original).map(row=>row.id));
 const originalCases=new Set(original.rows.map(caseKey)),finalCases=new Set(rows.map(caseKey));
 for(const key of originalCases)if(!finalCases.has(key))throw invalid('The review removed modeled assessment coverage.');
 for(const row of rows){const source=old.get(row.id);
  if(source){for(const {name} of original.columns)if(!EDITABLE.has(name)&&source.cells[name]!==row.cells[name])throw invalid('The review changed protected modeled input.');
   if(originalFallbacks.has(row.id)&&source.cells['Guide Phrase Applicable']==='Yes'&&row.cells['Guide Phrase Applicable']==='No'&&source.cells['Guide Phrase Applicability Rationale']===row.cells['Guide Phrase Applicability Rationale'])throw invalid('Excluding a fallback assessment requires a new case-specific applicability rationale.');
  }
  else if(!/^cli:[A-Za-z0-9_.:-]{1,200}$/.test(row.id)||!original.rows.some(candidate=>caseKey(candidate)===caseKey(row)&&original.columns.every(({name})=>name==='Raw Analysis Row ID'||EDITABLE.has(name)||candidate.cells[name]===row.cells[name])))throw invalid('New scenarios require a modeled source case and cli: identity.');
 }
 const issues=assessmentIssues(next);if(issues.length)throw invalid('The reviewed dataset still has assessment validation issues.');
 return next;
}
export {VERSION,STPA_REVIEW_QUALITY_VERSION,EDITABLE,DEFINITIONS,RESULT_SCHEMA,assertPackage,assessmentIssues,applyCorrections,applyReviewCorrections,caseKey,validateWholeReview,genericStpaFallbacks};
