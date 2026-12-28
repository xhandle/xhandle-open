import {guidesFor} from './scenarioStpaGuides';
// A source ID names a row in this scenario's generation input. It is never a
// source-code line, an inventory group number or a row in a different scenario.
export function inspectCitations(data, visible) {
  const issues = [];
  const groups = new Map();
  for (const action of data.controlActions) {
    const missing = action.anchorRowIds.filter(id => !visible.has(id));
    if (missing.length) issues.push({message:action.id+' anchors outside selected evidence: '+missing.join(', ')});
    groups.set(action.id,action);
  }
  for (const [index,record] of data.records.entries()) {
    const action = groups.get(record.controlActionId);
    const title = 'Record '+(index+1)+' ('+record.controlActionId+' '+record.guide+')';
    const missing = record.sourceRowIds.filter(id => !visible.has(id));
    if (missing.length) {
      const issue = {message:title+' sources outside selected evidence: '+missing.join(', '),index};
      const anchors = action?.anchorRowIds || [];
      const retained = record.sourceRowIds.filter(id => visible.has(id) && anchors.includes(id));
      const other = record.sourceRowIds.filter(id => visible.has(id) && !anchors.includes(id));
      if (other.length) issue.message += '. Check cross-action IDs separately: '+other.join(', ');
      // Only propose correction. The original text still fails strict validation.
      if (retained.length) {
        issue.replacement = retained;
        issue.proposal = 'Keep only cited action anchors '+retained.join(', ')+'. Verify their relevance.';
      } else if (action?.allowAnchorFallback && anchors.length && anchors.every(id => visible.has(id)) &&
        /^(?:Software interface refinement\b|SD$)/i.test(action.analysisLevel)) {
        issue.replacement = [];
        issue.proposal = 'Set aside these citations and use permitted action anchors '+[...new Set(anchors)].slice(0,3).join(', ')+'. Verify the mechanism.';
      }
      issues.push(issue);
    }
    if (action && record.guide === 'D' && !action.durationApplicable) {
      issues.push({message:title+' conflicts with durationApplicable=false. Review whether duration applies.'});
    }
  }
  return issues;
}

export function prepareCitationEdits(data,issues,version = 6) {
  const edits = new Map(issues.filter(x=>x.replacement).map(x=>[x.index,x.replacement]));
  let index = 0;
  const apply = record => {
    const sourceRowIds = edits.get(index++);
    if (!sourceRowIds) return record;
    return {
      ...record,sourceRowIds,
      ...(record.responsibleEndpoints?.some(owner=>!sourceRowIds.includes(owner.sourceRowId)) ? {responsibleEndpoints:[]} : {}),
    };
  };
  // Walk in the same order as flatten(), preserving labels and format for review.
  const updated = data.records ? {...data,records:data.records.map(apply)} :
    {...data,controlActions:data.controlActions.map(action=>{
      const copy = {...action};
      for (const key of Object.keys(guidesFor(version))) {
        const entry = action[key];
        copy[key] = version === 6 ? {...entry,findings:entry.findings.map(apply)} : entry.map(apply);
      }
      return copy;
    })};
  return JSON.stringify(updated,null,2);
}
