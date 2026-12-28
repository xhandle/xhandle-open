// Shared by the generation prompt and the local validator.
import {significanceLabels,verificationTypes} from './scenarioStpaProfile';
import schema from './scenarioStpaSchema.json';
import {scenarioGuides} from './scenarioStpaGuides';
const base = schema.properties;
const object = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const without = (rule,keys) => Object.fromEntries(Object.entries(rule.properties).filter(([k])=>!keys.includes(k)));

export function scenarioGenerationSchema(allowed, version = 6, namedLosses = false, numberedHazards = false, governed = false) {
  const sources = {type:'array',items:allowed ? {type:'integer',enum:allowed} : {type:'integer'}};
  const number = {type:'integer',minimum:1};
  const finding = object({
    ...without(base.records.items,['controlActionId','guide','hazardIds']),sourceRowIds:sources,
    ...(governed ? {
      significance:{type:'string',enum:Object.keys(significanceLabels)},
      significanceBasis:{type:'string'},
      verificationType:{type:'string',enum:verificationTypes},
    } : {}),
    ...(numberedHazards ? {hazardNumbers:{type:'array',minItems:1,items:number}} :
    version === 6 && allowed ? {hazardIds:{
      type:'array',minItems:1,items:{type:'string',pattern:'^H-[0-9]+$'},
      description:'Copy IDs from hazards[].id only. Never put loss IDs here.',
    }} : {hazardIds:base.records.items.properties.hazardIds}),
  });
  if (version === 6) finding.properties.responsibleEndpoints = {type:'array',items:object({
    sourceRowId:number,side:{type:'string',enum:['from','to']},
  })};
  // Share the potentially long source enum across all guides in the prompt.
  const findings = {type:'array',items:allowed ? {$ref:'#/$defs/finding'} : finding};
  const requiredFindings = {...findings,minItems:1};
  const decision = object({applicable:{type:'boolean'},rationale:{type:'string'},findings});
  const guides = version === 6
    ? Object.fromEntries(Object.keys(scenarioGuides).map(key=>[key,allowed ? {$ref:'#/$defs/decision'} : decision]))
    : {guideApplicability:{type:'string'},NP:requiredFindings,P:requiredFindings,T:requiredFindings,D:findings};
  const action = object({
    ...without(base.controlActions.items,['id','durationApplicable','guideApplicability']),
    analysisLevel:{type:'string',enum:['Software interface refinement','Boundary control action']},
    anchorRowIds:sources,...guides,
  });
  const code = {type:'string',pattern:'^[A-Z][A-Z_]+$'};
  const losses = namedLosses ? {type:'array',items:object({code,description:{type:'string'}})} : base.losses;
  const hazards = namedLosses ? {type:'array',items:object({
    ...(numberedHazards ? {number} : {id:{type:'string'}}),
    ...without(base.hazards.items,['lossIds','id']),lossCodes:{type:'array',minItems:1,items:code},
  })} : base.hazards;
  return {
    ...object({scenario:object(without(base.scenario,['id'])),losses,hazards,
      controlActions:{type:'array',items:action}}),
    ...(allowed ? {$defs:version === 6 ? {finding,decision} : {finding}} : {}),
  };
}
