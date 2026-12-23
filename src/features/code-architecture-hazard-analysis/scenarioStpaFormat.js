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
