import {expandSemantic} from './semanticStpa';
import {inspectCitations} from './scenarioStpaCitations';
import {contractPlan} from './scenarioStpaContract';
import {parseScenarioLines} from './scenarioStpaLines';
import {guidesFor} from './scenarioStpaGuides';

function check(condition, message) {
  if (!condition) throw new Error('Scenario-first STPA validation failed: ' + message);
}

function required(item, keys, where) {
  for (const key of keys.split(' ')) {
    check(typeof item?.[key] === 'string' && item[key].trim(), where + ' missing ' + key);
  }
}

function catalog(items, fields, prefix) {
  const index = new Map();
  check(Array.isArray(items) && items.length, 'Expected nonempty ' + prefix + ' catalog');
  for (const [i,item] of items.entries()) {
    required(item, fields, prefix);
    check(new RegExp('^' + prefix + '-[0-9]+$').test(item.id), 'Invalid '+prefix+' ID at entry '+(i+1));
    check(!index.has(item.id),'Duplicate '+item.id+' at entry '+(i+1));
    index.set(item.id, item);
  }
  return index;
}

function ids(value, index, where, numeric = false) {
  const entries = Array.isArray(value) ? value : String(value ?? '').trim().split(/[\s,;]+/);
  const values = [...new Set(entries.map(id => numeric && /^\d+$/.test(String(id)) ? Number(id) : id))];
  check(values.length && values.every(id => index.has(id)), where + ' contains an unknown or missing ID');
  return values;
}

// A redundant loss is safe to omit only when the declared hazards
// already imply that exact loss. Never infer a hazard from a loss.
function findingHazards(value, hazards, where, lineNumber) {
  const tokens = [...new Set(value.split(/[\s,;]+/))];
  const refs = tokens.filter(id => hazards.has(id));
  const linked = new Set(refs.flatMap(id => hazards.get(id).lossIds));
  const unresolved = tokens.find(id => !hazards.has(id) && !linked.has(id));
  if (!refs.length || unresolved !== undefined) {
    const detail = !refs.length ? 'needs a declared hazard ID'
      : /^L-\d+$/.test(unresolved) ? 'cites a loss not linked to its hazards'
      : 'contains an unknown hazard ID';
    const id = /^[HL]-\d+$/.test(unresolved) ? ' (' + unresolved + ')' : '';
    const location = lineNumber ? ' at line ' + lineNumber : '';
    const error = new Error('Scenario-first STPA validation failed: ' + where + location + ' ' + detail + id + '.');
    error.lineNumber = lineNumber;
    throw error;
  }
  return refs;
}

// Use opening delimiters to check closing characters. Never touch quoted
// strings or invent truncated content. The corrected
// text must still pass JSON.parse and the complete engineering contract.
function parseDraft(text,corrections,semantic) {
  try { return JSON.parse(text); }
  catch (error) {
    if (!corrections) throw error;
    const stack=[];
    let quoted=false;
    let start=0;
    let result='';
    for (let i=0;i<text.length;i++) {
      const c=text[i];
      if (quoted && c==='\\') { i++; continue; }
      if (c==='"') quoted=!quoted;
      if (quoted) continue;
      if (c==='{' || c==='[') stack.push(c==='{' ? '}' : ']');
      if (c==='}' || c===']') {
        // Semantic responses occasionally duplicate the action's closing
        // brace just before the next controller. Only accept a single such
        // repair at the top-level action array if the rest parses verbatim.
        if (semantic && c==='}' && stack.join('')==='}]' && text[i-1]==='}' &&
            /^\s*,\s*\{\s*"controller"\s*:/.test(text.slice(i+1)) && !corrections.length) {
          const parsed=JSON.parse(text.slice(0,i)+text.slice(i+1));
          corrections.push({offset:i,from:c,to:''});
          return parsed;
        }
        const expected=stack.pop();
        if (!expected) throw error;
        if (expected!==c) {
          corrections.push({offset:i,from:c,to:expected});
          result+=text.slice(start,i)+expected;
          start=i+1;
        }
      }
    }
    if (quoted || stack.length || !corrections.length) throw error;
    return JSON.parse(result+text.slice(start));
  }
}

// Keep engineering text as inert data. A finding can cite any indexed record,
// including mechanism-specific evidence outside its group's general anchors.
export function parseScenarioRecords(response, records, version = 6, governed = false, semantic = false) {
  const phrases = guidesFor(version);
  const text = response.trim().replace(/^```(?:json|text|plaintext)?\s*/i,'').replace(/\s*```$/,'');
  let plan,links;
  if (text.startsWith('{')) {
    const corrections = version===6 && governed ? [] : null;
    try { plan = parseDraft(text,corrections,semantic); }
    catch { throw Object.assign(new Error('Scenario-first STPA returned incomplete or malformed JSON. No draft saved.'),{malformedScenario:true}); }
    if (semantic) ({expanded:plan,links}=expandSemantic(plan));
    if (version === 6 || typeof plan.scenario === 'object' || 'controlActions' in plan || 'records' in plan) plan = contractPlan(plan,version,governed);
    else check(!('contract' in plan), 'Invalid legacy response');
    if (corrections?.length) plan.delimiterCorrections=corrections;
  } else {
    if (!text || text === '(empty)' || text === '(error)') throw new Error('No STPA output received. No draft saved.');
    check(version !== 6, 'Expected a JSON response with seven guide decisions per action');
    plan = parseScenarioLines(text);
  }
  required(plan, 'scenario scope structure', 'Scenario');
  if (plan.contract) check(!plan.linkIssues.length,plan.linkIssues.join('. '));
  const losses = catalog(plan.losses, 'id loss', 'L');
  const hazards = catalog(plan.hazards, 'id hazard constraint', 'H');
  for (const h of hazards.values()) h.lossIds = ids(h.lossIds, losses, h.id + ' losses');
  const fields = 'id controller target action level basis';
  const groups = catalog(plan.groups, version === 6 ? fields : fields+' applicability', 'CA');
  if (plan.contract) {
    const issues = inspectCitations(plan.contract,records);
    if (issues.length) {
      const rest = issues.length > 1 ? ' Plus '+(issues.length-1)+' more. See the recovery panel.' : '';
      const error = new Error('Scenario-first STPA validation failed: '+issues[0].message+'.'+rest);
      error.citationIssues = issues;
      throw error;
    }
  }
  for (const group of groups.values()) {
    check(['SD','UCA'].includes(group.level), group.id + ' needs level SD or UCA');
    if (version !== 6) check(typeof group.duration === 'boolean', group.id + ' needs a duration applicability decision');
    const anchors = group.anchors;
    group.refs = anchors == null || anchors === '-' || anchors === '' || (Array.isArray(anchors) && !anchors.length)
      ? [] : ids(anchors, records, group.id + ' anchors', true);
    group.findings = new Map(Object.keys(phrases).map(key => [key, []]));
  }
  const lines = typeof plan.raw === 'string' ? plan.raw.trim().split(/\r?\n/) : plan.raw;
  check(Array.isArray(lines) && (lines.length || plan.contract), 'Missing engineering records');
  const findings = [];
  const seen = new Set();
  const issues = new Map();
  let firstLine;
  function report(action, reason, i) {
    const location = plan.recordLines?.[i];
    const label = action.id + ' ' + reason;
    if (!issues.has(label)) issues.set(label,[]);
    issues.get(label).push(location || i+1);
    if (location && (!firstLine || location < firstLine)) firstLine = location;
  }
  for (const [i,line] of lines.entries()) {
    const where = 'Record ' + (i+1);
    const fields = plan.contract ? line : typeof line === 'string' ? line.split('|').map(s => s.trim()) : [];
    check(fields.length === 10 && fields.every(Boolean), where + ' needs ten nonempty pipe-delimited fields');
    const [ca,key,context,deviation,hz,cause,requirement,verification,specific,allocation] = fields;
    const action = groups.get(ca);
    check(action?.findings.has(key), where + ' has unknown action or guide phrase');
    const hazardIds = plan.contract ? ids(hz,hazards,where + ' hazards') : findingHazards(hz, hazards, where, plan.recordLines?.[i]);
    fields[4] = hazardIds.join(' ');
    const identity = JSON.stringify(plan.contract ? fields.slice(0,4) : fields);
    check(!seen.has(identity), where + ' duplicates another finding');
    seen.add(identity);
    // Never turn an assumed boundary interaction into a source claim.
    const refs = specific === '-' ? ((plan.contract ? action.allowAnchorFallback : action.level === 'SD') ? action.refs.slice(0,3) : [])
      : ids(specific, records, where + ' sources', true);
    if (!refs.length) {
      if (action.level === 'SD') report(action,'needs software evidence',i);
      else if (plan.contract && !(action.noEvidenceStatus.trim() && action.boundaryReviewNote)) {
        report(action,'needs a documented boundary assumption',i);
      }
    }
    if (version === 6 && !action.decisions[key].applicable) report(action,key+' has findings but is marked inapplicable',i);
    if (key === 'D' && !action.duration) report(action,'has a D finding but duration is marked no',i);
    const finding = {fallback:specific === '-' && refs.length > 0,context,deviation,hazardIds,cause,requirement,verification,refs,allocation};
    action.findings.get(key).push(finding);
    findings.push({action,key,finding});
  }
  const missing = [];
  let requiredCount = 0;
  for (const [index,action] of [...groups.values()].entries()) {
    for (const [key, rows] of action.findings) {
      const applicable = version === 6 ? action.decisions[key].applicable : key !== 'D' || action.duration;
      if (applicable) {
        requiredCount++;
        if (!rows.length) missing.push({
          actionId:action.id,guide:key,
          path:plan.nested ? 'controlActions['+index+'].'+key+(version === 6 ? '.findings' : '') : action.id+' '+key,
        });
      }
    }
  }
  const errors = [...issues].map(([label,positions]) =>
    label + (plan.recordLines ? ' at line' : ' at record') + (positions.length === 1 ? ' ' : 's ') + positions.join(', '));
  if (missing.length) errors.push('Missing ' + missing.length + ' of ' + requiredCount +
    ' required action/phrase combinations. ' + missing.slice(0,5).map(item=>item.actionId+' '+item.guide).join(', ') + (missing.length > 5 ? ' and more' : ''));
  if (errors.length) {
    const error = new Error('Scenario-first STPA validation failed: ' + errors.join('. ') + '. No draft saved.');
    if (missing.length) {
      error.coverage = {required:requiredCount,covered:requiredCount-missing.length,findings:findings.length,missing};
    }
    error.lineNumber = firstLine;
    throw error;
  }
  check(findings.length, 'No findings returned for this scenario');
  check(findings.some(({finding}) => finding.refs.length), 'Only assumed findings returned');
  return {plan, losses, hazards, groups, findings,...(semantic?{links}:{})};
}
