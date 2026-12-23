import {compactSchema} from './semanticStpa';
import {scenarioGenerationSchema} from './scenarioStpaWire';

// The provider enforces syntax and field membership. Keep the grammar
// independent of project evidence. The full local contract still checks
// exact citations, positive indices, link tuples and engineering content.
export function scenarioOutputSchema(governed) {
  const schema=compactSchema(scenarioGenerationSchema([],6,true,true,governed),true,false);
  const {controlActions,links,losses,hazards}=schema.properties;
  for (const rule of [controlActions,losses,hazards]) rule.minItems=1;
  const finding=schema.$defs.finding.properties;
  delete finding.s.items.enum;
  delete finding.h.items.minimum;
  delete hazards.items.properties.number.minimum;
  controlActions.items.properties.anchorRowIds=finding.s;
  // Claude does not support prefixItems or a fixed length of four.
  links.items={type:'array',items:{anyOf:[{type:'integer'},{type:'string'}]}};
  return schema;
}

const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const list=items=>({type:'array',items,minItems:1});
const text={type:'string',minLength:1};
const index={type:'integer'};

export function planningSchema(allowed) {
  return object({
    groups:list(object({controller:text,process:text,outcome:text,state:text,feedback:text,limitation:text,
      sampleIds:list({type:'integer',enum:[...allowed]})})),
    losses:list(object({description:text,hazards:list(object({state:text,constraint:text}))})),
    links:{type:'array',items:object({oneBasedSourceGroup:index,oneBasedDestinationGroup:index,
      type:{type:'string',enum:['input','decision','execution','feedback']},hypothesis:text})},
  });
}

// Convert only exact, named records. validatePlan still checks every reference
// against the current evidence and catalog before the plan can be saved.
export function planningTuples(data,schema) {
  const exact=(row,rule)=>{
    if (!row || typeof row!=='object' || Array.isArray(row) || Object.keys(row).length!==rule.required.length ||
        !rule.required.every(key=>Object.hasOwn(row,key))) throw Error('Invalid STPA planning fields');
    return rule.required.map(key=>row[key]);
  };
  exact(data,schema);
  const rows=key=>{
    if (!Array.isArray(data[key])) throw Error('Invalid STPA planning collection');
    return data[key].map(row=>exact(row,schema.properties[key].items));
  };
  // A nested hazard belongs to its parent loss by construction. Reference
  // numbers come from the actual order, never a guessed or clamped index.
  const losses=[],hazards=[];
  const rule=schema.properties.losses.items.properties.hazards.items;
  for (const [description,children] of rows('losses')) {
    const position=losses.push(description);
    if (!Array.isArray(children) || !children.length) throw Error('Missing STPA planning hazards');
    for (const child of children) {
      const [state,constraint]=exact(child,rule);
      hazards.push([state,position,constraint]);
    }
  }
  return {groups:rows('groups'),losses,hazards,links:rows('links')};
}
