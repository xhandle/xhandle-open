import {legacyGuides,scenarioGuides} from './scenarioStpaGuides';
const types = {
  SCENARIO: ['Scenario and operating conditions', 3],
  STRUCTURE: ['Control structure and feedback', 2],
  LOSS: ['Stakeholder losses', 3],
  HAZARD: ['System hazards and constraints', 5],
  GROUP: ['Control actions and source mapping', 10],
  FINDING: ['Unsafe actions, causes, requirements and verification', 10],
};

const countLabel = (count, noun, plural = noun + 's') => count + ' ' + (count === 1 ? noun : plural);

const isLocalFinding = tag => /^(NP|P|T|D)$/.test(tag);

function rowType(line) {
  const tag = line.split('|',1)[0].trim();
  return isLocalFinding(tag) || /^CA-\d+$/.test(tag) ? 'FINDING' : tag;
}

// Some responses combine context and deviation. Only accept that layout
// when the hazard IDs occupy the earlier slot and every other field exists.
function combinedFinding(fields) {
  return fields.length === 8 && isLocalFinding(fields[0]) &&
    /^H-\d+(?:[\s,;]+[HL]-\d+)*$/.test(fields[2]) && fields.every(Boolean);
}

const sections = {losses:'LOSS',hazards:'HAZARD',controlActions:'GROUP',controller:'GROUP',records:'FINDING',
  ...Object.fromEntries(Object.keys({...legacyGuides,...scenarioGuides}).map(key=>[key,'FINDING']))};
const sectionPattern = new RegExp('"('+Object.keys(sections).join('|')+')"\\s*:', 'g');

// Count only complete lines. Never expose the streamed engineering text in activity logs.
export function createScenarioMeter() {
  const counts = {LOSS:0, HAZARD:0, GROUP:0, FINDING:0};
  let buffer = '', json = false;
  let partial = '', label = 'Waiting for model output', size = 0;
  return {
    add(delta) {
      size += delta.length;
      buffer += delta;
      // Never flatten and rescan a growing JSON response per network delta.
      if (json || /^\s*(?:```json\s*)?\{/.test(buffer)) {
        json=true;
        return;
      }
      const lines = (partial + delta).split('\n');
      partial = lines.pop();
      if (label === 'Waiting for model output') label = 'Receiving model output';
      for (const line of lines) {
        const type = rowType(line);
        if (!Object.hasOwn(types,type)) continue;
        label = types[type][0];
        const fields = line.split('|').map(field => field.trim());
        const expected = isLocalFinding(fields[0].trim()) ? 9 : types[type][1];
        if (Object.hasOwn(counts,type) && (fields.length === expected || combinedFinding(fields))) counts[type]++;
      }
    },
    snapshot() {
      if (json) {
        const section = [...buffer.matchAll(sectionPattern)].pop();
        label = section ? types[sections[section[1]]][0] : types.SCENARIO[0];
        counts.LOSS = (buffer.match(/"id"\s*:\s*"L-\d+"|"code"\s*:\s*"[A-Z_]+"/g)||[]).length;
        counts.HAZARD = (buffer.match(/"systemConstraint"\s*:/g)||[]).length;
        counts.GROUP = (buffer.match(/"controller"\s*:/g)||[]).length;
        counts.FINDING = (buffer.match(/"(?:unsafeAction|u)"\s*:/g)||[]).length;
      }
      return {label, detail:size
        ? [countLabel(counts.LOSS,'loss','losses'),countLabel(counts.HAZARD,'hazard'),
          countLabel(counts.GROUP,'action'),countLabel(counts.FINDING,'finding')].join(' · ') + ' · ' + size.toLocaleString() + ' characters received'
        : 'Waiting for the first response text'};
    },
  };
}

const durationDecision = value => {
  const word = value?.trim().replace(/^(?:duration|D)\s*[:=]\s*/i,'');
  if (/^(?:yes|true|y|1|applicable)$/i.test(word)) return true;
  if (/^(?:no|false|n|0|n\/?a|not applicable)$/i.test(word)) return false;
  return undefined;
};

// Normalize placeholders only in legacy source slots. Prose and typed IDs stay intact.
const emptySource = value => /^(?:-|dash|—|none|n\/?a|\[\s*\])$/i.test(value);

function groupFrom(fields, number) {
  const fail = reason => {
    const error = new Error('STPA line ' + number + ' (GROUP) — ' + reason + '. No draft saved.');
    error.lineNumber = number;
    throw error;
  };
  const [,id,controller,target,action,level,...tail] = fields;
  if (fields.length < 8 || !/^(SD|UCA)$/i.test(level)) {
    fail('expected 10 fields with SD or UCA in field 6, received ' + fields.length + ' fields');
  }
  // Locate the decision from its typed neighbors. Never infer it from
  // whether the generator happened to emit a duration finding.
  const isAnchor = s => emptySource(s) || /^\[?\d+(?:[\s,;]+\d+)*\]?$/.test(s);
  let [basis,anchors,flag,...reason] = tail;
  if (tail.length === 3 && durationDecision(anchors) !== undefined && !isAnchor(anchors)) {
    // No separate source field. Software findings still require citations.
    reason = [flag];
    flag = anchors;
    anchors = '-';
  } else if (tail.length === 3 && isAnchor(anchors)) {
    const combined = flag.match(/^(yes|no|true|false|n\/?a)\s*[:;,—–-]\s*(.+)$/i);
    if (combined) { flag = combined[1]; reason = [combined[2]]; }
  }
  if (durationDecision(flag) === undefined && reason.length === 1 && durationDecision(reason[0]) !== undefined) {
    [flag,reason] = [reason[0],[flag]];
  }
  if (durationDecision(flag) === undefined || !isAnchor(anchors)) {
    const positions = tail.map((part,i) => i).filter(i => i >= 2 && i < tail.length-1 &&
      isAnchor(tail[i-1]) && durationDecision(tail[i]) !== undefined);
    if (positions.length !== 1) fail('expected source numbers or - followed by yes/no and a rationale, received ' + fields.length + ' fields');
    const pos = positions[0];
    basis = tail.slice(0,pos-1).join(' | ');
    anchors = tail[pos-1];
    flag = tail[pos];
    reason = tail.slice(pos+1);
  }
  if (!reason.join('').trim()) fail('missing guide phrase rationale');
  return {id,controller,target,action,level:level.toUpperCase(),basis,
    anchors:emptySource(anchors) ? '-' : anchors.replace(/^\[|\]$/g,''),
    duration:durationDecision(flag),applicability:reason.join(' | ')};
}

export function parseScenarioLines(text) {
  const plan = {losses:[], hazards:[], groups:[], raw:[], recordLines:[]};
  const lines = text.trim().split(/\r?\n/);
  if (lines.pop()?.trim() !== 'END') throw new Error('STPA stopped before the END marker. No draft saved. Check the model output limit or reduce the scope.');
  for (const [index,line] of lines.entries()) {
    if (!line.trim()) continue;
    const type = rowType(line);
    const fields = line.split('|').map(field => field.trim());
    if (type === 'GROUP') {
      plan.groups.push(groupFrom(fields, index+1));
      continue;
    }
    const invalid = () => Object.assign(new Error('Invalid STPA ' + (types[type]?.[0] || 'record') +
      ' at line ' + (index+1) + ' (' + fields.length + ' fields). No draft saved.'), {lineNumber:index+1});
    if (isLocalFinding(fields[0])) {
      if (combinedFinding(fields) && plan.scenario) {
        fields.splice(1,0,plan.scenario + ' [Shared scenario context.]');
      }
      if (!plan.groups.length || fields.length !== 9) throw invalid();
      fields.unshift(plan.groups[plan.groups.length-1].id);
    }
    if (!Object.hasOwn(types,type) || fields.length !== types[type][1]) throw invalid();
    const [,id,a,b,c] = fields;
    switch (type) {
      case 'SCENARIO':
        if (plan.scenario) throw invalid();
        plan.scenario = id;
        plan.scope = a;
        break;
      case 'STRUCTURE':
        if (plan.structure) throw invalid();
        plan.structure = id;
        break;
      case 'LOSS': plan.losses.push({id,loss:a}); break;
      case 'HAZARD': plan.hazards.push({id,hazard:a,lossIds:b,constraint:c}); break;
      case 'FINDING':
        if (emptySource(fields[8])) fields[8] = '-';
        plan.recordLines.push(index+1);
        plan.raw.push(fields.join('|'));
        break;
      default: throw invalid();
    }
  }
  return plan;
}
