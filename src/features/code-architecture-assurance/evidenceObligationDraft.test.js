import { DERIVE_BY_KIND } from './artifactAI';
import { ARTIFACT_KINDS } from './artifactDefinitions';
import { loadArtifactRowsAsync, saveArtifactRowsAsync } from './artifactUtils';
import { createRequirementCheckpoint } from '../code-architecture-transfer/requirementCheckpoint';
import 'fake-indexeddb/auto';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import { serialize, deserialize } from 'v8';

jest.mock('../../components/backendConfig', () => ({ backendURL: 'https://synthetic.invalid', buildAIAuthOpts: () => ({ headers: {} }) }));

const deriveSoftwareRequirements = DERIVE_BY_KIND[ARTIFACT_KINDS.SOFTWARE];
const deriveSystemRequirements = DERIVE_BY_KIND[ARTIFACT_KINDS.SYSTEM];
const deriveSubsystemRequirements = DERIVE_BY_KIND[ARTIFACT_KINDS.SUBSYSTEM];
const deriveDesignElements = DERIVE_BY_KIND[ARTIFACT_KINDS.DESIGN];

const architecture = [
  { traceId: 'FD-RECEIVE', from: 'Intake', action: 'Receive records', to: 'Validator' },
  { traceId: 'FD-ARCHIVE', from: 'Archive', action: 'Store acknowledgements', to: 'Store' },
  { traceId: 'FD-REJECT', from: 'Intake', action: 'Reject invalid records', to: 'Sender' },
];
const constraint = 'In restricted mode the validator shall reject a record with a missing signature.';
const hazard = {
  id: 'synthetic-run', hazardMethod: 'Scenario-first STPA', updatedAt: '2026-01-01T00:00:00.000Z',
  summaryRows: [
    {
      'Trace ID': 'FD-REJECT', 'Architecture Row Ref': '1',
      'Function (From)': 'Intake', 'Control Action': 'Reject invalid records', 'Function (To)': 'Sender',
      'Derived Safety Constraint ID': 'DSC-001', 'Software Safety Requirement': constraint,
      'Safety Significant': 'No', 'Safety Classification': 'Mission/Reliability',
      'Hazard IDs': 'H-101', 'Verification ID': 'V-001', Verification: 'Inject an unsigned record in restricted mode.',
    },
    {
      'Architecture Row Ref': '1',
      'Derived Safety Constraint ID': 'DSC-002', 'Software Safety Requirement': 'An external client shall reject a missing acknowledgement.',
      'Safety Significant': 'Conditional', 'Safety Applicability': 'Conditional', 'Verification ID': 'V-002',
    },
  ],
};

function draft(sourceIds, text, extras = {}) {
  return {
    actor: 'Intake', text, trigger: '', applicability: '',
    verificationObjectives: ['Check the observable response.'], sourceIds, contextualArchitectureIds: [],
    rationale: 'The cited interfaces support this behavior.', reviewIssues: [], ...extras,
  };
}
const answer = payload => ({ ok: true, json: async () => ({ answer: JSON.stringify(payload) }) });
const request = options => JSON.parse(JSON.parse(options.body).messages[1].content);
const calls = () => global.fetch.mock.calls.map(([, options]) => request(options));

function softwareReply(payload, accepted = true) {
  if (payload.task.startsWith('review_')) {
    return answer({ reviews: payload.proposals.map(({ id }) => ({ id, accepted, reason: accepted ? 'Every trigger and response is retained.' : 'The outcomes are independently verifiable.' })) });
  }
  return answer({ obligations: [
    draft(['A-1', 'A-3', 'H-1'], 'The intake shall reject unsigned records received in restricted mode.'),
    draft(['A-1'], 'The intake shall return a receipt for each accepted record.'),
    draft(['A-2'], 'The archive shall retain acknowledgements.', { contextualArchitectureIds: ['A-1'] }),
  ] });
}

beforeAll(() => {
  Object.defineProperty(global, 'crypto', { value: webcrypto, configurable: true });
  global.TextEncoder = TextEncoder;
  global.structuredClone = value => deserialize(serialize(value));
});

beforeEach(() => {
  jest.spyOn(console, 'info').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  global.fetch = jest.fn(async (_url, options) => softwareReply(request(options)));
});
afterEach(() => jest.restoreAllMocks());

test('derives many-to-many obligations and preserves historical, contextual and conditional evidence', async () => {
  const rows = await deriveSoftwareRequirements({ cbaRows: architecture, hazardAnalysis: hazard });
  expect(calls()[0].sources.map(item => item.id)).toEqual(['A-1', 'A-3', 'H-1', 'A-2']);
  expect(calls()[0].sources.find(item => item.id === 'H-1').architectureId).toBe('A-3');
  expect(calls()[1].task).toBe('review_evidence_obligation_merges_v1');
  const merged = rows.find(row => row.engineeringObligation.mergeReview);
  expect(merged.sourceArchitectureRefs.map(ref => ref.traceId)).toEqual(['FD-RECEIVE', 'FD-REJECT']);
  expect(merged.obligationEvidence).toEqual(expect.arrayContaining([expect.objectContaining({
    type: 'hazard', sourceId: 'DSC-001', originalText: constraint, originalArchitectureRow: '1',
    verificationId: 'V-001', verificationText: 'Inject an unsigned record in restricted mode.', role: 'supports',
    classification: 'Mission/Reliability', hazardId: 'H-101', mappingBasis: 'stable-trace',
  })]));
  expect(rows.filter(row => row.obligationEvidence.some(link => link.sourceId === 'FD-RECEIVE' && link.role === 'supports'))).toHaveLength(2);
  const context = rows.find(row => row.requirementText.includes('retain acknowledgements'));
  expect(context.obligationEvidence).toEqual(expect.arrayContaining([expect.objectContaining({ sourceId: 'FD-RECEIVE', role: 'context' })]));
  const external = rows.find(row => row.requirementText.includes('external client'));
  expect(external.sourceArchitectureRefs).toEqual([]);
  expect(external.engineeringObligation.applicability).toBe('Conditional');
  expect(external.obligationEvidence[0].mappingBasis).toBe('unresolved');
  expect(rows.derivationReport).toMatchObject({ importedSafetyRows: 2, excludedSafetyRows: 0, unresolvedMappings: 1 });
});

test('retains original source drafts when an independent check rejects a merge', async () => {
  global.fetch.mockImplementation(async (_url, options) => softwareReply(request(options), false));
  const rows = await deriveSoftwareRequirements({ cbaRows: architecture, hazardAnalysis: hazard });
  expect(rows.some(row => row.requirementText.includes('received in restricted mode'))).toBe(false);
  const retained = rows.find(row => row.obligationEvidence.some(link => link.sourceId === 'DSC-001'));
  expect(retained.obligationEvidence[0]).toMatchObject({ originalText: constraint, verificationId: 'V-001' });
  expect(retained.derivationStatus).toBe('partial');
  expect(rows.flatMap(row => row.obligationEvidence.filter(link => link.role === 'supports').map(link => link.sourceId)))
    .toEqual(expect.arrayContaining(['FD-RECEIVE', 'FD-REJECT', 'FD-ARCHIVE', 'DSC-001', 'DSC-002']));
});

test('a contextual or invented identifier cannot satisfy coverage or be checkpointed', async () => {
  global.fetch.mockResolvedValue(answer({ obligations: [
    draft(['A-1', 'outside'], 'The intake shall publish records.', { contextualArchitectureIds: ['A-2'] }),
  ] }));
  const requestCheckpoint = jest.fn(async (_basis, generate, accept) => {
    const output = await generate();
    verdicts.push({ accepted: accept(output), subdivided: output?.subdivided === true });
    return output;
  });
  const verdicts = [];
  const rows = await deriveSoftwareRequirements({
    cbaRows: architecture.slice(0, 2),
    onProgress: Object.assign(jest.fn(), { requestCheckpoint }),
  });
  expect(rows).toHaveLength(2);
  expect(verdicts).toEqual([{ accepted: true, subdivided: true },
    { accepted: false, subdivided: false }, { accepted: false, subdivided: false }]);
  expect(rows.every(row => row.derivationStatus === 'partial')).toBe(true);
  expect(rows.flatMap(row => row.obligationEvidence.map(link => link.sourceId))).toEqual(['FD-RECEIVE', 'FD-ARCHIVE']);
});

test('preserves plural STPA citations as context without forcing a single software owner', async () => {
  const original = {
    ...hazard.summaryRows[0],
    'Trace ID': '',
    'Source Trace IDs': 'FD-RECEIVE; FD-REJECT',
    'Function (From) [Source]': 'Intake; Another function',
  };
  const unresolved = {
    ...original, 'Derived Safety Constraint ID': 'DSC-MISSING',
    'Source Trace IDs': 'FD-REJECT; stale-id',
  };
  global.fetch.mockImplementation(async (_url, options) => answerEachSource(request(options)));
  const rows = await deriveSoftwareRequirements({ cbaRows: architecture, hazardAnalysis: {...hazard, summaryRows: [original, unresolved]} });
  const matched = rows.find(row => row.obligationEvidence.some(link => link.sourceId === 'DSC-001'));
  expect(matched.derivationStatus).toBe('');
  expect(matched.sourceArchitectureRefs.map(({traceId, obligationRole}) => [traceId, obligationRole])).toEqual([
    ['FD-RECEIVE', 'context'], ['FD-REJECT', 'context'],
  ]);
  expect(matched.obligationEvidence).toEqual(expect.arrayContaining([expect.objectContaining({
    sourceId: 'DSC-001', mappingBasis: 'source-traces', originalText: constraint,
    verificationText: original.Verification,
  })]));
  const retained = rows.find(row => row.obligationEvidence.some(link => link.sourceId === 'DSC-MISSING'));
  expect(retained.derivationStatus).toBe('partial');
  expect(retained.sourceArchitectureRefs.map(ref => ref.traceId)).toEqual(['FD-REJECT']);
  expect(calls()[0].sources.find(source => source.sourceId === 'DSC-001').citedInterfaces).toHaveLength(2);
});

test('retries only missing software sources and reuses the validated work on resume', async () => {
  const checkpoint = createRequirementCheckpoint('synthetic-missing-coverage', 'repo', ARTIFACT_KINDS.SOFTWARE);
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    return answerEachSource(payload.sources.length === 3
      ? {...payload, sources: payload.sources.filter(source => source.id === 'A-3')} : payload);
  });
  const args = {cbaRows: architecture, onProgress: Object.assign(jest.fn(), {requestCheckpoint: checkpoint})};
  const first = await deriveSoftwareRequirements(args);
  expect(calls().map(payload => payload.sources.map(source => source.id))).toEqual([['A-1', 'A-3', 'A-2'], ['A-1', 'A-2']]);
  expect(first.derivationReport).toMatchObject({failedBatches: 0, partialRows: 0});
  expect(new Set(first.map(row => row.sourceTraceId))).toEqual(new Set(architecture.map(row => row.traceId)));
  global.fetch.mockClear();
  const resumed = await deriveSoftwareRequirements(args);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(resumed.map(row => row.engineeringObligation.identity)).toEqual(first.map(row => row.engineeringObligation.identity));
});

test('redrafts unconfirmed merges as separate software obligations', async () => {
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    if (payload.proposals) return {ok:false,status:400,text:async ()=>'Synthetic merge check failure'};
    if (payload.separateSources) return answerEachSource(payload);
    return answer({obligations:[draft(['A-1','A-2'], 'The intake shall handle records.', {
      reviewIssues: ['The source records describe different interface outcomes.'],
    })]});
  });
  const rows = await deriveSoftwareRequirements({cbaRows: architecture.slice(0,2)});
  expect(calls().at(-1).separateSources).toBe(true);
  expect(rows.derivationReport).toMatchObject({failedBatches: 0, partialRows: 0});
  expect(rows.map(row => row.sourceTraceId)).toEqual(['FD-RECEIVE','FD-ARCHIVE']);
  expect(rows.every(row => row.requirementText !== 'The intake shall handle records.')).toBe(true);
});

test('validated generation and merge review resume through IndexedDB and saved rows retain source metadata', async () => {
  const onProgress = Object.assign(jest.fn(), {
    requestCheckpoint: createRequirementCheckpoint('pilot-checkpoint', 'repo', ARTIFACT_KINDS.SOFTWARE),
  });
  const args = { cbaRows: architecture, hazardAnalysis: hazard, projectName: 'Synthetic namespace', onProgress };
  const first = await deriveSoftwareRequirements(args);
  expect(global.fetch).toHaveBeenCalledTimes(2);
  global.fetch.mockClear();
  const next = await deriveSoftwareRequirements(args);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(next.map(row => row.engineeringObligation.identity)).toEqual(first.map(row => row.engineeringObligation.identity));
  await saveArtifactRowsAsync(ARTIFACT_KINDS.SOFTWARE, 'pilot-checkpoint', 'repo', first);
  const restored = await loadArtifactRowsAsync(ARTIFACT_KINDS.SOFTWARE, 'pilot-checkpoint', 'repo');
  expect(restored.map(row => row.obligationEvidence)).toEqual(first.map(row => row.obligationEvidence));
});

test('all downstream stages preserve full hazard records and permit multiple independent obligations per parent', async () => {
  const software = await deriveSoftwareRequirements({ cbaRows: architecture, hazardAnalysis: hazard });
  const safety = software.find(row => row.obligationEvidence.some(link => link.sourceId === 'DSC-001'));
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    return answer({ obligations: payload.sources.flatMap(source => [
      draft([source.id], payload.artifact === 'design' ? `The Intake component checks the signature for ${source.sourceId}.` : `The intake shall check the signature for ${source.sourceId}.`),
      draft([source.id], payload.artifact === 'design' ? `The Intake component emits a rejection record for ${source.sourceId}.` : `The intake shall emit a rejection record for ${source.sourceId}.`),
    ]) });
  });
  const system = await deriveSystemRequirements({ softwareRequirements: [safety] });
  const subsystem = await deriveSubsystemRequirements({ systemRequirements: system });
  const design = await deriveDesignElements({ subsystemRequirements: subsystem });
  expect([system.length, subsystem.length, design.length]).toEqual([2, 4, 8]);
  expect(system.every(row => row.parentSwRequirement === safety.id)).toBe(true);
  expect(design.every(row => row.obligationEvidence.some(link => link.sourceId === 'DSC-001' && link.originalText === constraint))).toBe(true);
  expect(calls().slice(2).every(payload => !Object.hasOwn(payload, 'targetRowCount'))).toBe(true);
});

test('the same obligation proposed in separate requests is reconciled through original-source review', async () => {
  const cbaRows = Array.from({ length: 31 }, (_, index) => ({
    traceId: `FD-${index}`, from: 'Shared intake', action: `Accept sample ${index}`, to: 'Monitor',
  }));
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    if (payload.task.startsWith('review_')) return answer({ reviews: payload.proposals.map(({ id }) => ({ id, accepted: true, reason: 'All input versions use the same acceptance check.' })) });
    return answer({ obligations: payload.sources.map(({ id }) => draft([id], 'The intake shall accept valid samples.')) });
  });
  const rows = await deriveSoftwareRequirements({ cbaRows });
  expect(calls().map(payload => payload.rowCount)).toEqual([30, 1, 1]);
  expect(rows).toHaveLength(1);
  expect(rows[0].obligationEvidence).toHaveLength(31);
});

test('a same-scope architecture merge can finish in the standard derivation request', async () => {
  global.fetch.mockResolvedValue(answer({ obligations: [
    draft(['A-1', 'A-2'], 'The intake shall reject unsigned records before returning a response.'),
  ] }));
  const rows = await deriveSoftwareRequirements({ cbaRows: [architecture[0], architecture[2]] });
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(rows).toHaveLength(1);
  expect(rows[0].sourceArchitectureRefs.map(ref => ref.traceId)).toEqual(['FD-RECEIVE', 'FD-REJECT']);
});

function answerEachSource(payload) {
  return answer({ obligations: payload.sources.map(source => draft([source.id], payload.artifact === 'design'
    ? `The monitor handles ${source.sourceId}.` : `The monitor shall handle ${source.sourceId}.`)) });
}

test.each([
  ['software requirements', deriveSoftwareRequirements, 'cbaRows', null],
  ['system requirements', deriveSystemRequirements, 'softwareRequirements', 'parentSwRequirement'],
  ['subsystem requirements', deriveSubsystemRequirements, 'systemRequirements', 'parentSystemRequirement'],
  ['design', deriveDesignElements, 'subsystemRequirements', 'parentRequirement'],
])('%s sends 12 identical evidence families from 48 source rows in one request and retains all links', async (_artifact, derive, inputKey, parentField) => {
  const source = Array.from({ length: 48 }, (_, index) => {
    const family = index % 12;
    if (parentField) return { id: `SRC-${index}`, allocatedArchitecture: 'Monitor', requirementText: `The monitor shall handle channel ${family}.` };
    return {
      traceId: `SRC-${index}`, canonicalRelationshipId: `Interface-${family}`,
      from: 'Monitor', action: `Handle channel ${family}`, to: 'Receiver',
      sourceType: 'github', evidenceVersion: 1, snapshotId: 'synthetic-snapshot',
    };
  });
  global.fetch.mockImplementation(async (_url, options) => answerEachSource(request(options)));
  const rows = await derive({ [inputKey]: source });
  expect(calls().map(payload => payload.rowCount)).toEqual([12]);
  expect(rows).toHaveLength(12);
  const linked = rows.flatMap(row => parentField ? row[parentField].split(', ') : row.sourceArchitectureRefs.map(ref => ref.traceId));
  expect(new Set(linked)).toEqual(new Set(source.map(row => row.id || row.traceId)));
});

test('different limits, verification and safety obligations stay separate even with similar wording', async () => {
  const base = { allocatedArchitecture: 'Monitor', requirementText: 'The monitor shall reject records older than 5 seconds.' };
  const softwareRequirements = [
    { ...base, id: 'SRC-1', verificationMethod: 'Test' },
    { ...base, id: 'SRC-2', verificationMethod: 'Inspection' },
    { ...base, id: 'SRC-3', verificationMethod: 'Test', requirementText: base.requirementText.replace('5', '8') },
    { ...base, id: 'SRC-4', verificationMethod: 'Test', linkedHazards: 'H-1' },
  ];
  global.fetch.mockImplementation(async (_url, options) => answerEachSource(request(options)));
  const rows = await deriveSystemRequirements({ softwareRequirements });
  expect(calls()[0].sources.map(source => source.sourceId)).toEqual(softwareRequirements.map(row => row.id));
  expect(rows).toHaveLength(4);
});

test('related capabilities share a batch even when the saved source rows alternate', async () => {
  const cbaRows = Array.from({ length: 18 }, (_, index) => ({
    traceId: `FD-${index}`, from: `Caller ${index}`, to: 'Receiver',
    action: `${index % 2 ? 'Store outbound receipt' : 'Validate inbound record'} ${index}`,
  }));
  global.fetch.mockImplementation(async (_url, options) => answerEachSource(request(options)));
  const rows = await deriveSoftwareRequirements({ cbaRows });
  expect(calls()[0].sources.slice(0, 9).every(source => source.action.startsWith('Validate inbound'))).toBe(true);
  expect(rows).toHaveLength(18);
});

test('an applicable STPA obligation stays with its architecture evidence at the request boundary', async () => {
  const cbaRows = Array.from({ length: 30 }, (_, index) => ({
    traceId: `FD-${index}`, from: `Caller ${index}`, to: 'Receiver', action: `Action ${index}`,
  }));
  const hazardAnalysis = { ...hazard, summaryRows: [{ ...hazard.summaryRows[0],
    'Trace ID': 'FD-29', 'Function (From)': 'Caller 29', 'Control Action': 'Action 29', 'Function (To)': 'Receiver',
  }] };
  global.fetch.mockImplementation(async (_url, options) => answerEachSource(request(options)));
  await deriveSoftwareRequirements({ cbaRows, hazardAnalysis });
  expect(calls().map(payload => payload.rowCount)).toEqual([29, 2]);
  expect(calls()[1].sources.map(source => source.id)).toEqual(['A-30', 'H-1']);
});

test('resumes a subdivided request from its unfinished branch without resending the parent', async () => {
  const cbaRows = Array.from({ length: 24 }, (_, index) => ({
    traceId: `FD-${index}`, from: 'Monitor', to: 'Receiver', action: `Check channel ${index}`,
  }));
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    if (payload.rowCount === 24) return { ok: true, json: async () => ({ choices: [{ finish_reason: 'length' }] }) };
    return answerEachSource(payload);
  });
  const controller = new AbortController();
  const checkpoint = createRequirementCheckpoint('synthetic-subdivision', 'repo', ARTIFACT_KINDS.SOFTWARE);
  const interrupt = async (basis, generate, accept) => {
    const response = await checkpoint(basis, generate, accept);
    if (basis.payload.rowEnd === 12) controller.abort();
    return response;
  };
  const progress = properties => Object.assign(jest.fn(), properties);
  await expect(deriveSoftwareRequirements({
    cbaRows, onProgress: progress({ signal: controller.signal, requestCheckpoint: interrupt }),
  })).rejects.toMatchObject({ name: 'AbortError' });
  expect(calls().map(payload => payload.rowCount)).toEqual([24, 12]);

  global.fetch.mockClear();
  const rows = await deriveSoftwareRequirements({ cbaRows, onProgress: progress({ requestCheckpoint: checkpoint }) });
  expect(calls().map(payload => [payload.rowStart, payload.rowCount])).toEqual([[13, 12]]);
  expect(rows.map(row => row.obligationEvidence[0].sourceId)).toEqual(cbaRows.map(row => row.traceId));
});

test('system derivation completes 195 parents with an explicit output budget and no generated rationale', async () => {
  const softwareRequirements = Array.from({ length: 195 }, (_, index) => ({
    id: `SW-${index + 1}`,
    requirementText: `The monitor shall reject stale observations on channel ${index + 1}.`,
    ...(index < 54 ? {
      linkedHazards: `HZ-${index + 1}`,
      obligationEvidence: [{
        type: 'hazard', role: 'supports', sourceId: `DSC-${index + 1}`,
        originalText: `The monitor shall prevent stale observations from reaching channel ${index + 1}.`,
        verificationText: `Inject a stale observation on channel ${index + 1}.`,
      }],
    } : {}),
  }));
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    const { max_tokens: maxTokens } = JSON.parse(options.body);
    // Reproduce a provider returning an output-limit finish at its default budget.
    if (!maxTokens) return { ok: true, json: async () => ({ choices: [{ finish_reason: 'length' }] }) };
    expect(payload.rowCount).toBeLessThanOrEqual(12);
    expect(payload.schema.obligations[0]).not.toHaveProperty('rationale');
    expect(payload.schema.obligations[0]).not.toHaveProperty('contextualArchitectureIds');
    return answer({ obligations: payload.sources.map((source) => ({
      actor: 'System', text: `The system shall report stale observations on the interface allocated to ${source.sourceId}.`,
      trigger: '', applicability: '', sourceIds: [source.id], reviewIssues: [],
      verificationObjectives: ['Inject a stale observation and observe the interface response.'],
    })) });
  });
  const rows = await deriveSystemRequirements({ softwareRequirements });
  expect(rows.derivationReport).toMatchObject({ failedBatches: 0, partialRows: 0, fallbackRows: 0 });
  expect(global.fetch).toHaveBeenCalledTimes(17);
  expect(rows).toHaveLength(195);
  expect(new Set(rows.map(row => row.parentSwRequirement))).toEqual(new Set(softwareRequirements.map(row => row.id)));
  expect(rows.filter(row => row.obligationEvidence.some(link => link.type === 'hazard'))).toHaveLength(54);
  expect(rows.every(row => row.rationale === '')).toBe(true);
});

test('system validation isolates an incomplete parent in a two-source response', async () => {
  const softwareRequirements = [
    { id: 'SW-A', requirementText: 'The intake shall reject stale observations.' },
    { id: 'SW-B', requirementText: 'The intake shall emit an alarm for stale observations.', linkedHazards: 'HZ-B' },
  ];
  global.fetch.mockImplementation(async (_url, options) => {
    const { sources } = request(options);
    return answer({ obligations: sources.map(source =>
      draft([source.id], 'The system shall discard stale observations.', {
        verificationObjectives: source.sourceId === 'SW-A' ? ['Submit a stale observation and verify that it is discarded.'] : [],
      })) });
  });
  const rows = await deriveSystemRequirements({ softwareRequirements });
  expect(calls().map(payload => payload.rowCount)).toEqual([2, 1, 1]);
  expect(rows[0]).toMatchObject({ parentSwRequirement: 'SW-A', derivationStatus: '', rationale: '' });
  expect(rows[1]).toMatchObject({
    parentSwRequirement: 'SW-B', derivationStatus: 'partial', linkedHazards: 'HZ-B',
    requirementText: softwareRequirements[1].requirementText, rationale: '',
    engineeringObligation: { reviewIssues: ['A draft was missing an observable verification objective.'] },
  });
  expect(rows.derivationReport).toMatchObject({ failedBatches: 1, partialRows: 1 });
  expect(rows.derivationReport.failures[0]).toContain('missing an observable verification objective');
});
