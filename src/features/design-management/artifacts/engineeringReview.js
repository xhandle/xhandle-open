import { hasVerificationCriterion } from './verificationCriteria';
import { semanticHash } from './artifactModel';

export const conclusionGuidance = 'Write a finished engineering document. Lead with a direct conclusion for this system. Do not recommend, advise, propose choices, assign follow-up work, ask questions or use fill-in fields or TBDs. Leave decisions to the user. State supported requirements as standalone shall statements. Describe design decisions only when recorded. Separate supported behavior from any material evidence gap. For a gap, state the precise boundary of what the cited evidence establishes and its consequence in declarative language. Avoid inventories of missing information.';

export const verificationGuidance = 'On every requirement object include a separate JSON string field "verification" describing the observable acceptance condition derived from the requirement, including the method, setup and evidence when documented. Use the labels "Trigger", "Observable result" and "Pass condition" with complete statements using the same terms as the cited obligation. Use verificationContext only to interpret the parent check. Derive the pass condition from the obligation itself. Never use a parent check to add a requirement, threshold or claim of execution. A discrete action can be verified by its occurrence or absence under the recorded condition. Do not require an unrelated timing budget or a particular test environment for a binary check. Preserve all stated limits. Separate missing secondary parameters from a supported pass condition. Avoid placeholders. Use direct declarative language. Never recommend a method, invent a threshold, claim approval or imply execution. If no pass criterion can be established, start the string with "Characterization only" and state what the evidence establishes. Keep the shall statement in text. Use the final verification section for cross-cutting checks and conflicts with upstream allocations.';

// Keep the selected document set intact. Use the original citations, never
// synthetic requirement IDs as external evidence or an extra verification call.
export function verificationRows(id, sections) {
  const requirements = Object.values(sections).flat().filter(row => row.kind === 'requirement' && !row.deleted);
  // Legacy proposals and providers without inline checks retain their original
  // verification section. Never infer that a missing check has been performed.
  if (!requirements.some(row => row.verification || row.attributes?.['Verification Method'])) return [];
  const rows = requirements.flatMap(row => {
    const key = 'verify-' + semanticHash(row.id).slice(0, 24);
    const supported = !row.manual && !row.evidenceIssue && !row.requirementGroupId && row.sourceIds?.length;
    const proposals = supported && row.verification ? [row.verification, ...(row.additionalChecks || [])]
      : [supported && row.attributes?.['Verification Method']];
    return proposals.map((proposal, index) => {
      const method = typeof proposal === 'string' ? proposal.trim() : '';
      const placeholder = /\b(TBD|TBC)\b/i.test(method);
      const criterion = placeholder ? method.replace(/\b(TBD|TBC)\b[: -]*/gi, '').trim() : '';
      const incomplete = !method || placeholder || !row.verification;
      const gap = incomplete || !hasVerificationCriterion(method);
      const checkKey = index ? key + '-' + semanticHash(proposal).slice(0, 16) : key;
      return {
        id: id + ':s6:' + checkKey, sectionId: 's6', parentId: id + ':s6', key: checkKey, manual: false,
        title: ((gap ? 'Verification scope' : 'Acceptance criterion') + ' — ' + (row.title || row.text)).slice(0, 300),
        kind: gap ? 'gap' : 'narrative', verifies: row.id,
        text: [
          placeholder ? '' : method,
          incomplete ? 'The available verification details for “' + (row.title || row.text || row.id).slice(0, 200) + '” do not establish a complete pass criterion.' : '',
          criterion ? 'Unspecified parameter — ' + criterion : '',
        ].filter(Boolean).join(' '),
        sourceIds: row.sourceIds || [], sourceEvidence: row.sourceEvidence || [], evidenceHash: row.evidenceHash,
      };
    });
  });
  const planned = new Set(rows.filter(row => row.kind === 'narrative').map(row => row.verifies)).size;
  return rows.map(row => ({ ...row, attributes: { 'Requirement ID': row.verifies,
    'Verification planning': planned + ' of ' + requirements.length + ' requirements have documented checks. Execution has not been assessed.' } }));
}

// Earlier drafts are comparison context only. Retain whole statements within
// a bounded prompt and report omissions rather than truncating a condition.
export function reviewContext(sections, limit = 12000) {
  const statements = [];
  let omitted = 0;
  for (const kind of ['requirement', 'interface', 'gap']) {
    for (const row of Object.values(sections).flat()) {
      if (row.deleted || row.kind !== kind || !row.text) continue;
      const statement = { kind: row.kind, text: row.text };
      const size = JSON.stringify(statement).length;
      if (size > limit) { omitted++; continue; }
      statements.push(statement);
      limit -= size;
    }
  }
  return { section: 'Draft statements for comparison only. Do not repeat these obligations or limitations in other sections. Identify conflicts against cited evidence. Do not use drafts as evidence.', statements, omitted };
}

// Never turn a mixed citation into proof by stripping its gaps after drafting.
// Isolate unresolved parents before summarization, then carry their original
// references into the review section without reusing them as obligations.
export function separateDraftEvidence(sources, parent, scopedSoftware = false) {
  const unresolved = entry => entry.kind === 'gap' || entry.evidenceIssue;
  const hasSupport = sources.entries.some(e => !unresolved(e) && (
    (scopedSoftware && e.sourceType === 'architecture-element') ||
    (parent && (e.templateId === parent || (parent === 'software-spec' && e.templateId === 'interface-spec')) && e.kind === 'requirement')
  ));
  if (!hasSupport) {
    return { inputs: sources, pending: [] };
  }
  const pending = sources.entries.filter(unresolved);
  return { inputs: pending.length ? { ...sources, entries: sources.entries.filter(e => !unresolved(e)) } : sources, pending };
}

export function pendingEvidenceRows(id, pending) {
  const result = [];
  for (let i = 0; i < pending.length; i += 100) {
    const batch = pending.slice(i, i + 100);
    const sourceIds = batch.map(e => e.id);
    const key = 'open-' + semanticHash(sourceIds).slice(0, 24);
    result.push({ id: id + ':s6:' + key, key, sectionId: 's6', parentId: id + ':s6', kind: 'gap', manual: false,
      title: 'Limits of upstream evidence', sourceIds,
      text: 'The linked records contain unresolved claims. This specification excludes those claims from its requirements and verification criteria.\n' +
        [...new Set(batch.map(e => (e.artifactTitle || 'Source').slice(0, 120)))].join(', ') });
  }
  return result;
}

// Only normalize articles and the redundant CSCI suffix on the exact selected
// component name. Preserve case, conditions, values, quoted literals and units.
export function consolidateRequirements(sections, config) {
  const name = config.csciScope && JSON.parse(config.csciScope.csciKeys[0])[1];
  const normalize = text => {
    if (/["`“”']/.test(text)) return text;
    let value = text.trim().replace(/\s+/g, ' ');
    if (name) value = value.replace(name + ' CSCI shall ', name + ' shall ');
    return value.replace(/\b[Tt]he /g, '');
  };
  const equivalents = new Map();
  const seen = new Map(), result = Object.fromEntries(Object.keys(sections).map(key => [key, []]));
  for (const section of Object.keys(sections).sort((a,b) => Number(b === 's2') - Number(a === 's2'))) {
    const rows = sections[section];
    const children = new Set(rows.map(row => row.parentId));
    for (const row of rows) {
      if (row.kind !== 'requirement' || row.deleted || row.manual || row.evidenceIssue || row.requirementGroupId ||
          children.has(row.id) || !/\bshall\b/.test(row.text)) {
        result[section].push(row);
        continue;
      }
      const key = semanticHash([normalize(row.text), row.attributes, row.status]);
      // Only compare alternate phrasing for the very same upstream obligation.
      // Retain the complete verb, object, conditions, polarity and quantities.
      const parent = row.sourceEvidence?.find(e => e.kind === 'requirement' && e.templateId === 'software-spec');
      let alias;
      if (parent && row.sourceIds.length === 1 && config.templateId === 'system-spec' && !/["`“”']/.test(row.text)) {
        let wording = normalize(row.text);
        const system = config.system?.split(/ \(| — /)[0];
        if (system) wording = wording.replace(' CSCI of ' + system + ' shall ', ' CSCI shall ')
          .replace('outside ' + system + ' product boundary', 'outside product boundary');
        wording = wording.replace(/\bthrough interface to /g, 'through ')
          .replace(/\bexternal ([\w.-]+) facility\b/g, '$1 facility outside product boundary');
        alias = semanticHash([parent.id, wording, row.attributes, row.status]);
      }
      const prior = seen.get(key) || (alias && equivalents.get(alias));
      if (!prior) {
        const copy = { ...row };
        seen.set(key, copy);
        if (alias) equivalents.set(alias, copy);
        result[section].push(copy);
      } else {
        if (row.verification && prior.verification !== row.verification) {
          if (!prior.verification) prior.verification = row.verification;
          else prior.additionalChecks = [...new Set([...(prior.additionalChecks || []), row.verification])];
        }
        prior.sourceIds = [...new Set([...prior.sourceIds, ...row.sourceIds])];
        prior.sourceEvidence = [...new Map([...(prior.sourceEvidence || []), ...(row.sourceEvidence || [])].map(e => [e.id, e])).values()];
      }
    }
  }
  return result;
}
