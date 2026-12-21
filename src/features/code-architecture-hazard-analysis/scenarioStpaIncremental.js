import {sha256} from 'hash.js';
import {expandBaseline} from './scenarioStpaBaseline';
import {endpointRepair} from './scenarioStpaRepair';
import {semanticFields} from './semanticStpa';

const digest=value=>sha256().update(JSON.stringify(value)).digest('hex');

// A change can propagate both upstream (feedback) and downstream (commands).
// Hash each connected component once, including details absent from compact prompts.
export async function dependencyFingerprints(inventory,records,yieldTask) {
  let work=0;
  const components=new Map();
  for (const id of inventory.byId.keys()) {
    if (components.has(id)) continue;
    const group=new Set([id]),seen=new Set();
    for (const member of group) {
      for (const node of inventory.byId.get(member).nodes) {
        if (seen.has(node)) continue;
        seen.add(node);
        for (const neighbor of inventory.postings.get(node)) group.add(neighbor);
      }
    }
    const hash=sha256();
    for (const member of group) {
      if (yieldTask && ++work%128===0) await yieldTask();
      const r=records.get(member);
      hash.update(JSON.stringify([member,r.traceId,semanticFields(r),r.controlDetails,r.sourceFiles,
        r.traceability?.sourceLineRanges,r.functionalModel]));
    }
    const fingerprint=hash.digest('hex');
    for(const member of group) components.set(member,fingerprint);
  }
  return ids=>digest([...new Set(ids.map(id=>components.get(id)))].sort());
}

export function priorScenarioPart(audit,index,selection,context,matchLayout) {
  if (!audit?.[index+1]) return null;
  try {
    const part=JSON.parse(audit[index+1][1]);
    const previous=part.selection,text=part.originalResponse;
    if (part.version!==6 || !part.review?.semantic || typeof text!=='string' ||
        !selection.dependencyHash || !selection.promptHash ||
        JSON.stringify(part.context)!==JSON.stringify(context) ||
        JSON.stringify(previous.ids)!==JSON.stringify(selection.ids) ||
        !['provider','model','requestedEffort','dependencyHash'].every(k=>previous[k]===selection[k]) ||
        sha256().update(text).digest('hex')!==part.responseHash) return null;
    const layout=matchLayout(previous.promptHash);
    if (!layout || previous.maxTokens!==layout.metadata.maxTokens) return null;
    const {metadata,candidates}=layout;
    if (previous.baselineReuse) {
      // Rebuild references from today's baseline. Matching prompt text can
      // point to different source positions after a change in the first part.
      const {reply}=previous.baselineReuse;
      if (!candidates || typeof reply!=='string') return null;
      const expanded=expandBaseline(reply,candidates.rows);
      if (!expanded) return null;
      const repair=previous.repair?.kind==='link endpoints' ? previous.repair : null;
      const restored=repair ? endpointRepair(expanded.text).apply(repair.reply) : expanded.text;
      if (restored!==text) return null;
      return {text,metadata,baselineReuse:{reply,sources:expanded.sources,delimiterCorrections:expanded.delimiterCorrections},repair};
    }
    return {text,metadata};
  } catch { return null; }
}
