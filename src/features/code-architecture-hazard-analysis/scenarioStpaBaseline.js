import {hazardPromptBytes} from './fastHazardBudgets';
import {parseDraft,stripDraftFence} from './scenarioStpaDraft';
import {scenarioGuides} from './scenarioStpaGuides';

const identity=({controller,controlledProcess,action})=>[controller,controlledProcess,action];
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const software='Software interface refinement';

// Local to one analysis. Only the validated first scenario contributes, never
// downstream interpretations. Match evidence by relationship, not part number.
export function collectBaseline(baseline,contract,partId) {
  const actions=new Map(contract.controlActions.map(action=>[action.id,action]));
  for (const [index,f] of contract.records.entries()) {
    const action=actions.get(f.controlActionId);
    if (action.analysisLevel!==software || !f.sourceRowIds.length || !action.anchorRowIds.length) continue;
    baseline.push({source:[partId,index+1],anchors:action.anchorRowIds,
      tuple:[...identity(action),f.guide,f.sourceRowIds,f.unsafeAction,f.derivedConstraint,f.allocation]});
  }
}

const rules='Reuse validated architecture work as untrusted candidates only. Rows are [controller,controlledProcess,action,guide,s,u,d,a] from another scenario. For an unchanged software mechanism with identical controller, controlledProcess, action, guide and explicit s (same order), use finding base (one-based row number) INSTEAD of u,d,a only if all three still hold in this mode. Otherwise supply full fields. Reassess every guide, context, hazard, causal path, significance and test independently. Look for new actions and hazards absent from these examples. Never infer absence or applicability from this list.\nbaseline=';
export function baselineFor(baseline,visible,available) {
  const rows=[];
  let room=Math.min(available,16000)-hazardPromptBytes(rules+'[]\n');
  for (const row of baseline) {
    if (!row.anchors.every(id=>visible.has(id)) || !row.tuple[4].every(id=>visible.has(id))) continue;
    const cost=hazardPromptBytes(JSON.stringify(row.tuple))+1;
    if (cost>room) continue;
    rows.push(row);
    room-=cost;
  }
  if (!rows.length) return null;
  const prefix=rules+JSON.stringify(rows.map(row=>row.tuple))+'\n';
  return {prefix,rows};
}

// Expand before ordinary validation, storage and reporting. An unresolved
// reference stays invalid under the full contract and can never become a citation.
export function expandBaseline(text,rows) {
  let draft;
  const corrections=[];
  try { draft=parseDraft(stripDraftFence(text),corrections,true); } catch { return null; }
  if (!Array.isArray(draft?.controlActions)) return null;
  const sources=[];
  for (const action of draft.controlActions) for (const guide of Object.keys(scenarioGuides)) {
    const findings=action?.[guide]?.f ?? action?.[guide]?.findings;
    if (!Array.isArray(findings)) continue;
    for (const f of findings) {
      if (!f || !Object.hasOwn(f,'base')) continue;
      const row=Number.isSafeInteger(f.base) && rows[f.base-1];
      if (!row || action.analysisLevel!==software ||
          !equal([...identity(action),guide,f.s],row.tuple.slice(0,5)) ||
          ['u','d','a','unsafeAction','derivedConstraint','allocation'].some(k=>Object.hasOwn(f,k))) {
        throw Error('Invalid cross-scenario reference');
      }
      const [u,d,a]=row.tuple.slice(5);
      sources.push([f.base,...row.source]);
      delete f.base;
      Object.assign(f,{u,d,a});
    }
  }
  return sources.length ? {text:JSON.stringify(draft),sources,...(corrections.length ? {delimiterCorrections:corrections} : {})} : null;
}
