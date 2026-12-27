import { stableJson } from '../code-architecture-context/codeAnalysisRun';
import { semanticEvidenceTerms } from '../code-architecture-context/semanticEvidenceTerms';
import { cellText } from './artifactUtils';

const key = value => JSON.stringify(value);
const prose = new Set('the and are shall should must with when where from before after into during then this that all any one only each given under'.split(' '));

function identicalEvidenceKey({ row, ref, input }, linkedArchitecture) {
  if (input.sourceType === 'architecture') {
    // Only the same identified relationship and revision can share a draft.
    // Include complete descriptions, before the prompt's excerpt limits.
    if (!ref?.canonicalRelationshipId || linkedArchitecture.has(input.id) ||
        row.hazardAnalysisEligibilityOverride != null || row.functionalModel?.significance === 'uncertain') return '';
    return stableJson([
      'architecture', row.repoId, row.sourceConnectionId, ref.sourceId, ref.canonicalRelationshipId, input.revision,
      input.from, input.action, input.to, input.allocation, ref.fromFile, ref.toFile,
      row.fromDetails, row.fromFunctionDetails, row.controlActionDetails, row.controlDetails, row.actionDetails, row.toDetails, row.toFunctionDetails,
      row.interfaceType, row.lifecyclePhase, row.operationalContextId, row.operationalScenario, row.operationalMode, row.operatingConditions, row.contextAssumptions,
      row.functionalModel?.kind, row.requirementText, row.relationshipEvidence,
    ]);
  }
  if (input.sourceType !== 'parent' || !cellText(input.statement) || !input.allocation ||
      input.safetyContext?.length || input.safetyConstraints?.length || row.derivationStatus ||
      row.engineeringObligation?.reviewIssues?.length || /safety/i.test(row.requirementType || '') ||
      row.hazardAnalysisRunId || row.hazardSummaryRef || row.parentHazard || row.mitigationStrategy || row.criticalitySeverity) return '';
  const references = (row.sourceArchitectureRefs || []).map(ref => stableJson(ref)).sort();
  const { id, sourceId, revision, ...meaning } = input;
  return stableJson(['parent', meaning, references, row.requirementType, row.verificationMethod, row.linkedTests, row.priority, row.rationale,
    row.subsystem, row.allocatedArchitecture, row.allocatedFunction,
    row.operationalContextId, row.operationalScenario, row.operationalMode, row.operatingConditions, row.contextAssumptions]);
}

function orderByCapability(entries, batchRows) {
  if (entries.length <= batchRows) return entries;
  const units = [], byArchitecture = new Map(), frequencies = new Map();
  for (const entry of entries) {
    const { input, ref } = entry;
    const owner = input.sourceType === 'hazard' && byArchitecture.get(input.architectureId);
    if (owner) { owner.entries.push(entry); continue; }
    const unit = {
      entries: [entry],
      scope: key([input.sourceType, entry.row.sourceConnectionId || ref?.sourceId || '', input.allocation || '']),
      phrases: new Set(),
    };
    const words = semanticEvidenceTerms(cellText(input.action || input.statement).slice(0, 1200))
      .filter(word => !prose.has(word)).slice(0, 32);
    for (let i = 1; i < words.length; i++) unit.phrases.add(key([unit.scope, words[i - 1], words[i]]));
    for (const phrase of unit.phrases) frequencies.set(phrase, (frequencies.get(phrase) || 0) + 1);
    units.push(unit);
    if (input.sourceType === 'architecture') byArchitecture.set(input.id, unit);
  }
  const neighborhoods = new Map();
  for (const unit of units) {
    let topic, count = 1;
    for (const phrase of unit.phrases) {
      const matches = frequencies.get(phrase);
      if (matches > count) { topic = phrase; count = matches; }
    }
    const group = topic || unit;
    if (!neighborhoods.has(group)) neighborhoods.set(group, []);
    neighborhoods.get(group).push(unit);
  }
  return [...neighborhoods.values()].flatMap(group => group.flatMap(unit => unit.entries));
}

export function planObligationEvidence(entries, batchRows) {
  const representatives = new Map(), aliases = new Map(), distinct = [];
  const linkedArchitecture = new Set(entries.filter(entry => entry.input.sourceType === 'hazard').map(entry => entry.input.architectureId));
  for (const entry of entries) {
    const signature = identicalEvidenceKey(entry, linkedArchitecture);
    const representative = signature && representatives.get(signature);
    if (representative) {
      aliases.get(representative.input.id).push(entry);
    } else {
      distinct.push(entry);
      aliases.set(entry.input.id, [entry]);
      if (signature) representatives.set(signature, entry);
    }
  }
  return { entries: orderByCapability(distinct, batchRows), aliases };
}
