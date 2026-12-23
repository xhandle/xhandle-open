import {compactFindingInstructions,compactSchema} from './semanticStpa';
import {hazardPromptBytes} from './fastHazardBudgets';
import {scenarioGuides} from './scenarioStpaGuides';
import {directory} from './scenarioStpaEvidence';
import {scenarioGenerationSchema} from './scenarioStpaWire';
import {UNSPECIFIED_HAZARD_CONTEXT_ID} from '../project-hazard-analysis/hazardOperationalContexts';

const bytes = value => hazardPromptBytes(JSON.stringify(value));
const format = '[repository,file,caller,[[relationshipId,action,destination,file,optional details,interface,lifecycle]]]';
const partInstruction = 'This is one part of a larger scenario. Use only this part’s evidence. Use sharedScenario as the operating scenario when supplied. Keep the same operating scenario across parts. Return complete local catalogs and all guide decisions for the actions in this part. Do not claim full scope coverage.';

// A request carries its own evidence and citation allow-list, but relationship
// numbers always refer to the original, complete saved source inventory.
export async function scenarioRequests({data,yieldTask,groups,records,selection,version,instructions,literalGuidance=instructions,budget,namedLosses,numberedHazards,governed,concise,semantic=false,compactDecisions=false,sharedText=false,rowLimit=Infinity}) {
  const selected = new Set(selection.ids);
  const callers = groups.map(group=>({...group,rows:group.rows.filter(id=>selected.has(id))})).filter(g=>g.rows.length);
  const checklist=governed || concise ? {
    ...(concise ? {
      responseStyle:'Return minified JSON only. Aim for 6000 visible tokens per response, less for a small part. Be concise in reasoning. Group calls by shared control responsibility. State each mechanism once. Use short technical clauses, typically 5–12 words per rationale and 10–20 per causal path or test. Never drop a distinct hazard, action, decision or citation to meet this soft target.',
      ...(governed ? {profileCheck:'Apply organizationContext throughout without quoting it. One shall verb and one testable obligation per derivedConstraint. Keep verification separate. No arbitrary numbers, even as examples. Identify unresolved limits and their impact. Preserve existing guards. Explain any mode-specific exception and cite evidence. Never recommend bypassing a guard just to meet a deadline. For disconnected replay distinguish evaluation loss from hypothetical live harm. State assumptions about authority separately from observed facts.'} : {}),
    } : {}),
    requiredDecisionKeysForEveryAction:Object.keys(scenarioGuides),
    finalCheck:'Complete each action before starting the next. Include every required decision key once, including ORDER between LATE and SHORT. Before closing each action, including the last, count seven boolean decisions. Give each a specific rationale, no placeholders. Provide findings for true and an empty array for false. Use only allowed source IDs. State assumptions explicitly.' +
      (governed ? ' Choose one significance with its basis and one verificationType from the listed options for every finding.' : ''),
  } : null;
  const proposed = data.context.id === UNSPECIFIED_HAZARD_CONTEXT_ID;
  // Keep planning and old checkpoint hashes on the original, larger layout.
  // Only rewrite static guidance, never the scenario or evidence payload.
  const render = (part,scenario,feedback,baseline,current=false) => {
    const literalText=semantic && (current || !!feedback);
    const schema=scenarioGenerationSchema(part.ids,version,namedLosses,numberedHazards,governed);
    // Retries have no baseline. Keep first-pass prompts stable for saved parts.
    if (feedback && semantic) {
      baseline=undefined;
      feedback+=' Never emit base. Provide u (unsafe action), d (constraint) and a (allocation) explicitly for every finding.';
    }
    const allowShared=sharedText && !feedback && !literalText;
    const referenceRules=allowShared ? 'Optionally put repeated literal text in a top-level shared array of [field key,text] pairs. Only finding c (context), a (allocation) and d (identical constraint) may use {"ref":1} for a matching one-based entry. Never combine distinct constraints. ' : '';
    const rules=compactDecisions ? `For each guide decision use a for applicable, r for rationale and f for findings. Group by controller responsibility and observable effect. Reuse exact ${literalText?'':'shared '}hazard wording and constraints only for equivalent states and losses. Trace feedback loss or stale state through the decision to its effect. Specify an observable pass condition for each test. Preserve distinct modes and mechanisms.\n` : '';
    const wire=semantic ? compactSchema(schema,compactDecisions,allowShared) : schema;
    if (baseline) {
      const finding=wire.$defs.finding;
      const literal=['u','d','a'];
      finding.properties.base={type:'integer',minimum:1,maximum:baseline.rows.length};
      finding.required=finding.required.filter(key=>!literal.includes(key));
      const reference={required:['base']};
      // The validator never accepts partial overrides of a baseline tuple.
      // Reproduce the older wire format only to compare saved prompt hashes.
      if (!baseline.legacySchema) reference.not={anyOf:literal.map(key=>({required:[key]}))};
      finding.oneOf=[{required:literal},reference];
    }
    let guidance=instructions, decisions=rules, checks=checklist;
    const strict=current==='strict' || current==='priorStrict';
    if (literalText) {
      guidance=literalGuidance;
      if ((current==='clarified' || strict) && compactDecisions && numberedHazards) {
        decisions+='Decision a is a boolean. In each finding a is allocation text, h lists local hazard numbers and s lists only supplied relationship IDs. Never duplicate JSON keys.\n';
      }

      if (strict) {
        wire.properties.links.items={type:'array',minItems:4,maxItems:4,prefixItems:[
          {type:'integer',minimum:1},{type:'integer',minimum:1},
          {enum:['input','decision','execution','feedback']},{type:'string',minLength:1},
        ]};
        for (const key of ['losses','hazards','controlActions']) wire.properties[key].minItems=1;
        if (current==='strict') decisions+='Use exactly three scenario fields, all nonempty strings: title, context, boundary. Put all other analysis outside scenario. Link distinct one-based positions in controlActions only. Do not use plan group numbers.\n';
        decisions+='Write exactly one object with scenario, losses, hazards, controlActions and links. Put boundary in scenario.boundary. Write object catalogs, never candidate-plan tuples. Each action needs nonempty evidenceStatus, a noEvidenceStatus string (empty when traced), and anchorRowIds as an array. allowAnchorFallback and boundaryReviewNote must be boolean. Use no trailing commas.\n';
      }
      if (checks) checks=Object.fromEntries(Object.entries(checks).map(([key,value])=>[key,typeof value==='string'?compactFindingInstructions(value):value]));
      decisions+=(sharedText && numberedHazards && !feedback?'In every finding h is a nonempty array of positive integers from this response’s hazards[].number. ':'')+
        (baseline?'Never mix base with u,d,a. Use all three literals if unsure. ':feedback?'':'Never emit base. ')+
        (sharedText || feedback ? 'Use literal strings for text. No shared table or ref objects.\n' : '\n');
    }
    const prefix = guidance + referenceRules + decisions + JSON.stringify(wire);
    const samples = part.details ? directory(part.groups,records,new Set(part.samples)) : part.samples;
    return prefix+'\n'+JSON.stringify({...data,selectionRationale:selection.rationale,
      ...(part.branch ? {subpart:part.branch} : {}),
      ...(part.parts>1 || part.branch ? {partition:partInstruction,part:part.part,parts:part.parts,sharedScenario:scenario} : {}),
      ...(part.details ? {samples} : {sampleRelationshipIds:samples}),format,
      evidence:directory(part.groups,records,new Set(part.ids),part.details),
      ...(checks || feedback ? {checklist:feedback ? {...checks,responseStyle:strict ? [checks?.responseStyle,feedback].filter(Boolean).join(' ') : feedback} : checks} : {})});
  };

  const makePart = (slice,details=false) => {
    const ids = slice.flatMap(group=>group.rows).sort((a,b)=>a-b);
    return {groups:slice,ids,samples:ids.slice(0,6),details,part:1,parts:1};
  };
  // Bound work for very large inventories. Even the shortest JSON tuple has
  // a byte cost, so avoid constructing a complete prompt that cannot fit.
  const whole = makePart(callers);
  const overhead = hazardPromptBytes(render(makePart([])));
  if (overhead>=budget) throw Error('Scenario-first STPA input budget exceeded by the shared context and instructions ('+overhead+' bytes for '+budget+' available). Shorten the project or scenario text. Splitting the architecture cannot reduce that text.');
  let compactBytes = 0;
  let detailsBytes = 0;
  const costs = new Map();
  const callerCosts = new Map();
  for (const group of callers) {
    const header = bytes([...group.caller,[]])+1;
    callerCosts.set(group.id,header);
    compactBytes+=header;
    for (const id of group.rows) {
      if (id%256===0) await yieldTask?.();
      const r = records.get(id);
      // Each ID is also in the two schema enums. Include commas at both
      // array boundaries, then check the exact serialized prompt below.
      const cost = bytes([id,r.controlAction,r.toFunction,r.toFile])+1+2*(String(id).length+1);
      costs.set(id,cost);
      compactBytes+=cost;
      if (detailsBytes<budget) detailsBytes+=bytes([r.controlDetails,r.interfaceType,r.lifecyclePhase]);
    }
  }
  let parts;
  if (selected.size<=rowLimit && overhead+compactBytes<=budget+callers.length+3) {
    if (overhead+compactBytes+detailsBytes<=budget+callers.length+3+selected.size) {
      const detailed = {...whole,details:true};
      if (hazardPromptBytes(render(detailed))<=budget) parts=[detailed];
    }
    if (!parts && hazardPromptBytes(render(whole))<=budget) parts=[whole];
  }
  if (!parts) {
    // Reserve the largest possible part number, sample IDs and, when needed,
    // a bounded description of the scenario proposed by the first response.
    const count=selection.ids.length;
    const empty={...makePart([]),part:count,parts:count,samples:Array(6).fill(records.size+1)};
    // Leave space for previously validated vocabulary on split runs. It
    // must never displace an otherwise indivisible relationship.
    const spare=budget-hazardPromptBytes(render(empty,proposed ? '' : undefined))-(proposed ? 2048 : 0);
    const largest=governed ? callers.reduce((max,group)=>Math.max(max,group.rows.reduce((n,id)=>Math.max(n,costs.get(id)),0)+callerCosts.get(group.id)),0) : 0;
    const reserve=(proposed ? 2048 : 0)+(governed ? Math.min(5000,Math.max(0,spare-largest)) : 0);
    const capacity=budget-hazardPromptBytes(render(empty,proposed ? '' : undefined))-reserve;
    parts=[];
    let slice=[], remaining=capacity, rows=0;
    const flush=()=>{
      if (slice.length) parts.push(makePart(slice));
      slice=[];
      remaining=capacity;
      rows=0;
    };
    for (const group of callers) {
      const header=callerCosts.get(group.id);
      const total=group.rows.reduce((n,id)=>n+costs.get(id),header);
      // Keep caller groups together unless one group alone exceeds capacity.
      if ((total>remaining && total<=capacity) || (rows+group.rows.length>rowLimit && group.rows.length<=rowLimit)) flush();
      for (const id of group.rows) {
        const cost=costs.get(id);
        if (header+cost>capacity) throw Error('Scenario-first STPA input budget cannot fit relationship '+id+' with the shared context. Check that record and the project or scenario text. No evidence was omitted.');
        if (rows===rowLimit || cost+(slice.at(-1)?.id===group.id ? 0 : header)>remaining) flush();
        if (slice.at(-1)?.id!==group.id) {
          slice.push({...group,rows:[]});
          remaining-=header;
        }
        slice.at(-1).rows.push(id);
        remaining-=cost;
        rows++;
      }
    }
    flush();
    parts.forEach((part,i)=>{part.part=i+1;part.parts=parts.length;});
  }
  // Verify the exact partition before the first billable request.
  const covered=new Set();
  for (const part of parts) {
    await yieldTask?.();
    for (const id of part.ids) {
      if (covered.has(id) || !selected.has(id)) throw Error('Invalid scenario evidence partition.');
      covered.add(id);
    }
    if (hazardPromptBytes(render(part))>budget) throw Error('Scenario request planning exceeded the input budget.');
  }
  if (covered.size!==selected.size) throw Error('Incomplete scenario evidence partition.');
  function job(part) {
    return {
      selection:{...selection,ids:part.ids,samples:part.samples,details:part.details,
        groupIds:part.groups.map(g=>g.id),part:part.part,parts:part.parts,
        ...(part.branch ? {subpart:part.branch} : {})},
      sectionSource:scenario=>({...data,sharedScenario:scenario,format,
        evidence:directory(part.groups,records,new Set(part.ids),true)}),
      prompt:(scenario,feedback,baseline,current)=>render(part,scenario,feedback,baseline,current),
      // Rebuild the directory, samples and both citation enums for each half.
      // Preserve the original part number so completed siblings remain reusable.
      bisect:()=>{
        if (part.ids.length<2) throw Error('Cannot subdivide a single STPA relationship.');
        const left=[],right=[];
        let remaining=Math.ceil(part.ids.length/2);
        for (const group of part.groups) {
          const cut=Math.min(remaining,group.rows.length);
          if (cut) left.push({...group,rows:group.rows.slice(0,cut)});
          if (cut<group.rows.length) right.push({...group,rows:group.rows.slice(cut)});
          remaining-=cut;
        }
        return [left,right].map((groups,i)=>job({...makePart(groups,part.details),
          part:part.part,parts:part.parts,branch:(part.branch || '')+(i?'B':'A')}));
      },
    };
  }
  return parts.map(job);
}
