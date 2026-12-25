import { citationContext, projectedSourceSizes } from './artifactCitations';
import { semanticHash } from './artifactModel';
import { hazardEvidenceParts } from './hazardEvidenceParts';

export const BRIEF_VERSION = 2;
export const BRIEF_BUDGET = 60000;

// Review all source groups once per document, then reuse the resulting facts for
// its sections. Original evidence stays in the job's immutable source manifest.
export function briefGroups(sources) {
  const usedIds = new Set(sources.entries.filter(entry => entry.sourceType !== 'project').map(entry => entry.id));
  const groups = []; let group = [], size = 2;
  const add = (entry, length) => {
    if (group.length && size + length > 90000) { groups.push(group); group = []; size = 2; }
    group.push(entry); size += length;
  };
  for (const { entry, projected, length } of projectedSourceSizes(sources)) {
    if (length > 90000 && entry.sourceType === 'hazard-tracking-record') {
      for (const part of hazardEvidenceParts(entry, projected, usedIds)) {
        add(part, JSON.stringify(citationContext({ entries: [part] }).sources[0]).length + 1);
      }
      continue;
    }
    if (length > 90000) throw new Error('A supporting source is too large for one evidence review. Saved work is retained; narrow or split that source before continuing.');
    add(entry, length);
  }
  if (group.length) groups.push(group);
  return groups;
}

// Original group numbers stay stable across resume. Only an oversized group
// gets child keys, so its neighbors and any saved children can be reused.
export function evidenceReviewUnits(groups, splitGroups = {}) {
  const units = [];
  const add = (entries, group, key) => {
    if (!splitGroups[key] || entries.length < 2) {
      units.push({ entries, group, key });
      return;
    }
    const middle = Math.ceil(entries.length / 2);
    add(entries.slice(0, middle), group, `${key}-a`);
    add(entries.slice(middle), group, `${key}-b`);
  };
  groups.forEach((entries, group) => add(entries, group, String(group)));
  return units;
}

export function exceedsSourceBudget(sources, budget) {
  let size = 1;
  for (const { length } of projectedSourceSizes(sources)) {
    size += length;
    if (size > budget) return true;
  }
  return false;
}
export const needsBrief = sources => exceedsSourceBudget(sources, 90000);
export function briefSources(facts) {
  return { entries: facts.map((fact, index) => ({ id: `brief:${index}:${semanticHash(fact).slice(0, 12)}`, sourceType: 'evidence-brief', title: fact.title, text: fact.text, kind: fact.kind, evidenceIssue: fact.evidenceIssue })) };
}
export function briefCitationMap(sources, facts) {
  return new Map(sources.entries.map((source, index) => [source.id, facts[index].sourceIds]));
}
export function resolveBriefCitations(response, citations) {
  if (!citations || !Array.isArray(response?.objects)) return response;
  return { ...response, objects: response.objects.map(object => !Array.isArray(object?.sourceIds) ? object : {
    ...object, sourceIds: [...new Set(object.sourceIds.flatMap(id => citations.has(id) ? citations.get(id) : [id]))],
    // An unresolved brief must remain unresolved, including after consolidation.
    ...(object.sourceIds.some(id => citations.gaps?.has(id)) ? { kind: 'gap' } : {}),
  }) };
}
export function mapBriefSources(sources, facts) {
  const map = briefCitationMap(sources, facts);
  map.gaps = new Set(sources.entries.filter((entry, index) => facts[index].kind === 'gap' || facts[index].evidenceIssue).map(entry => entry.id));
  return map;
}
export function deduplicateFacts(facts) {
  const seen = new Map();
  for (const fact of facts) {
    // Only collapse exact same claims and evidence; distinct requirements survive.
    const key = semanticHash({ kind: fact.kind, title: fact.title, text: fact.text, sourceIds: [...fact.sourceIds].sort(), evidenceIssue: fact.evidenceIssue });
    if (!seen.has(key)) seen.set(key, fact);
  }
  return [...seen.values()];
}
