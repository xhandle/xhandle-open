import { sha256 } from 'hash.js';
import { cellText } from './artifactUtils';
import { planObligationEvidence } from './obligationEvidencePlan';
import { semanticEvidenceTerms } from '../code-architecture-context/semanticEvidenceTerms';
import { stableJson } from '../code-architecture-context/codeAnalysisRun';

const excerpt = (value, limit) => cellText(value).slice(0, limit);
const names = (id, side) => `${id}:${side}`;
const external = allocation => /^external$/i.test(allocation.subsystem || '') ||
  /^external interfaces$/i.test(allocation.csci || '');
const draftProse = ['text', 'title', 'verificationMethod', 'acceptanceCriteria', 'openItems', 'rationale'];
const functionLabel = /\bF-\d+\b/gi;

export function softwareRequirementCatalog(entries) {
  const plan = planObligationEvidence(entries, 64);
  const functions = new Map(), exchanges = new Map(), targets = [];
  const byEndpoint = new Map(), byReference = new Map(), sourcesByName = new Map();

  // A raw CSU target without saved allocation is only a contextual endpoint
  // unless the same function is known on the source side of another exchange.
  function register(entry, side) {
    const { row, ref } = entry;
    const from = side === 'from';
    const name = from ? ref.fromFunction : ref.toFunction;
    const file = from ? ref.fromFile : ref.toFile;
    const node = from ? ref.fromNodeId : ref.toNodeId;
    const allocation = row[`${side}Architecture`] || (from ? row.architecture : undefined) || {};
    const nameKey = JSON.stringify([ref.sourceId, name, file]);
    const identity = node || JSON.stringify([ref.sourceId, name, file, file ? '' : allocation.subsystem,
      file ? '' : allocation.csci]);
    let endpoint = byEndpoint.get(identity) || (!from && !node && !allocation.csci && sourcesByName.get(nameKey));
    if (!endpoint) {
      const ownerRef = { ...ref, ...allocation, mode: from ? 'from' : 'to' };
      endpoint = {
        id: `F-${byEndpoint.size + 1}`, sourceId: node || `software-function:${sha256().update(identity).digest('hex')}`,
        name: excerpt(name || 'Unknown endpoint', 160),
        description: excerpt(row[`${side}Details`] || row[`${side}FunctionDetails`], 700),
        subsystem: ownerRef.subsystem, csci: from || row.toArchitecture ? ownerRef.csci : '',
        csc: from || row.toArchitecture ? ownerRef.csc : '',
        external: external(allocation), owner: !external(allocation) && Boolean(from || allocation.csci),
        ref: ownerRef, anchor: entry.input.id,
      };
      byEndpoint.set(identity, endpoint);
      functions.set(endpoint.id, endpoint);
    }
    if (from) sourcesByName.set(nameKey, !sourcesByName.has(nameKey) || sourcesByName.get(nameKey) === endpoint ? endpoint : null);
    byReference.set(names(entry.input.id, side), endpoint);
  }

  // Register senders first so an unallocated legacy target can reuse its saved owner.
  for (const entry of plan.entries) register(entry, 'from');
  for (const entry of plan.entries) register(entry, 'to');
  const seen = new Set();
  for (const entry of plan.entries) {
    const { row, input } = entry;
    const from = byReference.get(names(input.id, 'from'));
    const to = byReference.get(names(input.id, 'to'));
    for (const endpoint of [from, to]) {
      if (!endpoint.owner || seen.has(endpoint.id)) continue;
      seen.add(endpoint.id);
      targets.push({ id: endpoint.id, group: from.id });
    }
    const { savedSafetyConstraints } = input;
    exchanges.set(input.id, {
      id: input.id, from: from.id, to: to.id, action: excerpt(input.action, 220),
      details: excerpt(row.controlActionDetails || row.controlDetails || row.actionDetails, 550),
      kind: excerpt(row.functionalModel?.kind || row.interfaceType, 80),
      evidenceNote: excerpt(row.hazardAnalysisEligibilityRationale, 240),
      ...(savedSafetyConstraints?.length ? { savedSafetyConstraints } : {}),
    });
    if (!row.functionalModel?.internal) targets.push({ id: input.id, group: from.id });
  }

  function payload(rows) {
    const wanted = rows.map(({ id }) => id);
    const exchangeIds = new Set(wanted.filter(id => exchanges.has(id)));
    const functionIds = new Set(wanted.filter(id => functions.has(id)));
    // An owner-only recovery still receives its saved interface context.
    for (const id of functionIds) exchangeIds.add(functions.get(id).anchor);
    const selected = [...exchangeIds].map(id => exchanges.get(id));
    for (const { from, to } of selected) {
      functionIds.add(from);
      functionIds.add(to);
    }
    return { targets: wanted, sources: selected, functions: [...functionIds].map(id => {
      const { sourceId, ref, anchor, ...fn } = functions.get(id);
      return fn;
    }) };
  }

  function footprint() {
    const result = new Map();
    for (const entry of plan.entries) {
      const { id } = entry.input;
      const { from, to, action, details, kind, evidenceNote, savedSafetyConstraints } = exchanges.get(id);
      const endpoints = [from, to].map(key => {
        const { sourceId, name, description, subsystem, csci, csc, owner } = functions.get(key);
        return { sourceId, name, description, subsystem, csci, csc, owner };
      });
      const sources = plan.aliases.get(id).map(alias => alias.input.sourceId).sort();
      const owners = endpoints.map(endpoint => endpoint.sourceId);
      result.set(stableJson(sources), { evidence: stableJson([action, details, kind, evidenceNote, savedSafetyConstraints, endpoints]), sources, owners });
    }
    return result;
  }
  const ownersForTarget = id => functions.has(id) ? [functions.get(id).sourceId] :
    [exchanges.get(id).from, exchanges.get(id).to].map(key => functions.get(key).sourceId);
  return { targets, functions, payload, aliases: plan.aliases, footprint, ownersForTarget };
}

export function planSoftwareCatalogUpdate(current, previous, savedRows) {
  const before = previous.footprint(), after = current.footprint();
  const changedSources = new Set(), affectedOwners = new Set();
  const mark = entry => {
    if (!entry) return;
    entry.sources.forEach(source => changedSources.add(source));
    entry.owners.forEach(source => affectedOwners.add(source));
  };
  for (const [id, entry] of before) {
    const next = after.get(id);
    if (entry.evidence !== next?.evidence) {
      mark(entry);
      mark(next);
    }
  }
  for (const [id, entry] of after) if (!before.has(id)) mark(entry);
  const functional = savedRows.filter(row => row.source !== 'hazard-derived' && row.engineeringObligation);
  if (!functional.length || functional.some(row => !row.allocatedFunctionId)) return null;
  for (const row of functional) {
    if (row.obligationEvidence?.some(link => link.type === 'architecture' && changedSources.has(link.sourceId))) {
      affectedOwners.add(row.allocatedFunctionId);
    }
  }
  const directOwners = new Set(affectedOwners);
  for (const { owners } of after.values()) {
    if (owners.some(id => directOwners.has(id))) owners.forEach(id => affectedOwners.add(id));
  }
  return {
    targets: current.targets.filter(target => current.ownersForTarget(target.id).some(id => affectedOwners.has(id))),
    retained: functional.filter(row => !affectedOwners.has(row.allocatedFunctionId)),
  };
}

export function softwareCatalogResponseIssue(payload, drafts) {
  if (!Array.isArray(drafts) || !drafts.length) return 'The response contained no software requirements.';
  const functions = new Map(payload.functions.map(fn => [fn.id, fn]));
  const exchanges = new Map(payload.sources.map(exchange => [exchange.id, exchange]));
  const targets = new Set(payload.targets);
  for (const [index, draft] of drafts.entries()) {
    const owner = functions.get(draft?.owner);
    if (!owner?.owner) return `Requirement ${index + 1} did not use an eligible software owner.`;
    if (typeof draft.text !== 'string' || (draft.text.match(/\bshall\b/gi) || []).length !== 1) {
      return `Requirement ${index + 1} must contain exactly one shall statement.`;
    }
    if (!['Functional', 'Interface', 'Proposed constraint'].includes(draft.type) ||
        !Array.isArray(draft.sourceIds) || new Set(draft.sourceIds).size !== draft.sourceIds.length ||
        draft.sourceIds.some(id => !exchanges.has(id)) ||
        !['interaction', 'description', 'both', 'proposed'].includes(draft.basis) ||
        (draft.basis === 'proposed') !== (draft.type === 'Proposed constraint') ||
        (['interaction', 'both'].includes(draft.basis) && !draft.sourceIds.length) ||
        (draft.basis === 'description' && draft.sourceIds.length) ||
        (['description', 'both'].includes(draft.basis) && !owner.description)) {
      return 'A requirement used an invalid evidence reference or derivation basis.';
    }
    if (draft.sourceIds.some(id => {
      const exchange = exchanges.get(id);
      return exchange.from !== draft.owner && exchange.to !== draft.owner;
    }) && !cellText(draft.rationale)) return 'A shared contract lacked a rationale for the related owner.';
    if (!['title', 'verificationMethod', 'acceptanceCriteria'].every(field => typeof draft[field] === 'string' && draft[field].trim()) ||
        typeof draft.openItems !== 'string') return 'A requirement lacked engineering fields.';
    if (draftProse.some(field => (cellText(draft[field]).match(functionLabel) || [])
      .some(id => !functions.has(id.toUpperCase())))) return 'A requirement named a function outside its supplied catalog.';
  }
  if (![...softwareCatalogCoverage(drafts)].some(id => targets.has(id))) return 'The response did not address any requested function or exchange.';
  return '';
}

export function softwareCatalogCoverage(drafts) {
  return new Set(drafts.filter(draft => draft.basis !== 'proposed')
    .flatMap(draft => [draft.owner, ...draft.sourceIds]));
}

function expandFunctionLabels(draft, functions) {
  const label = /(?:\b(?:the|a|an)\s+)?(?:\bfunction\s+)?(?:[`"])?\b(F-\d+)\b(?:[`"])?(?:\s+function\b)?/gi;
  return {
    ...draft,
    ...Object.fromEntries(draftProse.map(field => [field, cellText(draft[field]).replace(label, (original, id, offset, text) => {
      const name = functions.get(id.toUpperCase())?.name;
      if (!name) return original;
      const article = offset === 0 || /^The\b/.test(original) || /[.!?]\s*$/.test(text.slice(0, offset)) ? 'The' : 'the';
      return `${article} ${name.replace(/^the\s+/i, '')}${/\bfunction$/i.test(name) ? '' : ' function'}`;
    })])),
  };
}

function combineDrafts(keep, other) {
  const union = (a, b, separator) => [...new Set([a, b].filter(Boolean))].join(separator);
  return {
    ...keep,
    basis: keep.basis === other.basis ? keep.basis : 'both',
    sourceIds: [...new Set([...keep.sourceIds, ...other.sourceIds])],
    verificationMethod: union(keep.verificationMethod, other.verificationMethod, ' / '),
    acceptanceCriteria: union(keep.acceptanceCriteria, other.acceptanceCriteria, '\n'),
    rationale: union(keep.rationale, other.rationale, ' '),
    openItems: union(keep.openItems, other.openItems, ' '),
  };
}

export function reconcileSoftwareCatalogDrafts(drafts, functions) {
  const accepted = new Map(), partial = [];
  for (const record of drafts) {
    if (record.derivationStatus === 'partial') {
      partial.push(record);
      continue;
    }
    const draft = expandFunctionLabels(record, functions);
    const id = JSON.stringify([draft.owner, draft.text, draft.type, draft.verificationMethod, draft.acceptanceCriteria]);
    const prior = accepted.get(id);
    accepted.set(id, prior ? combineDrafts(prior, draft) : draft);
  }
  return [...accepted.values(), ...partial];
}

const commonTerms = new Set('the shall and are for from that into its with when each after then before through which what where has have both use using used function utility utilities software'.split(' '));
const distinctTerms = text => new Set(semanticEvidenceTerms(text).filter(term => !commonTerms.has(term)));
const quantities = text => [...text.matchAll(/(?:^|[^\p{L}\p{N}])([+-]?\d+(?:\.\d+)?)/gu)]
  .map(match => match[1]).sort().join('|');

export function softwareDraftMergeProposals(drafts) {
  const byOwner = new Map();
  const proposals = [];
  for (const [index, draft] of drafts.entries()) {
    if (draft.derivationStatus === 'partial' || draft.basis === 'proposed') continue;
    const owner = JSON.stringify([draft.owner, draft.type]);
    if (!byOwner.has(owner)) byOwner.set(owner, new Map());
    const postings = byOwner.get(owner);
    const title = [...distinctTerms(draft.title)].sort().join(' ');
    const terms = distinctTerms(draft.text);
    const sourceIds = new Set(draft.sourceIds);
    const numbers = quantities(draft.text);
    const keys = [...terms].map(term => `term:${term}`).concat(
      title ? [`title:${title}`] : [], [...sourceIds].map(id => `source:${id}`));
    const candidates = new Set(keys.flatMap(key => postings.get(key) || []));
    const matches = [];
    for (const other of candidates) {
      if (other.numbers !== numbers) continue;
      const common = [...terms].filter(term => other.terms.has(term)).length;
      const overlap = common / (terms.size + other.terms.size - common);
      const sharedSource = [...sourceIds].some(id => other.sourceIds.has(id));
      const sameTitle = Boolean(title && title === other.title);
      if (draft.text === other.text || (common >= 3 && (overlap >= 0.46 || sameTitle || sharedSource))) {
        matches.push({ left: other.index, right: index, score: overlap + (sameTitle ? 1 : 0) });
      }
    }
    proposals.push(...matches.sort((a, b) => b.score - a.score).slice(0, 2));
    const entry = { index, text: draft.text, title, terms, sourceIds, numbers };
    for (const key of keys) {
      if (!postings.has(key)) postings.set(key, []);
      const matches = postings.get(key);
      if (matches.length < 32) matches.push(entry);
    }
  }
  return proposals.sort((a, b) => b.score - a.score).map((pair, index) => ({ ...pair, id: `D-${index + 1}` }));
}

export function applySoftwareDraftMerges(drafts, proposals, decisions) {
  const approved = new Map(decisions.map(({ id, keep }) => [id, keep]));
  const replacements = new Map(), removed = new Set();
  for (const { id, left, right } of proposals) {
    const choice = approved.get(id);
    if (!['left', 'right'].includes(choice)) continue;
    const keep = choice === 'left' ? left : right;
    const other = choice === 'left' ? right : left;
    if (removed.has(keep) || removed.has(other) || replacements.has(other)) continue;
    replacements.set(keep, combineDrafts(replacements.get(keep) || drafts[keep], drafts[other]));
    removed.add(other);
  }
  return drafts.flatMap((draft, index) => removed.has(index) ? [] : [replacements.get(index) || draft]);
}
