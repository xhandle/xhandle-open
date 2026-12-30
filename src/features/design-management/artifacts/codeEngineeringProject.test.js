import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { deserialize, serialize } from 'v8';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import { ARTIFACT_DEFINITIONS, ARTIFACT_KINDS } from '../../code-architecture-assurance/artifactDefinitions';
import { saveArtifactRowsAsync, storageKeyFor } from '../../code-architecture-assurance/artifactUtils';
import { codeArchitectureRowsKey, writeCbaRowsToIndexedDB } from '../../code-architecture-assurance/codeArchitectureStorage';
import { createCodeEngineeringProject } from './codeEngineeringProject';
import { acceptEngineeringProject, createEngineeringProject, loadEngineeringProject, moveExtraCodeHandoffDocuments } from './engineeringProjectRepository';
import { loadArtifact } from './artifactRepository';
import { generateEngineeringProject } from './engineeringProjectGeneration';
import { updateArchitectureSources } from './architectureSourceUpdates';
import { artifactStorageSnapshot } from './artifactSources';
import { captureLiveSourcesInline } from './artifactSourceCapture';
import { engineeringProjectTrace } from './engineeringProjectModel';
import { CODE_REQUIREMENT_IMPORT } from './requirementDerivation';
import { csciOverviewStorageKey } from '../../../components/csciOverview';
import { codeCsciOverviewCanvas } from './codeCsciOverviewCanvas';
import { architectureEditableSections } from './architectureDescription';
import { CODE_ARTIFACT_CONTEXT_TASK } from './codeArtifactNarrative';
import { artifactDocumentSize, DOCUMENT_CONTENT_LIMIT } from './artifactSize';
import { refreshAssuranceDesign } from '../../continuous-assurance/assuranceDesign';

const { SYSTEM, SOFTWARE } = ARTIFACT_KINDS;
const repo = { id: 'sample', repoId: 'synthetic/sample', repoName: 'Sample repository' };
const project = { id: 'synthetic', name: 'Sample project', repos: [repo] };
const categories = [['Subsystem', 'Sensor'], ['Subsystem', 'Consumer'], ['External', 'Fixture']];
const csciKeys = categories.map(category => JSON.stringify(category));
const key = codeArchitectureRowsKey(project.id, repo.id);
const sensor = { subsystem: 'Subsystem', csci: 'Sensor', fromFunction: 'Sampler', toFunction: 'Receiver', controlAction: 'Publish sample' };
const consumer = { subsystem: 'Subsystem', csci: 'Consumer' };
const software = [
  { id: 'SWR-1', requirementText: '  The sensor shall emit 17 samples.\nEach sample shall include its token.  ', requirementType: 'Data',
    sourceArchitectureRefs: [sensor], rationale: 'Exclude source rationale.', safetySignificanceRationale: 'Exclude safety rationale.' },
  { id: 'SWR-2', requirementText: 'The consumer shall clear the test queue within 20 ms.', requirementType: 'Functional',
    sourceArchitectureRefs: [consumer] },
  { id: 'SWR-3', requirementText: 'The sampler and receiver shall retain the sample ID.',
    csciKeys: [csciKeys[0], csciKeys[1]],
    sourceArchitectureRefs: [sensor, consumer, { subsystem: 'External', csci: 'Fixture', obligationRole: 'context' }] },
  { id: 'SWR-4', requirementText: 'The test tool shall report a rejected run.' },
];
const system = [
  { id: 'SYS-1', requirementText: 'The system shall report an empty queue within 40 ms.', parentSwRequirement: 'SWR-2',
    rationale: 'Exclude system rationale.', sourceArchitectureRefs: [consumer] },
  { id: 'SYS-2', requirementText: 'The system shall publish sample status at the external interface.', parentSwRequirement: 'SWR-1',
    sourceArchitectureRefs: [{ ...sensor, fromCsciKey: csciKeys[0], toCsciKey: csciKeys[2] }] },
];
const save = (kind, rows, repoId = repo.id) => saveArtifactRowsAsync(kind, project.id, repoId, rows);
const importProject = onProgress => createCodeEngineeringProject({ project, repo, verifyArchitecture: jest.fn(), onProgress });
const objects = (record, accepted = false) => (accepted ? record.revision.objects : Object.values(record.job.sections).flat()).filter(row => row.kind === 'requirement');
const template = (records, id) => records.find(record => record.meta.templateId === id);
const softwareFor = (records, key) => records.find(record => record.meta.templateId === 'software-spec' && record.meta.config.csciScope?.csciKeys[0] === key);
const narrative = sourceId => ({ objects: [
  { key: 'introduction', title: 'Fixture introduction', kind: 'narrative', text: 'This document presents the saved design of the sample project.', sourceIds: [sourceId] },
  { key: 'scope-context', title: 'Fixture scope', kind: 'narrative', text: 'The scope covers the records selected for this document.', sourceIds: [sourceId] },
] });
const originalFetch = global.fetch;

beforeEach(async () => {
  global.fetch = jest.fn(async (_url, { body }) => {
    const { messages } = JSON.parse(body);
    const { sources } = JSON.parse(messages[1].content);
    return { ok: true, text: async () => JSON.stringify({ content: JSON.stringify(narrative(sources[0].id)) }) };
  });
  global.structuredClone = value => deserialize(serialize(value));
  global.TextEncoder = TextEncoder;
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: new IDBFactory() });
  Object.defineProperty(window, 'crypto', { configurable: true, value: webcrypto });
  localStorage.clear();
  localStorage.setItem('xhandle.codeArchitectureProjects', JSON.stringify([project]));
  expect(await writeCbaRowsToIndexedDB(key, categories.map(([subsystem, csci], index) => ({
    traceId: `sample-${index}`, fromFunction: `Producer ${index}`, toFunction: `Consumer ${index}`, controlAction: 'Record signal',
    architecture: { subsystem, csci },
  })))).toBe(true);
  await save(SOFTWARE, software);
  await save(SYSTEM, system);
});

afterEach(() => { global.fetch = originalFetch; });

test('hands off all CSCIs and publishes only exact source requirements through project acceptance and refresh', async () => {
  await save(SYSTEM, [{ id: 'SYS-1', requirementText: 'An unrelated repository requirement.' }], 'other-repo');
  const overviewKey = csciOverviewStorageKey('diagram:github:repo:main', csciKeys[0]);
  const positions = JSON.stringify([['n:' + csciKeys[0], { x: 145, y: 375 }]]);
  localStorage.setItem(overviewKey, positions);
  const id = await importProject(jest.fn());
  const { program, records } = await loadEngineeringProject(id);
  const architecture = template(records, 'architecture'), sys = template(records, 'system-spec');
  const sw = softwareFor(records, csciKeys[0]);
  expect(program.state).toBe('ready');
  expect(global.fetch).toHaveBeenCalledTimes(records.length);
  for (const [, { body }] of global.fetch.mock.calls) {
    const { messages } = JSON.parse(body);
    const { document, sources } = JSON.parse(messages[1].content);
    expect(messages[0].content).toMatch(/without restating the obligations/);
    expect(sources.map(entry => entry.sourceType)).toEqual(document.type === 'architecture'
      ? ['architecture-diagram']
      : expect.arrayContaining(['code-architecture-specification-scope']));
    expect(sources.every(entry => !entry.snapshot && !entry.element)).toBe(true);
  }
  expect(architecture.meta.config.architectureSources[0].csciKeys).toEqual(expect.arrayContaining(csciKeys));
  expect(architecture.meta.config.architectureSources[0].csciKeys).toHaveLength(csciKeys.length);
  expect(Object.values(architecture.job.sections).flat().some(row => row.kind === 'diagram')).toBe(true);
  const overview = architecture.job.sources.entries.find(entry => entry.sourceType === 'architecture-diagram');
  const description = architectureEditableSections(architecture.meta, architecture.job.sources, architecture.job.sections.s1);
  expect(description.map(section => section.id)).toEqual(['scope', 'diagram-0-context', 'diagram-0-structure', 'diagram-0-interfaces']);
  expect(description[0].paragraphs.map(paragraph => paragraph.object.text)).toEqual(narrative(overview.id).objects.map(row => row.text));
  const native = codeCsciOverviewCanvas(overview).diagram.snapshot.native;
  expect(Object.values(native.nodeLabels)).toEqual(expect.arrayContaining(['Sensor', 'Consumer', 'Fixture']));
  expect(native.subsystemEndpoints).toBe(true);
  expect(native.storage['']).toBe(positions);
  expect(artifactStorageSnapshot(architecture.meta.config, localStorage)[overviewKey]).toBe(positions);
  expect(localStorage.getItem(overviewKey)).toBe(positions);
  expect(records.filter(record => record.meta.templateId === 'architecture')).toHaveLength(1);
  expect(records.filter(record => record.meta.templateId === 'system-spec')).toHaveLength(1);
  expect(objects(sys)).toContainEqual(expect.objectContaining({ title: 'SYS-1', text: system[0].requirementText,
    attributes: expect.objectContaining({ 'Parent Software Requirements': 'SWR-2' }) }));
  const exact = rows => new Map(rows.map(row => [row.title, row.text]));
  const imported = records.filter(record => record.meta.templateId === 'software-spec');
  expect(imported.map(record => record.meta.config.csciScope.csciKeys[0])).toEqual(expect.arrayContaining(csciKeys));
  expect(imported).toHaveLength(csciKeys.length);
  expect(exact(imported.flatMap(record => objects(record)))).toEqual(new Map(software.slice(0, 3).map(row => [row.id, row.requirementText])));
  expect(exact(objects(sw))).toEqual(new Map([software[0], software[2]].map(row => [row.id, row.requirementText])));
  expect(objects(softwareFor(records, csciKeys[1])).map(row => row.title)).toEqual(expect.arrayContaining(['SWR-2', 'SWR-3']));
  expect(softwareFor(records, csciKeys[2]).meta.title).toBe('Fixture — Software Requirements');
  expect(objects(softwareFor(records, csciKeys[2]))).toHaveLength(0);
  const mapping = ARTIFACT_DEFINITIONS[SOFTWARE].columns.find(column => column.label === 'CSCI Mapping');
  expect(mapping.getValue(software[2])).toBe('Subsystem / Sensor; Subsystem / Consumer');
  expect(mapping.getValue(software[3])).toBe('Unallocated');
  expect(sys.job.sections.s3.some(row => row.title === 'SYS-1')).toBe(true);
  expect(sys.job.sections.s4.some(row => row.title === 'SYS-2')).toBe(true);
  expect(sw.job.sections.s1.some(row => row.text.includes('Subsystem / Sensor'))).toBe(true);
  expect(sw.job.sections.s4.some(row => row.kind === 'narrative' && row.text.includes('Publish sample'))).toBe(true);
  for (const record of [sys, ...imported]) {
    const scope = record.job.sources.entries.find(entry => entry.sourceType === 'code-architecture-specification-scope');
    expect(record.job.sections.s1.slice(1, 3)).toEqual(narrative(scope.id).objects.map(row => expect.objectContaining({
      key: row.key, text: row.text, kind: 'narrative', sourceIds: [scope.id],
    })));
    expect(record.job.sections.s6).toBeUndefined();
    expect(record.job.sections.s3.length).toBeGreaterThan(1);
    expect(record.job.sections.s4.length).toBeGreaterThan(1);
    expect(JSON.stringify(record.job)).not.toContain('Exclude ');
  }
  expect(engineeringProjectTrace(program, records, true).gaps).toEqual([]);
  await acceptEngineeringProject(id, program.version, program.runToken);
  const accepted = await loadEngineeringProject(id);
  expect(exact(objects(softwareFor(accepted.records, csciKeys[0]), true))).toEqual(exact(objects(sw)));

  const updated = [
    { ...software[0], requirementText: 'The sensor shall emit 19 samples.' },
    { ...software[3], csciKeys: [csciKeys[2]] },
  ];
  await save(SOFTWARE, updated);
  await updateArchitectureSources(id, program.config.architectureSources);
  const request = jest.fn(({ meta, sources }) => {
    const response = narrative(sources.entries[0].id);
    if (meta.templateId !== 'software-spec') return response;
    // Attempts to write obligations or supply requirement objects cannot change the import.
    response.objects[0].text = 'The component shall emit unsupported telemetry.';
    response.objects[1].kind = 'requirement';
    return response;
  });
  await generateEngineeringProject(id, { request });
  expect(request).toHaveBeenCalled();
  expect(request.mock.calls.every(([args]) => args.task === CODE_ARTIFACT_CONTEXT_TASK)).toBe(true);
  const refreshed = await loadEngineeringProject(id);
  expect(refreshed.records).toHaveLength(records.length);
  const refreshedSw = softwareFor(refreshed.records, csciKeys[0]);
  expect(refreshedSw.job.sections.s1.map(row => row.title)).toEqual([sw.job.sections.s1[0].title, 'Specification scope']);
  expect(exact(objects(refreshedSw))).toEqual(new Map([['SWR-1', updated[0].requirementText]]));
  expect(exact(objects(softwareFor(refreshed.records, csciKeys[2])))).toEqual(new Map([['SWR-4', software[3].requirementText]]));
  expect(exact(objects(refreshedSw, true))).toEqual(exact(objects(sw)));
});

test('moves old extra artifacts to the library without regenerating or discarding their saved drafts', async () => {
  const folderId = 'example-folder';
  localStorage.setItem('xhandle:req-projects', JSON.stringify([{ id: folderId, name: 'Example folder', modules: [] }]));
  const codeRequirementSource = { projectId: project.id, repoId: repo.id };
  const source = { ...codeRequirementSource, workspaceType: 'code-architecture', abstraction: 'csci' };
  const overview = { templateId: 'architecture', architectureKind: 'code-based', title: 'Architecture' };
  const id = await createEngineeringProject({
    name: 'Earlier project', system: 'Example system', folderId, owners: [{ id: project.id, workspaceType: source.workspaceType }],
    requirementDerivation: CODE_REQUIREMENT_IMPORT,
    architectureSources: [{ ...source, csciKeys }],
    artifacts: [
      overview,
      { ...overview, title: 'Scoped architecture', csciScope: { ...source, csciKeys: [csciKeys[0]] } },
      { templateId: 'system-spec', codeRequirementSource, codeScopeKeys: csciKeys },
      ...csciKeys.map(csciKey => ({ templateId: 'software-spec', codeRequirementSource, csciScope: { ...source, csciKeys: [csciKey] } })),
      { templateId: 'software-spec', codeRequirementSource, unallocatedSoftware: true, codeScopeKeys: csciKeys },
    ],
  }, { deferSourceCapture: true });
  await generateEngineeringProject(id);
  const before = await loadEngineeringProject(id);
  const extras = before.records.filter(({ meta }) => meta.title === 'Scoped architecture' || meta.config.unallocatedSoftware);
  expect(extras).toHaveLength(2);
  await moveExtraCodeHandoffDocuments(id, before.program.version);
  const after = await loadEngineeringProject(id);
  expect(after.records.map(({ meta }) => meta.id)).toEqual(before.records.filter(record => !extras.includes(record)).map(({ meta }) => meta.id));
  expect(after.program.state).toBe('ready');
  for (const prior of extras) {
    const moved = await loadArtifact(prior.meta.id);
    expect(moved.meta.programId).toBeUndefined();
    expect(moved.meta.folderId).toBe(folderId);
    expect(moved.job.sections).toEqual(prior.job.sections);
  }
  await acceptEngineeringProject(id, after.program.version, after.program.runToken);
  expect((await loadEngineeringProject(id)).program.state).toBe('accepted');
});

test('a missing saved specification leaves a resumable project and never drafts replacement requirements', async () => {
  await save(SYSTEM, []);
  const progress = jest.fn();
  await expect(importProject(progress)).rejects.toThrow('No saved system requirements');
  const id = progress.mock.calls.find(([update]) => update.engineeringProjectId)[0].engineeringProjectId;
  const { program, records } = await loadEngineeringProject(id);
  expect(program.state).toBe('paused');
  expect(records.find(record => record.meta.templateId === 'system-spec').job).toBeUndefined();
  await save(SYSTEM, system);
  await generateEngineeringProject(id);
  expect((await loadEngineeringProject(id)).program.state).toBe('ready');
});

test('a stopped handoff reuses the saved project and document IDs on resume', async () => {
  const id = 'se-project:synthetic-resume';
  const controller = new AbortController();
  const args = { project, repo, id, verifyArchitecture: jest.fn() };
  await expect(createCodeEngineeringProject({
    ...args, signal: controller.signal, onProgress: update => {
      if (update.engineeringProjectId) controller.abort();
    },
  })).rejects.toMatchObject({ name: 'AbortError' });
  const stopped = await loadEngineeringProject(id);
  expect(global.fetch).not.toHaveBeenCalled();

  await expect(createCodeEngineeringProject({ ...args, onProgress: jest.fn() })).resolves.toBe(id);
  const finished = await loadEngineeringProject(id);
  expect(finished.program.state).toBe('ready');
  expect(finished.records.map(record => record.meta.id)).toEqual(stopped.records.map(record => record.meta.id));
  const requestCount = global.fetch.mock.calls.length;
  expect(requestCount).toBeGreaterThan(0);
  await expect(createCodeEngineeringProject({ ...args, onProgress: jest.fn() })).resolves.toBe(id);
  expect(global.fetch).toHaveBeenCalledTimes(requestCount);
});

test('resumes and accepts a paged system specification above the document content limit', async () => {
  const statements = Array.from({ length: 1800 }, (_, index) => ({
    ...system[0], id: `SYS-${index + 1}`,
    requirementText: `The system shall retain fixture record ${index + 1}. ${'Synthetic condition. '.repeat(720)}`,
  }));
  await save(SYSTEM, statements);
  const id = 'se-project:large-fixture';
  const args = { id, project, repo, verifyArchitecture: jest.fn() };
  const controller = new AbortController();
  await expect(createCodeEngineeringProject({
    ...args, signal: controller.signal, onProgress: update => {
      if (update.engineeringProjectId) controller.abort();
    },
  })).rejects.toMatchObject({ name: 'AbortError' });

  const checkpoint = new AbortController();
  const systemTitle = template((await loadEngineeringProject(id)).records, 'system-spec').meta.title;
  await expect(generateEngineeringProject(id, {
    signal: checkpoint.signal,
    onProgress: (_, details) => {
      if (details.documentTitle === systemTitle && details.stage === 'saving' &&
          details.sectionTitle && details.documentCompletedSections === details.documentTotalSections) checkpoint.abort();
    },
  })).rejects.toMatchObject({ name: 'AbortError' });
  const stopped = await loadEngineeringProject(id);
  const saved = template(stopped.records, 'system-spec');
  expect(stopped.program.state).toBe('paused');
  expect(artifactDocumentSize(Object.values(saved.job.sections).flat(), { measureEvidence: false }).content)
    .toBeGreaterThan(DOCUMENT_CONTENT_LIMIT);

  const request = jest.fn(({ sources }) => narrative(sources.entries[0].id));
  await generateEngineeringProject(id, { request });
  expect(request.mock.calls.some(([{ meta }]) => meta.id === saved.meta.id)).toBe(false);
  const ready = await loadEngineeringProject(id);
  expect(ready.program.state).toBe('ready');
  expect(template(ready.records, 'system-spec').job.sections.s1).toEqual(saved.job.sections.s1);
  await acceptEngineeringProject(id, ready.program.version, ready.program.runToken);

  const accepted = await loadArtifact(saved.meta.id);
  const requirements = objects(accepted, true);
  expect(requirements).toHaveLength(statements.length);
  const sourceText = new Map(statements.map(row => [row.id, row.requirementText]));
  expect(requirements.filter(row => row.text !== sourceText.get(row.title)).map(row => row.title)).toEqual([]);
}, 60000);

test('Continuous Assurance refreshes the linked handoff and its CSCI set while preserving accepted revisions', async () => {
  const id = await importProject(jest.fn());
  const before = await loadEngineeringProject(id);
  await acceptEngineeringProject(id, before.program.version, before.program.runToken);
  const initialSensor = softwareFor(before.records, csciKeys[0]);
  const retiredConsumer = softwareFor(before.records, csciKeys[1]);
  const recorder = { subsystem:'Subsystem', csci:'Recorder' };
  const recorderKey = JSON.stringify([recorder.subsystem, recorder.csci]);
  const live = [categories[0], [recorder.subsystem, recorder.csci], categories[2]];
  await writeCbaRowsToIndexedDB(key, live.map(([subsystem, csci], index) => ({
    traceId:`sample-${index}`, fromFunction:`Producer ${index}`, toFunction:`Consumer ${index}`,
    controlAction:'Record signal', architecture:{ subsystem, csci },
  })));
  await save(SOFTWARE, [software[0], { id:'SWR-5', requirementText:'The recorder shall retain validated samples.',
    csciKeys:[recorderKey], sourceArchitectureRefs:[recorder] }]);
  await save(SYSTEM, [system[1]]);
  const args = { project, repo, engineeringProjectId:id, revision:'fixture-assurance-update', verifyArchitecture:jest.fn(), onProgress:jest.fn() };
  await refreshAssuranceDesign(args);
  const after = await loadEngineeringProject(id);
  expect(after.program.state).toBe('ready');
  const sensorDocument = softwareFor(after.records, csciKeys[0]);
  expect(sensorDocument.meta.id).toBe(initialSensor.meta.id);
  expect(sensorDocument.revision.number).toBe(1);
  expect(objects(softwareFor(after.records, recorderKey)).map(item => item.text)).toContain('The recorder shall retain validated samples.');
  expect(softwareFor(after.records, csciKeys[1])).toBeUndefined();
  const retired = await loadArtifact(retiredConsumer.meta.id);
  expect(retired.meta).toMatchObject({ assuranceScopeRetired:true });
  expect(retired.revision.number).toBe(1);
  const calls = global.fetch.mock.calls.length;
  await refreshAssuranceDesign(args);
  expect(global.fetch).toHaveBeenCalledTimes(calls);
});

test('the scoped worker storage snapshot reads a saved requirements fallback', async () => {
  const id = await importProject(jest.fn());
  const { records } = await loadEngineeringProject(id);
  const sys = template(records, 'system-spec');
  const config = sys.meta.config;
  const fallbackKey = storageKeyFor(SYSTEM, project.id, repo.id);
  const changed = [{ id: 'SYS-1', requirementText: 'The system shall report test completion.' }];
  localStorage.setItem(fallbackKey, JSON.stringify({ format: 'artifact-rows-v1', rows: changed, rowCount: 1, revision: Date.now() + 10000 }));
  const inputs = artifactStorageSnapshot(config, localStorage);
  expect(inputs[fallbackKey]).toBeTruthy();
  const snapshot = await captureLiveSourcesInline(config, { getItem: key => inputs[key] ?? null });
  expect(snapshot.entries.find(entry => entry.rowId === 'SYS-1').text).toBe(changed[0].requirementText);
});
