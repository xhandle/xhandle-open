import {guidesFor} from './scenarioStpaGuides';
import {scenarioGenerationSchema} from './scenarioStpaWire';
import schema from './scenarioStpaSchema.json';

// Paths come from the bundled contract and array indices, never provider keys.
function invalid(path,detail='') {
  const error=new Error('Scenario-first STPA validation failed: invalid '+path+detail);
  const finding=/\.findings(?:\[\d+\])?(?:\.(\w+))?(?=\[|\.|$)/.exec(path);
  if (finding) {
    error.invalidFinding=true;
    error.findingField=finding[1];
  }
  throw error;
}

// Only the keywords used by the bundled, static contract. Never compile provider input.
function validate(rule, value, path) {
  const fail = detail => invalid(path,detail);
  if ((path.endsWith('.rationale') || path.endsWith('.significanceBasis')) &&
    /^(?:tbd|tbc|unknown|pending|needs review|requires review|not assessed|undetermined|n\/a|[-—])\.?$/i.test(String(value).trim())) fail();
  if (rule.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(' (expected an object)');
    const keys=Object.keys(value);
    const extra=keys.findIndex(key=>!Object.hasOwn(rule.properties,key));
    if (extra>=0) {
      // Keep arbitrary provider text and values out of diagnostic reports.
      const key=keys[extra];
      const field=['base','ref','shared','hazardNumbers','hazardIds','sourceRowIds','guide','controlActionId'].includes(key) ? key : '#'+(extra+1);
      fail(' (unexpected field '+field+')');
    }
    for (const key of new Set([...rule.required,...keys])) validate(rule.properties[key],value[key],path+'.'+key);
  } else if (rule.type === 'array') {
    if (!Array.isArray(value)) fail(value===undefined ? ' (missing required array)' : ' (expected an array)');
    // Legacy guide arrays are checked together by the coverage reporter.
    if (path.endsWith('.hazardNumbers') && !value.length) fail(' (expected a nonempty array)');
    value.forEach((item,i) => validate(rule.items,item,path+'['+i+']'));
  } else if (rule.type === 'integer' ? !Number.isSafeInteger(value) || (rule.minimum!==undefined && value<rule.minimum) :
    typeof value !== rule.type || (rule.enum && !rule.enum.includes(value)) ||
    (rule.type === 'string' && !value.trim() && !path.endsWith('.noEvidenceStatus') && !path.endsWith('.evidenceStatus'))) fail();
}

const numbered = (prefix,n) => prefix+'-'+String(n).padStart(2,'0');

// Flatten in catalog order so citation corrections and report IDs are stable.
function flatten(data,version,governed) {
  if (version === 6 && Array.isArray(data.controlActions)) {
    const missing = data.controlActions.flatMap((action,i)=>Object.keys(guidesFor(version))
      .filter(key=>action?.[key]==null).map(key=>'controlActions['+i+'].'+key));
    if (missing.length) throw new Error('Scenario-first STPA validation failed: missing guide decisions at '+missing.join(', '));
  }
  const named = version===6 && Array.isArray(data.losses) && data.losses.some(loss=>loss?.code!==undefined);
  const numeric = named && Array.isArray(data.hazards) && data.hazards.some(h=>h?.number!==undefined);
  validate(scenarioGenerationSchema(undefined,version,named,numeric,governed),data,'analysis');
  const declaredNumbers=numeric ? new Set(data.hazards.map(h=>h.number)) : null;
  const hazardId = n => {
    if (!Number.isSafeInteger(n) || n<1) throw new Error('Scenario-first STPA validation failed: invalid hazard number');
    return numbered('H',n);
  };
  if (named) {
    // Assign stable report IDs only to declared codes. Never resolve hazard
    // references through this dictionary, even when a loss appears relevant.
    const labels = new Map();
    const losses = data.losses.map(({code,description},i)=>{
      if (!/^[A-Z][A-Z_]+$/.test(code) || labels.has(code)) {
        throw new Error('Scenario-first STPA validation failed: invalid or duplicate loss code at losses['+i+']');
      }
      const id=numbered('L',i+1);
      labels.set(code,id);
      return governed ? {id,description,code} : {id,description};
    });
    const hazards=data.hazards.map(({lossCodes,number,...hazard},i)=>({
      ...hazard,...(numeric ? {id:hazardId(number)} : {}),lossIds:lossCodes.map(code=>{
        if (!labels.has(code)) throw new Error('Scenario-first STPA validation failed: undeclared loss code at hazards['+i+']');
        return labels.get(code);
      }),
    }));
    data={...data,losses,hazards};
  }
  const records = [];
  const controlActions = data.controlActions.map((input,index) => {
    const id = numbered('CA',index+1);
    const action = {...input,id};
    // A fully untraced, explicitly disclaimed boundary is a hypothesis.
    // Preserve the model's original level and never infer a software citation.
    const untraced = version===6 && action.boundaryReviewNote && action.noEvidenceStatus.trim() &&
      !action.allowAnchorFallback && !action.anchorRowIds.length &&
      Object.keys(guidesFor(version)).every(key=>input[key].findings.every(f=>!f.sourceRowIds.length));
    if (governed && untraced && action.analysisLevel==='Software interface refinement' &&
        /\b(?:not (?:evidenced|supplied|shown|implemented|provided|present|available)|no (?:direct |source )?evidence|outside (?:the )?scope)\b/i.test(action.noEvidenceStatus)) {
      action.originalAnalysisLevel=action.analysisLevel;
      action.analysisLevel='Boundary control action';
    }
    if (!action.evidenceStatus.trim()) {
      if (!untraced || action.analysisLevel!=='Boundary control action') {
        throw new Error('Scenario-first STPA validation failed: invalid analysis.controlActions['+index+'].evidenceStatus');
      }
      action.evidenceStatus=action.noEvidenceStatus;
    }
    const decisions = {};
    for (const guide of Object.keys(guidesFor(version))) {
      const entry = input[guide];
      delete action[guide];
      if (version === 6) decisions[guide] = {applicable:entry.applicable,rationale:entry.rationale};
      const items=version === 6 ? entry.findings : entry;
      for (const [findingIndex,item] of items.entries()) {
        const {hazardNumbers,...finding}=item;
        if (numeric) finding.hazardIds=hazardNumbers.map((number,position)=>{
          if (!declaredNumbers.has(number)) {
            invalid(`analysis.controlActions[${index}].${guide}.findings[${findingIndex}].hazardNumbers[${position}]`,
              ' (undeclared H ID)');
          }
          return hazardId(number);
        });
        records.push({...finding,controlActionId:id,guide});
      }
    }
    if (version === 6) action.decisions = decisions;
    else action.durationApplicable = input.D.length>0;
    return action;
  });
  return {...data,scenario:{...data.scenario,id:'OS-01'},controlActions,records};
}

// Resolve references against the *original* labels. Never turn an undefined
// reference into a valid one by allocating the same number to a different ID.
// Only short, canonical IDs are suitable for diagnostics. Preserve other
// original labels in the local response, never in exception messages.
const diagnosticId=id=>/^(?:CA|L|H)-[0-9]{1,12}$/.test(id) ? id : '[redacted]';
function resolveCatalogs(input) {
  const issues = [];
  const idMappings = [];
  function catalog(name,prefix) {
    const labels = new Map();
    const canonical = new RegExp('^'+prefix+'-[0-9]+$');
    const alias = new RegExp('^'+prefix+'-[0-9]+(?:-[a-zA-Z0-9]+)+$');
    const ids = new Map();
    for (const [i,{id}] of input[name].entries()) {
      const path = name+'['+i+'].id';
      if (labels.has(id)) issues.push(path+' duplicates '+labels.get(id)+' ('+diagnosticId(id)+')');
      else if (canonical.test(id)) ids.set(id,id);
      else if (!alias.test(id)) issues.push(path+' invalid '+prefix+' ID '+diagnosticId(id));
      labels.set(id,path);
    }
    let next = 1;
    for (const from of labels.keys()) {
      if (!alias.test(from)) continue;
      while (ids.has(numbered(prefix,next))) next++;
      const to = numbered(prefix,next++);
      ids.set(from,to);
      idMappings.push({from,to});
    }
    return (id,path) => {
      if (!labels.has(id)) issues.push(path+' references undeclared '+prefix+' ID '+diagnosticId(id));
      return ids.get(id);
    };
  }
  const loss = catalog('losses','L');
  const hazard = catalog('hazards','H');
  const action = catalog('controlActions','CA');
  const link = (ids,lookup,path) => {
    if (!ids.length) issues.push(path+' needs at least one ID');
    return ids.map(id=>lookup(id,path));
  };
  const data = {...input,
    losses:input.losses.map(l=>({...l,id:loss(l.id)})),
    hazards:input.hazards.map((h,i)=>({...h,id:hazard(h.id),lossIds:link(h.lossIds,loss,'hazards['+i+'].lossIds')})),
    controlActions:input.controlActions.map(a=>({...a,id:action(a.id)})),
    records:input.records.map((r,i)=>({...r,controlActionId:action(r.controlActionId,'records['+i+'].controlActionId'),
      hazardIds:link(r.hazardIds,hazard,'records['+i+'].hazardIds')})),
  };
  return {data,idMappings,linkIssues:issues};
}

// A proposed safeguard that the response explicitly says is inferred from
// a constraint has no implementation basis. Preserve it separately for
// review after checking every link. Never discard a bad citation or treat
// a self-contradictory guide decision as valid.
function separateProposals(data) {
  const proposals=new Map();
  for (const action of data.controlActions) {
    if (action.analysisLevel!=='Software interface refinement' || action.anchorRowIds.length ||
      !/\b(?:inferred|assumed|proposed|hypothetical)\b/i.test(action.evidenceStatus) ||
      !/\b(?:no (?:direct |source |explicit )?evidence|not (?:evidenced|traced|supplied|provided|implemented))\b/i.test(action.evidenceStatus+' '+action.noEvidenceStatus) ||
      !action.noEvidenceStatus.trim()) continue;
    const records=data.records.filter(r=>r.controlActionId===action.id);
    if (!records.length || records.some(r=>r.sourceRowIds.length)) continue;
    if (Object.entries(action.decisions).some(([key,d])=>Boolean(d.applicable)!==records.some(r=>r.guide===key))) continue;
    proposals.set(action.id,records);
    for (const d of Object.values(action.decisions)) {
      if (!d.applicable) continue;
      // These proposals are outside the implemented software being assessed.
      // Preserve the proposed finding and its original rationale in the audit.
      d.applicable=false;
      d.rationale='Outside the analyzed implementation. This action is a proposed safeguard. '+action.noEvidenceStatus+' Original rationale — '+d.rationale;
    }
    action.allowAnchorFallback=false;
  }
  if (proposals.size) {
    data.unverifiedProposals=Array.from(proposals.values()).flat();
    data.records=data.records.filter(r=>!proposals.has(r.controlActionId));
  }
}

export function contractPlan(input,version = 6,governed = false) {
  const nested = !Object.hasOwn(input,'records');
  // v6 is always nested. Only older checkpoints accept the flat four-guide schema.
  const flat = nested || version === 6 ? flatten(input,version,governed) : input;
  if (version !== 6) validate(schema,flat,'analysis');
  const {data,idMappings,linkIssues} = resolveCatalogs(flat);
  if (governed && !linkIssues.length) separateProposals(data);
  const {scenario,losses,hazards,controlActions,records} = data;
  // Each response describes one scenario. The assembler assigns report IDs
  // by context order. Preserve the original model label in the audit.
  if (!new RegExp(schema.properties.scenario.properties.id.pattern).test(scenario.id)) {
    throw new Error('Scenario-first STPA validation failed: use OS-01 for scenario.id in this single-scenario response.');
  }
  return {
    contract:data, nested, idMappings, linkIssues, scenario:scenario.title, scope:scenario.context, structure:scenario.boundary,
    losses:losses.map(l => ({id:l.id,loss:l.description})),
    hazards:hazards.map(h => ({id:h.id,hazard:h.description,constraint:h.systemConstraint,lossIds:h.lossIds})),
    groups:controlActions.map(a => ({
      ...a, target:a.controlledProcess, basis:a.evidenceStatus, anchors:a.anchorRowIds,
      duration:a.durationApplicable, applicability:a.guideApplicability,
      level:/^Boundary\b/i.test(a.analysisLevel) ? 'UCA' :
        /^Software interface refinement\b/i.test(a.analysisLevel) ? 'SD' : a.analysisLevel,
    })),
    raw:records.map(r => [r.controlActionId,r.guide,r.context,r.unsafeAction,r.hazardIds,
      r.causalScenario,r.derivedConstraint,r.verification,r.sourceRowIds.length ? r.sourceRowIds : '-',r.allocation]),
  };
}

export {validate as validateScenarioFields};
