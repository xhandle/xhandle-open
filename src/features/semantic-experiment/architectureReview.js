import { label } from './catalogFirst';

const check = (ok, message) => { if (!ok) throw Error(message); };
const globalTask = 'Independently review this proposed architecture as a systems engineer. Roles are [key,name,CSCI,CSC]. Evidence is [ref,source,expression,disposition,target or null,action or null]. ' +
  'Audit entry-to-output paths, callback wiring, incorrect boundaries, excessive detail, orphan roles and ambiguity. Report specific findings with supporting refs. ' +
  'Return {"findings":[{"refs":[1],"issue":"specific weakness","recommendation":"specific check"}],"proposals":[[ref,"targetKey","action","evidence explanation"]]}. ' +
  'Only propose missing interactions from non-architectural, non-duplicate evidence. Never add connections to meet counts. No inferred runtime certainty. Empty arrays allowed. Limit to 5 highest priority findings and 5 proposals. Cite at most 3 refs per finding. Keep each text field under 160 characters. Do not repeat the input.';
const assessmentTask = 'Assess EACH interaction for preliminary hazard analysis. Return {"assessments":[[ref,"data","Include","specific reason with potential effect"]]}. ' +
  'Use the first ref for each row. Types: data (value transfer), service (request computation), control (command), feedback (returned state informing control), unknown. ' +
  'Classify exchange semantics separately from binding certainty. Preserve uncertainty about runtime receivers. Include if failure, timing, omission or wrong data could affect system behavior. ' +
  'Exclude only for demonstrably non-operational effects, explaining why. Use Needs Review when insufficient evidence. Never claim safety. One short concrete rationale per exchange.';

export function validateAssessments(result, group) {
  const left = new Set(group.map(g => g.ref));
  check(Array.isArray(result.assessments), 'Missing assessments');
  for (const [ref,type,status,reason] of result.assessments) {
    check(left.delete(ref) && ['data','service','feedback','control','unknown'].includes(type) &&
      ['Include','Exclude','Needs Review'].includes(status) && label(reason), 'Invalid assessment '+ref);
  }
  check(!left.size, 'Missing refs '+[...left].join(','));
  return result.assessments;
}

export async function reviewGraph({ inputs, decisions, roles, findings, ask, run, context, changes }) {
  const keys = new Set(roles.map(r => r.key));
  const byRef = new Map(inputs.map(s => [s[0],s]));
  const data = { roles:roles.map(r => [r.key,r.name,...r.path.slice(1)]), findings,
    evidence:inputs.map(([ref,from,,expr]) => {
      const [,code,to,,action] = decisions.get(ref);
      return [ref,from,expr.slice(0,70),code,code === 'A' ? to : null,action || null];
    }) };
  const [review] = await run('Global review',[data],item => ask(globalTask,item,result => {
    check(Array.isArray(result.findings) && Array.isArray(result.proposals),'Invalid review');
    for (const f of result.findings) check(Array.isArray(f.refs) && f.refs.length && f.refs.every(id => byRef.has(id)) &&
      label(f.issue) && label(f.recommendation),'Invalid finding');
    return result;
  },'global-review'));
  const rejected = [], proposed = new Map();
  for (const tuple of review.proposals) {
    if (!Array.isArray(tuple)) { rejected.push(tuple); continue; }
    const [ref,to,action,details] = tuple;
    const site = byRef.get(ref);
    if (!site || proposed.has(ref) || ['A','D'].includes(decisions.get(ref)[1]) || !keys.has(to) ||
        site[1] === to || (site[6] && site[6] !== to) || !label(action) || !label(details)) rejected.push(tuple);
    else proposed.set(ref,tuple);
  }
  const accepted = [];
  if (proposed.size) {
    const candidates = [...proposed.values()].map(([ref,to,action,details]) =>
      ({ ref,to,action,details,site:byRef.get(ref),context:context.get(ref),target:roles.find(r => r.key === to) }));
    const vetted = await ask('Check each proposed exchange against the source excerpt. Accept only if the stated direction and target role are supported. Reject speculative receiver or callback identity. Return {"accepted":[1]} listing accepted reference numbers only. Empty allowed.',
      candidates, result => {
        check(Array.isArray(result.accepted) && new Set(result.accepted).size === result.accepted.length &&
          result.accepted.every(ref => proposed.has(ref)), 'Unknown proposed reference');
        return result.accepted;
      },'responsibilities');
    for (const ref of vetted) {
      const [,to,action,details] = proposed.get(ref);
      changes.push({ref,previous:decisions.get(ref),stage:'global review'});
      decisions.set(ref,[ref,'A',to,'unknown',action,details]);
      accepted.push(ref);
    }
  }
  return { ...review, rejected, accepted };
}

export async function screenEdges({edges,keys,inputs,run,ask,chunks}) {
  const byRef = new Map(inputs.map(site => [site[0],site]));
  const groups = chunks(edges.map(e => ({ ref:e.refs[0], from:keys.get(e.from).name, to:keys.get(e.to).name,
    action:e.action, details:e.details, sites:e.refs.map(ref => byRef.get(ref).slice(2,6)) })),14);
  const results = await run('Hazard screening', groups, group =>
    ask(assessmentTask,group,output => validateAssessments(output,group),'screening'));
  const assessments = new Map(results.flat().map(row => [row[0],row]));
  for (const edge of edges) {
    const [,kind,status,reason] = assessments.get(edge.refs[0]);
    edge.initialKind = edge.kind;
    edge.kind = kind;
    edge.screening = { status,reason };
  }
}
