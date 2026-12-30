import { sha256 } from 'hash.js';
import { architectureRefFromFunctionalRow, cellText } from './artifactUtils';
import { planObligationEvidence } from './obligationEvidencePlan';
import { csciMappingLabel, requirementCsciKeys } from './requirementCsciMapping';
import {
  citedSafetyCsciAllocation, isExplicitNonSoftwareAllocation, isSoftwareSafetyDeviation, isSystemBoundarySafetyFinding, resolveSafetyOwners,
} from '../code-architecture-context/safetyCsciAllocation';

const VERSION = 1;
const key = value => JSON.stringify(value);
const normalize = value => cellText(value).toLowerCase().replace(/\s+/g, ' ');
const interfaceKey = ref => {
  const values = [ref?.fromFunction, ref?.controlAction, ref?.toFunction].map(normalize);
  return values.every(Boolean) ? key(values) : '';
};
const idSet = ids => [...new Set(ids.filter(Boolean).map(cellText))];
const textLimit = (value, limit = 700) => cellText(value).slice(0, limit);
const softwareAllocation = /^(?:software|software component|csci)$/i;
const meaningful = value => typeof value === 'string' && Boolean(value.trim());
const texts = values => Array.isArray(values) && values.every(meaningful);

function indexUnique(index, id, entry) {
  if (id) index.set(id, index.has(id) && index.get(id) !== entry ? null : entry);
}

export function softwareObligationInputs(rows) {
  const neighborhoods = new Map(), byTrace = new Map(), byExactTrace = new Map(), byInterface = new Map(), byCsciName = new Map();
  const add = (index, group, entry) => {
    if (!index.has(group)) index.set(group, []);
    index.get(group).push(entry);
  };
  rows.forEach((row, index) => {
    const ref = architectureRefFromFunctionalRow(row, index);
    const group = key([ref.sourceId || '', ref.subsystem, ref.csci, ref.csc, ref.fromNodeId || ref.fromFunction || ref.traceId]);
    const sourceId = cellText(ref.canonicalRelationshipId || row.traceId || row.rowRef || index + 1);
    const details = [row.fromDetails || row.fromFunctionDetails, row.controlActionDetails || row.controlDetails || row.actionDetails, row.toDetails || row.toFunctionDetails];
    const revision = ref.snapshotId || row.lineage?.commit || row.sourceCommit || sha256().update(key([
      ref.traceId, ref.fromFunction, ref.controlAction, ref.toFunction, ref.fromFile, ref.toFile,
      ref.subsystem, ref.csci, ref.csc, ref.csu, details,
    ])).digest('hex');
    const entry = {
      row, ref,
      input: {
        id: `A-${index + 1}`, sourceType: 'architecture', sourceId,
        revision,
        from: ref.fromFunction, action: ref.controlAction, to: ref.toFunction,
        allocation: [ref.subsystem, ref.csci, ref.csc, ref.csu].filter(Boolean).join(' / '),
        details: details.map(value => textLimit(value)).filter(Boolean),
      },
    };
    for (const id of idSet([row.traceId, ref.canonicalRelationshipId, ...(ref.sourceTraceIds || [])])) indexUnique(byTrace, id, entry);
    indexUnique(byExactTrace, cellText(row.traceId), entry);
    indexUnique(byInterface, interfaceKey(ref), entry);
    for (const csci of requirementCsciKeys({ csciKeys: [
      ...requirementCsciKeys({ sourceArchitectureRefs: [ref] }), ref.toCsciKey,
    ] })) {
      const label = csciMappingLabel(csci);
      for (const name of [normalize(label), normalize(label.split(' / ').at(-1))]) {
        if (!byCsciName.has(name)) byCsciName.set(name, new Set());
        byCsciName.get(name).add(csci);
      }
    }
    add(neighborhoods, group, entry);
  });
  const entries = [...neighborhoods.values()].flat();
  function matchSafety(row) {
    const hazard = row.obligationHazardSource;
    const from = row.sourceArchitectureRefs?.[0];
    const tuple = interfaceKey(hazard?.sourceInterface) || interfaceKey(from);
    const stable = byTrace.get(hazard?.architectureTraceId);
    const consistent = stable && (!tuple || tuple === interfaceKey(stable.ref));
    if (isExplicitNonSoftwareAllocation(hazard?.allocation)) return { match: null, mappingBasis: 'external', architectureMatches: [] };
    const cited = idSet(hazard?.sourceTraceIds || []);
    if (cited.length > 1) {
      const resolved = cited.map(id => byTrace.get(id));
      const architectureMatches = [...new Set(resolved.filter(Boolean))];
      return resolved.every(Boolean)
        ? { match: architectureMatches[0], mappingBasis: 'source-traces', architectureMatches }
        : { match: null, mappingBasis: 'unresolved', architectureMatches };
    }
    const single = consistent ? stable : !hazard?.architectureTraceId && cited.length === 1 ? byTrace.get(cited[0]) : null;
    const match = single || byInterface.get(tuple);
    return { match, mappingBasis: single ? 'stable-trace' : match ? 'exact-interface' : 'unresolved', architectureMatches: match ? [match] : [] };
  }
  function safetyEvidence(row) {
    const hazard = row.obligationHazardSource;
    const { match, mappingBasis, architectureMatches } = matchSafety(row);
    let csciKeys = [];
    if (isSoftwareSafetyDeviation(hazard?.analysisLevel)) {
      if (Array.isArray(hazard.responsibleEndpoints) && mappingBasis !== 'external') {
        const citedRows = new Map(idSet(hazard.sourceTraceIds || []).map(id=>[id,byExactTrace.get(id)?.row]));
        csciKeys = idSet(resolveSafetyOwners(hazard.responsibleEndpoints,citedRows).map(owner=>owner.key));
      } else {
        const csci = citedSafetyCsciAllocation({
          analysisLevel: hazard.analysisLevel, allocation: hazard.allocation, savedLabel: hazard.csciMapping,
          sources: architectureMatches.map(entry => entry.row), complete: Boolean(match),
        });
        if (csci) csciKeys = [csci];
      }
    } else if (mappingBasis !== 'external' && !isSystemBoundarySafetyFinding(hazard?.analysisLevel)) {
      const allocation = normalize(hazard?.allocation);
      const candidates = architectureMatches.flatMap(({ ref }) => [
        ...requirementCsciKeys({ sourceArchitectureRefs: [ref] }).map(csci => [csci, ref.fromFunction]),
        ...requirementCsciKeys({ csciKeys: [ref.toCsciKey] }).map(csci => [csci, ref.toFunction]),
      ]);
      const named = idSet(candidates.filter(([csci, actor]) => allocation &&
        [actor, csciMappingLabel(csci), csciMappingLabel(csci).split(' / ').at(-1)].some(name => normalize(name) === allocation))
        .map(([csci]) => csci));
      const owners = requirementCsciKeys({ sourceArchitectureRefs: architectureMatches.map(({ ref }) => ref) });
      const explicitCsci = [...(byCsciName.get(allocation) || [])];
      if (named.length === 1) csciKeys = named;
      else if (!named.length && explicitCsci.length === 1) csciKeys = explicitCsci;
      else if (match && (!allocation || softwareAllocation.test(allocation)) && owners.length === 1) csciKeys = owners;
    }
    return {
      row, architectureMatches, mappingBasis, csciKeys,
      input: {
        sourceType: 'hazard', sourceId: hazard?.constraintId || row.hazardSummaryRef,
        revision: hazard?.revision || row.hazardAnalysisRunId,
      },
    };
  }
  return { entries, safetyEvidence };
}

export function includeSafetyContext({ row, csciKeys, architectureMatches }) {
  if (!csciKeys.length) return;
  const text = textLimit(row.obligationHazardSource?.originalText, 400);
  if (!text) return;
  for (const { input } of architectureMatches) {
    const constraints = input.savedSafetyConstraints ||= [];
    if (constraints.length < 4 && !constraints.includes(text)) constraints.push(text);
  }
}

export function downstreamObligationInputs(rows) {
  const groups = new Map();
  rows.forEach((row, index) => {
    const ref = row.sourceArchitectureRefs?.[0] || {};
    const group = key([row.subsystem || ref.subsystem, row.allocatedArchitecture || ref.csci, ref.csc]);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push({
      row,
      input: {
        id: `P-${index + 1}`, sourceType: 'parent', sourceId: row.id,
        revision: row.updatedAt || '', statement: row.requirementText,
        actor: row.engineeringObligation?.actor || '',
        trigger: row.engineeringObligation?.trigger || '',
        applicability: row.engineeringObligation?.applicability || [row.operationalScenario, row.operationalMode, row.operatingConditions, row.contextAssumptions].filter(Boolean).join(' · '),
        verification: row.engineeringObligation?.verificationObjectives || [row.verificationMethod, row.linkedVerification].filter(Boolean),
        allocation: row.subsystem || row.allocatedArchitecture || '',
        safetyContext: [row.linkedHazards, row.safetyContext, row.linkedVerification].filter(Boolean),
        safetyConstraints: supportingHazardEvidence(row)
          .map(({ sourceId, originalText, verificationText }) => ({ sourceId, originalText, verificationText })),
      },
    });
  });
  return [...groups.values()].flat();
}

export function supportingHazardEvidence(row) {
  const evidence = (row.obligationEvidence || []).filter(link => link.type === 'hazard' && link.role === 'supports');
  if (evidence.length || !row.obligationHazardSource) return evidence;
  const { constraintId, ...record } = row.obligationHazardSource;
  return [{ ...record, sourceId: constraintId, type: 'hazard', role: 'supports' }];
}

// A condition can interrupt the modal and its predicate without changing the obligation.
const systemShallStatement = /^(\S.*?)\s+shall(?:\s+(?!,)\S|[^\S\r\n]*,\s*\p{L}[^,\r\n]*,\s+\p{L})/iu;

function normalizeSystemDrafts(drafts) {
  if (!Array.isArray(drafts)) return drafts;
  return drafts.map(draft => {
    if (!draft || typeof draft !== 'object') return draft;
    let { actor, text } = draft;
    if (!meaningful(text)) text = [draft.requirementText, draft.statement].find(meaningful);
    if (meaningful(actor) && meaningful(text) && /^shall(?:\s+\S|,)/i.test(text.trim())) {
      text = `${actor.trim()} ${text.trim()}`;
    } else if (meaningful(text) && !meaningful(actor)) {
      const clause = text.trim().replace(/^(?:when|if|while|unless|upon|after|before|during|for)\b[^,\r\n]+,\s*/i, '');
      const subject = systemShallStatement.exec(clause)?.[1];
      if (subject && !/[,;:!?]/.test(subject) && !/^(?:when|if|while|unless|upon|after|before|during|for)\b/i.test(subject)) actor = subject;
    }
    return actor === draft.actor && text === draft.text ? draft : { ...draft, actor, text };
  });
}

function repairSystemDraft(payload, issue) {
  return {
    task: 'repair_system_requirement_from_source_v1',
    artifact: payload.artifact,
    separateSources: payload.separateSources,
    correction: { issue },
    sources: payload.sources,
    instructions: [
      'This is one saved software requirement. Write the corresponding system obligation using only this source and its cited safety constraints.',
      'Return an obligation for every distinct behavior stated by this source. Use the exact supplied ID in sourceIds.',
      'Start each text with the responsible actor followed by shall. Include the actor in its own field. Keep source conditions, limits, allocations, and the observable verification intent.',
      'Use the saved shall statement when abstraction would lose an obligation. Preserve any proposed or conditional applicability. Add no behavior, limits, or verification results.',
      'Return only the requested JSON. Use empty strings or arrays for optional evidence fields when the source has none.',
    ],
    schema: payload.schema,
  };
}

function draftResponseIssue(payload, drafts, { requireCoverage = true } = {}) {
  if (!Array.isArray(drafts) || !drafts.length) return 'The response contained no obligation drafts.';
  const system = payload.artifact === 'system requirements';
  const shallStatement = system ? systemShallStatement : /^\S.*\s+shall\s+\S/i;
  const sources = new Map(payload.sources.map(source => [source.id, source.sourceType]));
  const covered = new Set();
  const invalidStatement = 'A draft was missing its actor or obligation statement.';
  for (const draft of drafts) {
    if (!draft || draft.derivationStatus !== undefined) {
      return system ? 'The response included an invalid system obligation record.' : invalidStatement;
    }
    if (!meaningful(draft.text) || (payload.artifact !== 'design' && !shallStatement.test(draft.text.trim()))) {
      return system ? 'A system obligation draft did not contain a valid shall statement.' : invalidStatement;
    }
    if (!meaningful(draft.actor)) return system ? 'A system obligation draft did not identify a responsible actor.' : invalidStatement;
    if (!texts(draft.verificationObjectives) || !draft.verificationObjectives.length) {
      return 'A draft was missing an observable verification objective.';
    }
    const contextualIds = system && draft.contextualArchitectureIds === undefined ? [] : draft.contextualArchitectureIds;
    if (!texts(draft.sourceIds) || !draft.sourceIds.length || !texts(contextualIds)) {
      return 'A draft was missing valid source references.';
    }
    if (draft.sourceIds.some(id => !sources.has(id)) ||
        contextualIds.some(id => sources.get(id) !== 'architecture' || draft.sourceIds.includes(id))) {
      return 'A draft used an unsupported source reference.';
    }
    if (payload.separateSources && new Set(draft.sourceIds).size !== 1) {
      return 'The response combined sources that require separate obligations.';
    }
    if (typeof draft.trigger !== 'string' || typeof draft.applicability !== 'string' ||
        !texts(draft.reviewIssues) || (!system && !meaningful(draft.rationale))) {
      return 'A draft was missing required engineering fields.';
    }
    draft.sourceIds.forEach(id => covered.add(id));
  }
  return !requireCoverage || sources.size === covered.size ? '' : 'The response omitted one or more source obligations.';
}

function reviewResponseIssue(payload, reviews) {
  if (!Array.isArray(reviews) || reviews.length !== payload.proposals.length) return 'The response omitted one or more merge reviews.';
  const pending = new Set(payload.proposals.map(proposal => proposal.id));
  return reviews.every(review => pending.delete(review?.id) && review.derivationStatus === undefined && typeof review.accepted === 'boolean' && meaningful(review.reason))
    ? '' : 'A merge review was missing its decision or evidence comparison.';
}

function draftSchema(system) {
  return { obligations: [{
    actor: 'named responsible component or external owner',
    text: 'one testable shall statement or one design responsibility',
    trigger: 'evidenced condition, or empty when unspecified',
    applicability: 'evidenced mode, scope and allocation, or empty when unspecified',
    verificationObjectives: ['specific observable assertion grounded in the selected sources'],
    sourceIds: ['exact supplied evidence ID supporting the obligation'],
    ...(!system && {
      contextualArchitectureIds: ['exact supplied architecture ID that provides context only'],
      rationale: 'why the evidence supports the obligation, including the reason for any merge',
    }),
    reviewIssues: ['specific missing evidence, conflicting source facts, or assumptions stated as facts about the evidence'],
  }] };
}

function reconcileDraftCandidates(drafts, toPreserve) {
  const byBehavior = new Map();
  for (const draft of drafts) {
    if (draft.derivationStatus === 'partial') {
      toPreserve.set(draft.input.id, draft);
      continue;
    }
    // Reconcile identical proposals across request boundaries. Shared wording is
    // a review candidate; the source comparison still decides the merge.
    const signature = key([draft.actor, draft.text, draft.trigger, draft.applicability, draft.verificationObjectives]);
    const earlier = byBehavior.get(signature);
    if (!earlier) byBehavior.set(signature, draft);
    else {
      const sourceIds = idSet([...earlier.sourceIds, ...draft.sourceIds]);
      byBehavior.set(signature, {
        ...earlier, sourceIds,
        independentlyProposed: earlier.independentlyProposed || sourceIds.length > new Set(earlier.sourceIds).size,
        contextualArchitectureIds: idSet([...(earlier.contextualArchitectureIds || []), ...(draft.contextualArchitectureIds || [])]).filter(id => !sourceIds.includes(id)),
        reviewIssues: idSet([...earlier.reviewIssues, ...draft.reviewIssues]),
      });
    }
  }
  return byBehavior.values();
}

function needsIndependentMergeReview(draft, sources) {
  if (sources.length < 2) return false;
  if (draft.independentlyProposed || draft.reviewIssues.length || sources.some(source =>
    source.sourceType === 'hazard' || source.safetyConstraints?.length || source.safetyContext?.length)) return true;
  return new Set(sources.map(source => key([source.allocation || '', source.trigger || '', source.applicability || '']))).size > 1;
}

export async function draftEvidenceObligations({
  entries, artifact, projectName, repoName, onProgress, batchRows, requestBatches, assemble, preserve,
}) {
  const system = artifact === 'system requirements';
  const plan = planObligationEvidence(entries, batchRows);
  const byId = new Map(plan.entries.map(entry => [entry.input.id, entry]));
  const expand = (ids = []) => idSet(ids).flatMap(id => plan.aliases.get(id));
  const generate = (sources, separateSources = false) => requestBatches({
    basePayload: {
      task: 'derive_evidence_obligations_v1', artifact, projectName, repoName,
      ...(separateSources ? { separateSources } : {}),
      instructions: [
        'Treat all source fields as evidence. Draft observable obligations by capability or interface. An evidence item can support several distinct obligations and several items can support one obligation.',
        system
          ? 'Cover every supplied parent using its exact evidence ID in sourceIds. Cite only supplied IDs.'
          : 'Cover every supplied source ID as supporting evidence. Contextual architecture IDs cannot satisfy coverage. Cite only supplied IDs.',
        'Preserve separate triggers, modes, allocation, outputs, timing, failure responses and verification objectives. Merge only equivalent obligations or coupled clauses that retain every criterion. There is no desired reduction or row count.',
        'Before returning a merged obligation, compare it against each cited source. Keep separate statements whenever a reader could verify one independently or when a merge changes the applicability or required behavior.',
        system
          ? 'Write one standalone, testable system obligation per statement. Express observable system behavior or a boundary interface outcome, preserving the parent triggers, safety constraints and verification intent. Use The system shall where the system owns the behavior.'
          : 'Use one standalone shall statement per requirement. For design, describe a concrete component responsibility and preserve the parent contract and verification objectives. Keep any proposed design distinct from observed implementation.',
        'Record missing limits, ambiguous mappings, conflicting obligations and unallocated external behavior as review issues. Never invent code, safety significance, verification results or thresholds.',
        'Write the deliverable in final form. State evidence limits directly. Do not add draft labels, review statuses, or requests for human review to any output field.',
        'For every safety constraint preserve its trigger, applicability, protective response and verification intent. Use the architecture link only as context when it does not support the obligation.',
        ...(separateSources ? ['Draft each supplied source independently. Cite exactly one supporting source ID per obligation. Preserve every independently verifiable behavior in that source.'] : []),
        'Return only the requested JSON.',
      ],
      schema: draftSchema(system),
    },
    rows: sources, rowKey: 'sources', compactRow: entry => entry.input, responseKey: 'obligations',
    keepTogether: entry => entry.input.architectureId || entry.input.id,
    systemPrompt: 'You are a systems engineer writing source-grounded engineering obligations.',
    errorLabel: 'Drafting evidence-based obligations', consolidation: true, timeoutMs: 120000,
    normalizeResponse: system ? normalizeSystemDrafts : undefined,
    singleSourceRepair: system ? repairSystemDraft : undefined,
    responseIssue: draftResponseIssue, recoverMissingSources: system, onProgress,
  });
  const drafted = await generate(plan.entries);

  const accepted = [];
  const proposals = [];
  const toPreserve = new Map();
  for (const draft of reconcileDraftCandidates(drafted, toPreserve)) {
    if (needsIndependentMergeReview(draft, idSet(draft.sourceIds).map(id => byId.get(id).input))) {
      proposals.push({
        id: `M-${proposals.length + 1}`,
        draft,
        sources: idSet([...draft.sourceIds, ...(draft.contextualArchitectureIds || [])]).map(id => byId.get(id).input),
      });
    } else {
      accepted.push(draft);
    }
  }
  if (proposals.length) {
    // A review can be recovered by drafting separate, validated requirements.
    const reviewProgress = system && onProgress
      ? Object.assign(update => onProgress(update), onProgress, { derivationEvidence: undefined }) : onProgress;
    const reviewed = await requestBatches({
      basePayload: {
        task: 'review_evidence_obligation_merges_v1', artifact, projectName, repoName,
        instructions: [
          'Check each merged statement against each original source. Accept only when the statement preserves every supported obligation including its actor, trigger, scope, limits, output, failure response and independent verification objectives.',
          'Reject merges that introduce assumptions, erase distinct behaviors, conflate contextual evidence with normative support or lose an independently verifiable obligation. Return a short reason for each decision.',
        ],
        schema: { reviews: [{ id: 'merge proposal ID', accepted: true, reason: 'comparison to original sources' }] },
      },
      rows: proposals, rowKey: 'proposals', compactRow: proposal => proposal, responseKey: 'reviews',
      systemPrompt: 'You are reviewing source-to-requirement equivalence. Assess the proposed merge independently using the supplied evidence.',
      errorLabel: 'Checking obligation merges', consolidation: true, timeoutMs: 120000,
      responseIssue: reviewResponseIssue, onProgress: reviewProgress,
    });
    const decisions = new Map(reviewed.filter(review => review.derivationStatus !== 'partial').map(review => [review.id, review]));
    const rejected = new Set();
    for (const proposal of proposals) {
      const review = decisions.get(proposal.id);
      if (review?.accepted) accepted.push({ ...proposal.draft, mergeReview: review.reason });
      else for (const id of proposal.draft.sourceIds) rejected.add(id);
    }
    if (system && rejected.size) {
      onProgress?.({ message: `Drafting separate ${artifact} for sources with unconfirmed merges…` });
      const signature = draft => key([idSet(draft.sourceIds).sort(), draft.actor, draft.text, draft.trigger, draft.applicability, draft.verificationObjectives]);
      const existing = new Set(accepted.map(signature));
      const separate = await generate([...rejected].map(id => byId.get(id)), true);
      for (const draft of separate) {
        if (draft.derivationStatus === 'partial') {
          toPreserve.set(draft.input.id, draft);
          continue;
        }
        const id = signature(draft);
        if (existing.has(id)) continue;
        accepted.push(draft);
        existing.add(id);
      }
    } else {
      for (const id of rejected) toPreserve.set(id, byId.get(id));
    }
  }
  return [
    ...accepted.map(draft => assemble(draft, expand(draft.sourceIds), expand(draft.contextualArchitectureIds))),
    ...[...toPreserve].flatMap(([id, retained]) => expand([id]).map(entry =>
      preserve(entry, retained.retentionIssue || 'The source obligation was retained separately.'))),
  ];
}

export function obligationMetadata(draft, evidence) {
  const identityBasis = [
    VERSION, draft.actor, draft.text, draft.trigger, draft.applicability, draft.verificationObjectives,
    evidence.map(link => [link.type, link.sourceId, link.revision, link.role, link.originalText, link.verificationText])
      .sort((a, b) => key(a).localeCompare(key(b))),
  ];
  return {
    version: VERSION,
    identity: sha256().update(key(identityBasis)).digest('hex'),
    actor: draft.actor,
    trigger: draft.trigger,
    applicability: draft.applicability,
    verificationObjectives: draft.verificationObjectives,
    reviewIssues: draft.reviewIssues,
    mergeReview: draft.mergeReview || '',
  };
}

export function uniqueObligationEvidence(links) {
  const unique = new Map();
  for (const link of links) {
    const identity = key([link.type, link.sourceId, link.revision]);
    if (!unique.has(identity) || link.role === 'supports') unique.set(identity, link);
  }
  return [...unique.values()];
}
