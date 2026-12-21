import {parseUniqueJson} from './scenarioStpaDraft';
import {hazardPromptBytes} from './fastHazardBudgets';

// Input metadata sometimes carries a legacy workflow label instead of a
// lifecycle or interface value. It supplies no engineering classification.
const metadata = value=>value==='Needs Review' ? 'Unknown' : value;

export function profileSources(input, records) {
  const groups = new Map();
  for (const [id,row] of records) {
    const key = JSON.stringify([row.repoId,row.fromFile,row.fromFunction]);
    if (!groups.has(key)) groups.set(key,{id:groups.size+1,caller:JSON.parse(key),rows:[]});
    groups.get(key).rows.push(id);
  }
  const count = rows => {
    const histogram = key => {
      const counts = new Map();
      for (const row of rows) {
        const name = metadata(row[key]) || 'Unknown';
        counts.set(name,(counts.get(name)||0)+1);
      }
      return Object.fromEntries(counts);
    };
    return {total:rows.length,lifecycle:histogram('lifecyclePhase'),interfaces:histogram('interfaceType')};
  };
  const eligible = [...records.values()];
  const profile = {
    eligibility:input.eligibilitySummary,
    full:count([...eligible,...input.excludedArchitectureRows,...input.needsReviewArchitectureRows]),
    eligible:count(eligible),
  };
  return {groups:[...groups.values()],profile};
}

export function directory(groups,records,visible,details=true) {
  return groups.flatMap(({caller,rows}) => {
    const entries = rows.filter(id => visible.has(id)).map(id => {
      const r = records.get(id);
      const base = [id,r.controlAction,r.toFunction,r.toFile];
      return details ? [...base,r.controlDetails,metadata(r.interfaceType),metadata(r.lifecyclePhase)] : base;
    });
    return entries.length ? [[...caller,entries]] : [];
  });
}

export function readJson(text) {
  return parseUniqueJson(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
}

// A caller/file match and a supplemental logical range are a union. Row 1
// is the header. Keep the six profile examples within the visible evidence.
export function inspectSources({groups},records,{callers=[],files=[],ranges=[]}={}) {
  const samples = [...records.keys()].slice(0,6);
  const ids = new Set(samples);
  const all = !callers.length && !files.length && !ranges.length;
  const groupIds = [];
  for (const {id,caller:[,file,name],rows} of groups) {
    if (all || callers.some(term=>name?.includes(term)) || files.some(term=>file?.includes(term))) {
      groupIds.push(id);
      for (const row of rows) ids.add(row);
    }
  }
  for (const [first,last] of ranges) {
    if (!records.has(first) || !records.has(last) || first>last) throw new Error('Invalid STPA inspection range.');
    for (let i=first;i<=last;i++) ids.add(i);
  }
  if (!groupIds.length && !ranges.length) throw new Error('No matching STPA callers or files.');
  return {ids:[...ids].sort((a,b)=>a-b),samples,groupIds,callers,files,ranges,
    rationale:all ? 'All eligible callers and relationships' : 'Selected callers, files and inclusive logical record ranges'};
}

export function auditSources(model) {
  return {
    mapping:model.findings.map(({finding:f},i)=>({
      finding:i+1, refs:f.refs, kind:f.fallback?'anchor':f.refs.length?'explicit':'assumption',
    })),
  };
}

// Prefer explicit gates over general checks. These are excerpts of the
// supplied relationship metadata, never proof that a control is sufficient.
export function safeguardDetails(visible,available) {
  const label='safeguardEvidenceByRelationshipId=';
  const entries=[], ids=[];
  let room=Math.min(available,8192)-hazardPromptBytes(label+'[]\n');
  const gates=/\b(?:gates?|gated|blocks?|inhibits?|interlocks?|prevents?|rejects?|requires?|only if|unless)\b/i;
  const checks=/\b(?:checks?|validates?|guards?|monitors?|timeouts?|thresholds?|bounds?)\b/i;
  for (const priority of [true,false]) {
    for (const [id,row] of visible) {
      if (room<6) break;
      const text=row.controlDetails;
      if (!text || gates.test(text)!==priority || (!priority && !checks.test(text))) continue;
      const entry=JSON.stringify([id,text]);
      const cost=hazardPromptBytes(entry)+(entries.length ? 1 : 0);
      if (cost>room) continue;
      entries.push(entry);
      ids.push(id);
      room-=cost;
    }
  }
  return {ids,prefix:entries.length ? label+'['+entries.join(',')+']\n' : ''};
}
