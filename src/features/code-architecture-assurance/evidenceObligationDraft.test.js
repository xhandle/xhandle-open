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
  { traceId: 'FD-RECEIVE', from: 'Intake', action: 'Receive records', to: 'Validator', fromNodeId: 'intake',
    fromDetails: 'Receives records and keeps the last result.', architecture: { subsystem: 'Records', csci: 'Intake' } },
  { traceId: 'FD-ARCHIVE', from: 'Archive', action: 'Store acknowledgements', to: 'Store',
    fromDetails: 'Stores acknowledgements and maintains the archive.', architecture: { subsystem: 'Records', csci: 'Archive' } },
  { traceId: 'FD-REJECT', from: 'Intake', action: 'Reject invalid records', to: 'Sender', fromNodeId: 'intake',
    fromDetails: 'Receives records and keeps the last result.', architecture: { subsystem: 'Records', csci: 'Intake' } },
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
function catalogDraft(owner, sourceIds, text, extras = {}) {
  return { owner, sourceIds, text, type: 'Functional', basis: 'interaction', title: 'Observable behavior',
    verificationMethod: 'Test', acceptanceCriteria: 'Check the observable response.', rationale: '', openItems: '', ...extras };
}
const answer = payload => ({ ok: true, json: async () => ({ answer: JSON.stringify(payload) }) });
const request = options => JSON.parse(JSON.parse(options.body).messages[1].content);
const calls = () => global.fetch.mock.calls.map(([, options]) => request(options));

beforeAll(() => {
  Object.defineProperty(global, 'crypto', { value: webcrypto, configurable: true });
  global.TextEncoder = TextEncoder;
  global.structuredClone = value => deserialize(serialize(value));
});

beforeEach(() => {
  jest.spyOn(console, 'info').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  global.fetch = jest.fn(async (_url, options) => answerEachSource(request(options)));
});
afterEach(() => jest.restoreAllMocks());

test('drafts from a complete compact catalog and transfers the completed safety wording unchanged', async () => {
  const rows = await deriveSoftwareRequirements({ cbaRows: architecture, hazardAnalysis: hazard });
  expect(calls()).toHaveLength(1);
  expect(calls()[0].sources.map(item => item.id)).toEqual(['A-1', 'A-3', 'A-2']);
  expect(calls()[0].functions.filter(fn => fn.owner).map(fn => fn.name)).toEqual(['Intake', 'Archive']);
  expect(calls()[0].sources.find(item => item.id === 'A-1').from).toBe(calls()[0].sources.find(item => item.id === 'A-3').from);
  expect(calls()[0].sources.find(item => item.id === 'A-3').savedSafetyConstraints).toEqual([constraint]);
  const safety = rows.find(row => row.hazardSummaryRef === 'HZ-001');
  expect(safety).toMatchObject({
    id: 'SWR-SAFE-001', requirementText: constraint, source: 'hazard-derived', csciMapping: 'Records / Intake', derivationStatus: '',
  });
  expect(safety.obligationEvidence).toEqual(expect.arrayContaining([expect.objectContaining({
    type: 'hazard', sourceId: 'DSC-001', originalText: constraint, originalArchitectureRow: '1',
    verificationId: 'V-001', verificationText: 'Inject an unsigned record in restricted mode.', role: 'supports',
    classification: 'Mission/Reliability', hazardId: 'H-101', mappingBasis: 'stable-trace',
  })]));
  const external = rows.find(row => row.requirementText.includes('external client'));
  expect(external.sourceArchitectureRefs).toEqual([]);
  expect(external).toMatchObject({ csciMapping: 'Unallocated', derivationStatus: 'partial' });
  expect(external.engineeringObligation.applicability).toBe('Conditional');
  expect(external.obligationEvidence[0].mappingBasis).toBe('unresolved');
  expect(rows.derivationReport).toMatchObject({ importedSafetyRows: 2, excludedSafetyRows: 0, unresolvedMappings: 1 });
});

test('explicit external, hardware and system-only constraints stay in hazard analysis', async () => {
  const hazardAnalysis = { ...hazard, summaryRows: [
    hazard.summaryRows[0],
    { ...hazard.summaryRows[1], 'Proposed Allocation': 'External client' },
    { ...hazard.summaryRows[0], 'Derived Safety Constraint ID': 'DSC-HARDWARE', 'Proposed Allocation': 'Hardware' },
    { ...hazard.summaryRows[0], 'Derived Safety Constraint ID': 'DSC-SYSTEM', 'Software Safety Requirement': '',
      'System Requirement': 'The system shall provide a record acceptance indication.' },
  ] };
  const rows = await deriveSoftwareRequirements({ cbaRows: architecture, hazardAnalysis });
  const imported = rows.filter(row => row.source === 'hazard-derived');
  expect(imported.map(row => row.requirementText)).toEqual([constraint]);
  expect(rows.derivationReport).toMatchObject({ importedSafetyRows: 1, excludedSafetyRows: 3, missingRequirementRows: 0 });
});

test('allocates saved software deviations to one evidenced CSCI and leaves cross-component and boundary constraints open', async () => {
  const finding = { ...hazard.summaryRows[0], 'Analysis Level': 'Software deviation', 'Proposed Allocation': 'Record filtering service' };
  const rows = await deriveSoftwareRequirements({ cbaRows: architecture, hazardAnalysis: {
    ...hazard, summaryRows: [
      finding,
      { ...finding, 'Derived Safety Constraint ID': 'DSC-CROSS', 'Trace ID': '', 'Source Trace IDs': 'FD-REJECT; FD-ARCHIVE' },
      { ...finding, 'Derived Safety Constraint ID': 'DSC-NAMED', 'Trace ID': '', 'Source Trace IDs': 'FD-REJECT; FD-ARCHIVE',
        'Proposed Allocation': 'Archive' },
      { ...finding, 'Derived Safety Constraint ID': 'DSC-BOUNDARY', 'Analysis Level': 'System control action',
        'Proposed Allocation': 'Intake', 'CSCI Mapping': 'Records / Intake' },
    ],
  } });
  const safety = rows.filter(row => row.source === 'hazard-derived');
  expect(safety.map(row => row.csciMapping)).toEqual(['Records / Intake', 'Unallocated', 'Records / Archive', 'Unallocated']);
  expect(safety.map(row => row.requirementText)).toEqual([constraint, constraint, constraint, constraint]);
  expect(safety[3].engineeringObligation.reviewIssues).toContain('The hazard analysis assigns this constraint at the system boundary.');
});

test('transfers one shared safety requirement to both selected owners and ignores supporting CSCIs', async () => {
  const input = architecture.map(row => row.traceId === 'FD-RECEIVE'
    ? { ...row, toArchitecture: { subsystem: 'Records', csci: 'Validation' } } : row);
  const owners = [{ traceId: 'FD-RECEIVE', side: 'from' }, { traceId: 'FD-RECEIVE', side: 'to' }];
  const finding = {
    ...hazard.summaryRows[0], 'Analysis Level': 'Software deviation', 'Trace ID': '',
    'Source Trace IDs': 'FD-RECEIVE; FD-ARCHIVE', 'Proposed Allocation': 'Intake and Validator',
    'Responsible Endpoint References': JSON.stringify(owners),
  };
  const rows = await deriveSoftwareRequirements({ cbaRows: input, hazardAnalysis: {
    ...hazard, summaryRows: [
      finding,
      { ...finding, 'Derived Safety Constraint ID': 'DSC-UNCITED',
        'Responsible Endpoint References': JSON.stringify([...owners, { traceId: 'FD-REJECT', side: 'from' }]) },
      { ...finding, 'Derived Safety Constraint ID': 'DSC-BOUNDARY', 'Analysis Level': 'System control action' },
    ],
  } });
  const safety = rows.filter(row => row.source === 'hazard-derived');
  expect(safety.map(row => row.requirementText)).toEqual([constraint, constraint, constraint]);
  expect(safety.map(row => row.csciMapping)).toEqual(['Records / Intake; Records / Validation', 'Unallocated', 'Unallocated']);
  expect(safety[0].sourceArchitectureRefs.map(ref => ref.traceId)).toEqual(['FD-RECEIVE', 'FD-ARCHIVE']);
});

test('invented exchange IDs cannot satisfy coverage or be checkpointed', async () => {
  global.fetch.mockResolvedValue(answer({ obligations: [
    catalogDraft('F-1', ['A-1', 'outside'], 'The intake shall publish records.'),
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
  expect(verdicts[0]).toEqual({ accepted: true, subdivided: true });
  expect(verdicts.filter(result => !result.accepted)).toHaveLength(4);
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
  const explicitlyAllocated = {
    ...original, 'Derived Safety Constraint ID': 'DSC-BOUNDARY',
    'Source Trace IDs': 'FD-RECEIVE; FD-ARCHIVE', 'Proposed Allocation': 'Archive',
  };
  global.fetch.mockImplementation(async (_url, options) => answerEachSource(request(options)));
  const rows = await deriveSoftwareRequirements({
    cbaRows: architecture, hazardAnalysis: {...hazard, summaryRows: [original, unresolved, explicitlyAllocated]},
  });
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
  const allocated = rows.find(row => row.hazardSummaryRef === 'HZ-003');
  expect(allocated).toMatchObject({ csciMapping: 'Records / Archive', requirementText: constraint });
  expect(allocated.sourceArchitectureRefs.map(ref => ref.traceId)).toEqual(['FD-RECEIVE', 'FD-ARCHIVE']);
  expect(calls()[0].sources.every(source => source.id.startsWith('A-'))).toBe(true);
});

test('retries only missing software sources and reuses the validated work on resume', async () => {
  const checkpoint = createRequirementCheckpoint('synthetic-missing-coverage', 'repo', ARTIFACT_KINDS.SOFTWARE);
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    return answerEachSource(payload.targets.length === 5
      ? {...payload, targets: ['A-3']} : payload);
  });
  const args = {cbaRows: architecture, onProgress: Object.assign(jest.fn(), {requestCheckpoint: checkpoint})};
  const first = await deriveSoftwareRequirements(args);
  expect(calls().map(payload => payload.targets)).toEqual([['F-1', 'A-1', 'A-3', 'F-2', 'A-2'], ['A-1', 'F-2', 'A-2']]);
  expect(first.derivationReport).toMatchObject({failedBatches: 0, partialRows: 0});
  expect(new Set(first.map(row => row.sourceTraceId))).toEqual(new Set(architecture.map(row => row.traceId)));
  global.fetch.mockClear();
  const resumed = await deriveSoftwareRequirements(args);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(resumed.map(row => row.engineeringObligation.identity)).toEqual(first.map(row => row.engineeringObligation.identity));
});

test('several exchanges can support one shared contract with a locally assigned CSCI', async () => {
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    const intake = payload.functions.find(fn => fn.name === 'Intake');
    const archive = payload.functions.find(fn => fn.name === 'Archive');
    return answer({obligations:[
      catalogDraft(intake.id, ['A-1','A-3'], 'The intake shall return the record decision through its input interface.'),
      catalogDraft(archive.id, ['A-2'], 'The archive shall retain the acknowledgement.'),
      catalogDraft(intake.id, [], 'The intake shall keep the last result.', { basis: 'description' }),
    ]});
  });
  const rows = await deriveSoftwareRequirements({cbaRows: architecture});
  expect(calls()).toHaveLength(1);
  expect(rows.derivationReport).toMatchObject({failedBatches: 0, partialRows: 0});
  expect(rows).toHaveLength(3);
  expect(rows[0]).toMatchObject({ allocatedFunctionId: 'intake', csciMapping: 'Records / Intake' });
  expect(rows[0].obligationEvidence.filter(link => link.role === 'supports').map(link => link.sourceId)).toEqual(['FD-RECEIVE', 'FD-REJECT']);
  expect(rows[2].obligationEvidence).toContainEqual(expect.objectContaining({ type: 'architecture-function', sourceId: 'intake', role: 'supports' }));
});

test('a receiving function owns its requirements using the saved receiver allocation', async () => {
  const cbaRows = [{
    ...architecture[0], toNodeId: 'validator', toArchitecture: { subsystem: 'Records', csci: 'Validation' },
  }];
  global.fetch.mockImplementation(async (_url, options) => {
    const { sources: [exchange] } = request(options);
    return answer({ obligations: [
      catalogDraft(exchange.from, [], 'The intake shall keep the last result.', { basis: 'description' }),
      catalogDraft(exchange.to, [exchange.id], 'The validator shall check received records.', { csci: 'Ignored model label' }),
    ] });
  });
  const rows = await deriveSoftwareRequirements({ cbaRows });
  expect(calls()).toHaveLength(1);
  expect(rows).toHaveLength(2);
  expect(rows[1]).toMatchObject({ derivedFromFunction: 'Validator', allocatedFunctionId: 'validator', csciMapping: 'Records / Validation' });
});

test('publishes saved function names wherever the model used compact function labels', async () => {
  global.fetch.mockImplementation(async (_url, options) => {
    const { sources: [exchange] } = request(options);
    return answer({ obligations: [catalogDraft(exchange.from, [exchange.id], `${exchange.from} shall accept records from ${exchange.to}.`, {
      title: `The ${exchange.from} function accepts records`,
      acceptanceCriteria: `Send a record to ${exchange.from}. ${exchange.from} accepts the record.`,
      openItems: `Confirm the interface of ${exchange.to}.`,
    })] });
  });
  const [row] = await deriveSoftwareRequirements({ cbaRows: [architecture[0]] });
  expect(calls()).toHaveLength(1);
  expect(row).toMatchObject({
    title: 'The Intake function accepts records',
    requirementText: 'The Intake function shall accept records from the Validator function.',
    linkedVerification: 'Send a record to the Intake function. The Intake function accepts the record.',
  });
  expect(row.engineeringObligation.reviewIssues).toEqual(['Confirm the interface of the Validator function.']);
});

test.each([true, false])('preserves supporting exchanges and distinct conditions when duplicate review is valid=%s', async valid => {
  const cbaRows = ['Warn on mismatch', 'Report token mismatch', 'Warn in active mode', 'Warn in standby mode']
    .map((action, index) => ({ ...architecture[0], action, traceId: `FD-WARN-${index}` }));
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    if (payload.pairs) return answer({
      decisions: valid ? payload.pairs.map(({ id, left, right }) => ({
        id, keep: [left, right].every(item => item.title === 'Token count mismatch') ? 'right' : 'separate',
      })) : [{ id: 'unknown-pair', keep: 'right' }],
    });
    const [mismatch, repeat, active, standby] = payload.sources;
    return answer({ obligations: [
      catalogDraft(mismatch.from, [mismatch.id], 'The intake shall log a warning when the received token count differs from the expected count.',
        { title: 'Token count mismatch', acceptanceCriteria: 'Verify the warning for a short input.' }),
      catalogDraft(repeat.from, [repeat.id], 'The intake shall emit a warning diagnostic when the received token count differs from the expected count.',
        { title: 'Token count mismatch', acceptanceCriteria: 'Verify that a matching input produces no warning.' }),
      catalogDraft(active.from, [active.id], 'The intake shall log a warning for invalid records received in active mode.', { title: 'Invalid records' }),
      catalogDraft(standby.from, [standby.id], 'The intake shall log a warning for invalid records received in standby mode.', { title: 'Invalid records' }),
    ] });
  });
  const rows = await deriveSoftwareRequirements({ cbaRows });
  expect(calls().map(payload => payload.task)).toEqual([
    'derive_software_requirements_from_catalog_v1', 'review_software_requirement_duplicates_v1',
  ]);
  expect(rows).toHaveLength(valid ? 3 : 4);
  expect(rows.derivationReport.failedBatches).toBe(0);
  expect(new Set(rows.flatMap(row => row.obligationEvidence.filter(link => link.role === 'supports').map(link => link.sourceId))))
    .toEqual(new Set(cbaRows.map(row => row.traceId)));
  if (!valid) return;
  const merged = rows.find(row => row.title === 'Token count mismatch');
  expect(merged.requirementText).toContain('emit a warning diagnostic');
  expect(merged.linkedVerification.split('\n')).toEqual([
    'Verify that a matching input produces no warning.', 'Verify the warning for a short input.',
  ]);
  expect(merged.obligationEvidence.filter(link => link.role === 'supports').map(link => link.sourceId).sort())
    .toEqual(['FD-WARN-0', 'FD-WARN-1']);
  expect(rows.filter(row => row.title === 'Invalid records').map(row => row.requirementText)).toEqual([
    'The intake shall log a warning for invalid records received in active mode.',
    'The intake shall log a warning for invalid records received in standby mode.',
  ]);
});

test('validated architecture drafting resumes through IndexedDB and saved rows retain source metadata', async () => {
  const onProgress = Object.assign(jest.fn(), {
    requestCheckpoint: createRequirementCheckpoint('pilot-checkpoint', 'repo', ARTIFACT_KINDS.SOFTWARE),
  });
  const args = { cbaRows: architecture, hazardAnalysis: hazard, projectName: 'Synthetic namespace', onProgress };
  const first = await deriveSoftwareRequirements(args);
  expect(global.fetch).toHaveBeenCalledTimes(1);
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
  expect(calls().every(payload => !Object.hasOwn(payload, 'targetRowCount'))).toBe(true);
});

test('drafts 13 internal functions, six external endpoints and 54 exchanges in one catalog request', async () => {
  const cbaRows = Array.from({ length: 54 }, (_, index) => {
    const owner = index % 13;
    const target = (index + 1) % 6;
    const allocation = { subsystem: 'Sampling', csci: `Intake ${owner}` };
    return {
      traceId: `FD-${index}`, fromNodeId: `sender-${owner}`, toNodeId: `endpoint-${target}`,
      from: `Intake ${owner}`, fromDetails: 'Accepts observations and emits the selected sample.',
      action: `Publish sample ${index}`, to: `External receiver ${target}`,
      architecture: allocation, fromArchitecture: allocation,
      toArchitecture: { subsystem: 'External', csci: 'External Interfaces' },
      functionalModel: { kind: 'data', sourceTraceIds: [`call-${index}`], sourceRowRefs: [index + 1] },
    };
  });
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    return answer({ obligations: payload.functions.filter(fn => fn.owner).map(fn => catalogDraft(
      fn.id, payload.sources.filter(source => source.from === fn.id).map(source => source.id),
      `The ${fn.name} shall publish the selected sample.`,
    )) });
  });
  const rows = await deriveSoftwareRequirements({ cbaRows });
  expect(calls().map(payload => [payload.rowCount, payload.functions.length, payload.sources.length])).toEqual([[67, 19, 54]]);
  expect(rows).toHaveLength(13);
  const sources = rows.flatMap(row => row.obligationEvidence.filter(link => link.role === 'supports').map(link => link.sourceId));
  expect(new Set(sources)).toEqual(new Set(cbaRows.map(row => row.traceId)));
  expect(rows.every(row => row.csciMapping === `Sampling / ${row.derivedFromFunction}`)).toBe(true);
});

function answerEachSource(payload) {
  if (payload.targets) return answer({ obligations: payload.targets
    .filter(id => id.startsWith('A-'))
    .map(id => catalogDraft(payload.sources.find(source => source.id === id).from, [id], `The monitor shall handle ${id}.`)) });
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
  expect(calls().map(payload => payload.rowCount)).toEqual([parentField ? 12 : 13]);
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

test('large catalogs use bounded requests and cover every exchange', async () => {
  const cbaRows = Array.from({ length: 100 }, (_, index) => ({
    traceId: `FD-${index}`, from: `Caller ${index}`, to: 'Receiver',
    action: `${index % 2 ? 'Store outbound receipt' : 'Validate inbound record'} ${index}`,
  }));
  global.fetch.mockImplementation(async (_url, options) => answerEachSource(request(options)));
  const rows = await deriveSoftwareRequirements({ cbaRows });
  expect(calls().length).toBeGreaterThan(1);
  expect(calls().every(payload => payload.targets.length <= 72)).toBe(true);
  expect(rows).toHaveLength(100);
});

test('safety context stays with its architecture source at a request boundary', async () => {
  const cbaRows = Array.from({ length: 30 }, (_, index) => ({
    traceId: `FD-${index}`, from: `Caller ${index}`, to: 'Receiver', action: `Action ${index}`,
    architecture: { subsystem: 'Records', csci: 'Intake' },
  }));
  const hazardAnalysis = { ...hazard, summaryRows: [{ ...hazard.summaryRows[0],
    'Trace ID': 'FD-29', 'Function (From)': 'Caller 29', 'Control Action': 'Action 29', 'Function (To)': 'Receiver',
  }] };
  global.fetch.mockImplementation(async (_url, options) => answerEachSource(request(options)));
  await deriveSoftwareRequirements({ cbaRows, hazardAnalysis });
  expect(calls().map(payload => payload.rowCount)).toEqual([60]);
  expect(calls()[0].sources.at(-1)).toMatchObject({ id: 'A-30', savedSafetyConstraints: [constraint] });
});

test('resumes a subdivided request from its unfinished branch without resending the parent', async () => {
  const cbaRows = Array.from({ length: 14 }, (_, index) => ({
    traceId: `FD-${index}`, from: 'Monitor', to: 'Receiver', action: `Check channel ${index}`,
  }));
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    if (payload.rowCount === 15) return { ok: true, json: async () => ({ choices: [{ finish_reason: 'length' }] }) };
    return answerEachSource(payload);
  });
  const controller = new AbortController();
  const checkpoint = createRequirementCheckpoint('synthetic-subdivision', 'repo', ARTIFACT_KINDS.SOFTWARE);
  const interrupt = async (basis, generate, accept) => {
    const response = await checkpoint(basis, generate, accept);
    if (basis.payload.rowEnd === 8) controller.abort();
    return response;
  };
  const progress = properties => Object.assign(jest.fn(), properties);
  await expect(deriveSoftwareRequirements({
    cbaRows, onProgress: progress({ signal: controller.signal, requestCheckpoint: interrupt }),
  })).rejects.toMatchObject({ name: 'AbortError' });
  expect(calls().map(payload => payload.rowCount)).toEqual([15, 8]);

  global.fetch.mockClear();
  const rows = await deriveSoftwareRequirements({ cbaRows, onProgress: progress({ requestCheckpoint: checkpoint }) });
  expect(calls().map(payload => [payload.rowStart, payload.rowCount])).toEqual([[9, 7]]);
  expect(rows.map(row => row.obligationEvidence[0].sourceId)).toEqual(cbaRows.map(row => row.traceId));
});

test.each(['owner', 'shall'])('repairs an isolated software target with an invalid %s and checkpoints the correction', async violation => {
  const args = {
    cbaRows: [architecture[0]],
    onProgress: Object.assign(jest.fn(), {
      requestCheckpoint: createRequirementCheckpoint(`synthetic-corrected-${violation}`, 'repo', ARTIFACT_KINDS.SOFTWARE),
    }),
  };
  const text = 'The Intake shall validate newly received records.';
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    const [exchange] = payload.sources;
    const owner = !payload.correction && violation === 'owner' ? exchange.to : exchange.from;
    const statement = !payload.correction && violation === 'shall'
      ? 'The Intake shall accept records and shall reject malformed requests.' : text;
    return answer({ obligations: [catalogDraft(owner, [exchange.id], statement)] });
  });
  const first = await deriveSoftwareRequirements(args);
  expect(calls().map(payload => [payload.rowCount, Boolean(payload.correction)])).toEqual([
    [2, false], [1, false], [1, true], [1, false], [1, true],
  ]);
  expect(calls()[2].correction.issue).toContain(violation === 'owner' ? 'eligible software owner' : 'exactly one shall');
  expect(first.map(row => row.requirementText)).toEqual([text]);
  expect(first.derivationReport).toMatchObject({ failedBatches: 0, partialRows: 0 });

  global.fetch.mockClear();
  const resumed = await deriveSoftwareRequirements(args);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(resumed.map(row => row.engineeringObligation.identity)).toEqual(first.map(row => row.engineeringObligation.identity));
});

test('persistent invalid software ownership gets one correction attempt and remains partial', async () => {
  const cbaRows = [{ ...architecture[0], functionalModel: {internal: true} }];
  global.fetch.mockImplementation(async (_url, options) => {
    const [exchange] = request(options).sources;
    return answer({ obligations: [catalogDraft(exchange.to, [exchange.id], 'The validator shall check records.')] });
  });
  const rows = await deriveSoftwareRequirements({ cbaRows });
  expect(calls().map(payload => Boolean(payload.correction))).toEqual([false, true]);
  expect(rows[0]).toMatchObject({ derivationStatus: 'partial' });
  expect(rows.derivationReport).toMatchObject({ failedBatches: 1, partialRows: 1 });
  expect(rows.derivationReport.failures[0]).toContain('did not use an eligible software owner');
});

test.each([true, false])('handles an exchange with no eligible software owner locally (external endpoints = %s)', async bothExternal => {
  const external = { subsystem: 'External', csci: 'External Interfaces' };
  const cbaRows = [{
    traceId: 'FD-BOUNDARY', from: 'Remote sender', to: 'Receiver', action: 'Send observations',
    fromArchitecture: external, ...(bothExternal ? { toArchitecture: external } : {}),
  }];
  const rows = await deriveSoftwareRequirements({ cbaRows });
  expect(global.fetch).not.toHaveBeenCalled();
  if (bothExternal) {
    expect(rows).toHaveLength(0);
    expect(rows.derivationReport.failedBatches).toBe(0);
  } else {
    expect(rows[0]).toMatchObject({ derivationStatus: 'partial' });
    expect(rows.derivationReport.failures[0]).toContain('no eligible software owner');
  }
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
  expect(calls().map(payload => [payload.sources.length, Boolean(payload.correction)])).toEqual([
    [2, false], [1, false], [1, false], [1, true],
  ]);
  expect(rows[0]).toMatchObject({ parentSwRequirement: 'SW-A', derivationStatus: '', rationale: '' });
  expect(rows[1]).toMatchObject({
    parentSwRequirement: 'SW-B', derivationStatus: 'partial', linkedHazards: 'HZ-B',
    requirementText: softwareRequirements[1].requirementText, rationale: '',
    engineeringObligation: { reviewIssues: ['A draft was missing an observable verification objective.'] },
  });
  expect(rows.derivationReport).toMatchObject({ failedBatches: 1, partialRows: 1 });
  expect(rows.derivationReport.failures[0]).toContain('missing an observable verification objective');
});

test.each([
  ['actor', {actor:'', text:'When storage is full the system shall signal an alarm.'}, 'did not identify a responsible actor'],
  ['statement', {text:''}, 'did not contain a valid shall statement'],
])('resumes System Requirements and repairs only the source missing its %s', async (missingField, incompleteDraft, issue) => {
  const softwareRequirements = [
    {id:'SW-A', requirementText:'The intake shall reject stale observations.'},
    {id:'SW-B', requirementText:'The intake shall signal an alarm when storage is full.'},
  ];
  const args = {
    softwareRequirements,
    onProgress: Object.assign(jest.fn(), {
      requestCheckpoint: createRequirementCheckpoint(`synthetic-system-repair-${missingField}`, 'repo', ARTIFACT_KINDS.SYSTEM),
    }),
  };
  let canCorrect = false;
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    return answer({ obligations: payload.sources.map(source => {
      const text = source.statement.replace('The intake', 'The system');
      return draft([source.id], text, source.sourceId === 'SW-B' && !(canCorrect && payload.correction)
        ? incompleteDraft : {});
    }) });
  });

  const partial = await deriveSystemRequirements(args);
  expect(partial.derivationReport).toMatchObject({failedBatches:1, partialRows:1});
  expect(partial.find(row => row.parentSwRequirement === 'SW-A').derivationStatus).toBe('');

  canCorrect = true;
  global.fetch.mockClear();
  const repaired = await deriveSystemRequirements(args);
  expect(calls().map(payload => [payload.sources.map(source => source.sourceId), Boolean(payload.correction)])).toEqual([
    [['SW-B'], false], [['SW-B'], true],
  ]);
  expect(calls()[1]).toMatchObject({task:'repair_system_requirement_from_source_v1', correction:{issue:expect.stringContaining(issue)}});
  expect(repaired.derivationReport).toMatchObject({failedBatches:0, partialRows:0});
  expect(repaired.map(row => row.parentSwRequirement)).toEqual(['SW-A', 'SW-B']);

  global.fetch.mockClear();
  await deriveSystemRequirements(args);
  expect(global.fetch).not.toHaveBeenCalled();
});

test('retains a complete comma-delimited shall statement and reuses its checkpoint while recovering a missing predicate', async () => {
  const softwareRequirements = [
    {id:'SW-LEFT', requirementText:'The intake shall discard stale readings.'},
    {id:'SW-RIGHT', requirementText:'The recorder shall preserve a dropped-reading notice.'},
  ];
  const retained = 'The system shall, when a reading is stale, discard the reading.';
  const corrected = 'The system shall, when a reading is dropped, preserve a notice.';
  const args = {
    softwareRequirements,
    onProgress: Object.assign(jest.fn(), {
      requestCheckpoint: createRequirementCheckpoint('synthetic-comma-condition', 'repo', ARTIFACT_KINDS.SYSTEM),
    }),
  };
  const previousDesktop = window.xhandleDesktop;
  const recordDiagnostic = jest.fn();
  window.xhandleDesktop = { recordDiagnostic };
  let allowCorrection = false;
  global.fetch.mockImplementation(async (_url, options) => {
    const payload = request(options);
    const obligations = payload.sources.map(source => source.sourceId === 'SW-LEFT'
      ? draft([source.id], retained, {actor:''})
      : draft([source.id], allowCorrection ? corrected : 'The system shall, when a reading is dropped,'));
    return {ok:true, json:async () => ({
      choices:[{finish_reason:'stop', message:{content:JSON.stringify({obligations})}}],
    })};
  });
  try {
    const partial = await deriveSystemRequirements(args);
    expect(partial.derivationReport).toMatchObject({failedBatches:1, partialRows:1});
    expect(partial.find(row => row.parentSwRequirement === 'SW-LEFT')).toMatchObject({
      requirementText:retained, derivationStatus:'', engineeringObligation:{actor:'The system'},
    });
    expect(partial.find(row => row.parentSwRequirement === 'SW-RIGHT')).toMatchObject({
      requirementText:softwareRequirements[1].requirementText, derivationStatus:'partial',
    });
    expect(recordDiagnostic).toHaveBeenCalledWith(expect.objectContaining({
      operation:'requirements.system.initial-draft.miss.correction.stop',
      stage:'error', counts:{batchStart:2, batchEnd:2, sourceRows:1},
      error:[expect.objectContaining({code:'INVALID_SHALL_STATEMENT'})],
    }));
    expect(JSON.stringify(recordDiagnostic.mock.calls)).not.toContain('when a reading');

    allowCorrection = true;
    global.fetch.mockClear();
    const completed = await deriveSystemRequirements(args);
    expect(calls().map(payload => payload.sources.map(source => source.sourceId))).toEqual([['SW-RIGHT']]);
    expect(completed.map(row => row.requirementText)).toEqual([retained, corrected]);
    expect(completed.derivationReport).toMatchObject({failedBatches:0, partialRows:0});

    global.fetch.mockClear();
    await deriveSystemRequirements(args);
    expect(global.fetch).not.toHaveBeenCalled();
  } finally {
    if (previousDesktop === undefined) delete window.xhandleDesktop;
    else window.xhandleDesktop = previousDesktop;
  }
});

test.each([
  [
    {actor:'', text:'', requirementText:'When an observation is stale, the system shall reject it at the intake interface.'},
    'When an observation is stale, the system shall reject it at the intake interface.',
    'the system',
  ],
  [
    {actor:'The system', text:'shall reject stale observations.'},
    'The system shall reject stale observations.',
    'The system',
  ],
])('normalizes system obligations using the explicit actor and text already in the response', async (shape, statement, actor) => {
  const softwareRequirements = [{id:'SW-A', requirementText:'The intake shall reject stale observations.'}];
  const args = {
    softwareRequirements,
    onProgress: Object.assign(jest.fn(), {
      requestCheckpoint: createRequirementCheckpoint(`synthetic-system-normalized-${actor}`, 'repo', ARTIFACT_KINDS.SYSTEM),
    }),
  };
  global.fetch.mockImplementation(async (_url, options) => {
    const [source] = request(options).sources;
    return answer({obligations:[draft([source.id], '', shape)]});
  });

  const generated = await deriveSystemRequirements(args);
  expect(generated.derivationReport).toMatchObject({failedBatches:0, partialRows:0});
  expect(generated[0]).toMatchObject({
    parentSwRequirement:'SW-A', requirementText:statement, engineeringObligation:{actor},
  });
  expect(global.fetch).toHaveBeenCalledTimes(1);

  global.fetch.mockClear();
  const resumed = await deriveSystemRequirements(args);
  expect(resumed[0].engineeringObligation.identity).toBe(generated[0].engineeringObligation.identity);
  expect(global.fetch).not.toHaveBeenCalled();
});
