import { createProjectEvidenceHash } from './projectEvidenceHash';
import { getTemplate } from './artifactModel';
import { projectInputSources, sameProjectInputs, verifyProjectDraftInputs } from './engineeringProjectModel';
import { sourceManifestSize, DOCUMENT_EVIDENCE_LIMIT } from './artifactSize';
import { filterCsciRows } from './codeCsciSources';

const config = { templateId: 'system-spec', requirementDerivation: 'code-first', title: 'System specification' };
const base = { entries: [], modules: [], hash: 'base' };
function ready(id, templateId, objects) {
  const sections = Object.fromEntries(getTemplate(templateId).sections.map(section => [section.id, []]));
  sections[Object.keys(sections)[0]] = objects;
  return { meta: { id, templateId, title: id, revision: 0, config: { ownerProjects: [{ id: 'p', workspaceType: 'code-architecture' }] } },
    revision: null, job: { state: 'ready', sections } };
}
const requirement = { id: 'software:requirement', kind: 'requirement', title: 'Command handling', text: 'The software shall reject stale commands.', sourceIds: ['implementation'], attributes: { 'Safety Significant': 'Yes' } };
const software = () => ready('software', 'software-spec', [requirement]);

test('requirements cite ConOps without copying its implementation graph, retaining statements, safety, and exact revision identities', () => {
  const graph = { id: 'architecture', sourceType: 'architecture-element', contentHash: 'element-fingerprint', element: { details: 'Implementation evidence. '.repeat(1500000) } };
  const object = { id: 'conops:operation', kind: 'narrative', title: 'Operation', text: 'An operator requests a controlled stop.', sourceIds: [graph.id], sourceEvidence: [graph] };
  const conops = ready('conops', 'conops', [object]);
  const legacy = projectInputSources(config, [software(), conops], base, { evidenceVersion: 1 });
  expect(legacy.entries.find(entry => entry.templateId === 'conops').architectureEvidence[0].element.details).toBe(graph.element.details);
  const sources = projectInputSources(config, [software(), conops], base);
  expect(sourceManifestSize(sources)).toBeLessThan(10000);
  const cited = sources.entries.find(entry => entry.templateId === 'conops');
  expect(cited).toMatchObject({ objectId: object.id, revision: 1, text: object.text, upstreamSourceIds: [graph.id], contentHashAlgorithm: 'tree-v3', architectureEvidence: [] });
  expect(conops.job.sections[Object.keys(conops.job.sections)[0]][0].sourceEvidence).toEqual([graph]);
  expect(sources.entries.find(entry => entry.templateId === 'software-spec').attributes['Safety Significant']).toBe('Yes');
}, 120000);

test('legacy input versions remain reproducible and genuine input changes are rejected', () => {
  const conops = ready('conops', 'conops', [{ id: 'operation', title: 'Operation', kind: 'narrative', text: 'Operate', sourceIds: [], sourceEvidence: [{ id: 'node', sourceType: 'architecture-element', element: { details: 'Recorded context' } }] }]);
  const legacy = projectInputSources(config, [software(), conops], base, { evidenceVersion: 1 });
  expect(legacy.projectEvidenceVersion).toBeUndefined();
  expect(sameProjectInputs(legacy, projectInputSources(config, [software(), conops], base, { evidenceVersion: 1 }))).toBe(true);
  const changed = software(); changed.job.sections.s1[0] = { ...requirement, text: 'The software shall record rejected commands.' };
  expect(sameProjectInputs(legacy, projectInputSources(config, [changed, conops], base, { evidenceVersion: 1 }))).toBe(false);
  expect(projectInputSources(config, [software(), conops], base, { evidenceVersion: 2 }).projectEvidenceVersion).toBe(2);
});

test('new document preparation reads saved architecture fingerprints without traversing their payloads', () => {
  const source = { id: 'diagram', sourceType: 'architecture-diagram', contentHash: 'diagram-a',
    get snapshot() { throw new Error('The saved diagram payload was visited'); } };
  const conops = ready('conops', 'conops', [{ id: 'operation', title: 'Operation', kind: 'narrative', text: 'Operate', sourceIds: [source.id], sourceEvidence: [source] }]);
  const sources = projectInputSources(config, [software(), conops], base);
  expect(verifyProjectDraftInputs(config, [software(), conops], base.hash, sources)).toBe(true);
  source.contentHash = 'diagram-b';
  expect(verifyProjectDraftInputs(config, [software(), conops], base.hash, sources)).toBe(false);
});

test('new inputs still enforce distinct evidence capacity instead of increasing the limit or truncating statements', () => {
  const large = ready('software', 'software-spec', [{ ...requirement, attributes: { supportingText: 'x'.repeat(DOCUMENT_EVIDENCE_LIMIT) } }]);
  expect(() => projectInputSources(config, [large], base)).toThrow('above the evidence limit');
}, 120000);

test('a 560-CSCI, 140000-interaction source retains selected interactions without unrelated internal rows', () => {
  const key = i => JSON.stringify(['Subsystem', `CSCI ${i}`]);
  const rows = Array.from({ length: 140000 }, (_, i) => ({ traceId: `r${i}`, from: 'Producer', to: 'Consumer', architecture: { subsystem: 'Subsystem', csci: `CSCI ${i % 560}` } }));
  const selected = filterCsciRows(rows, { csciKeys: [key(1), key(3), key(5)] });
  expect(selected).toHaveLength(750);
  expect(new Set(selected.map(row => row.architecture.csci))).toEqual(new Set(['CSCI 1', 'CSCI 3', 'CSCI 5']));
});

 test('content-addressed evidence detects nested changes and ignores shared-reference representation', () => {
   const shared = { relationships: [{ id: 'r1', text: 'Original' }] };
   const value = [{ sourceEvidence: shared }, { sourceEvidence: shared }];
   expect(createProjectEvidenceHash()(value)).toBe(createProjectEvidenceHash()(JSON.parse(JSON.stringify(value))));
   expect(createProjectEvidenceHash()({ a: 1, b: 2 })).toBe(createProjectEvidenceHash()({ b: 2, a: 1 }));
   const changed = JSON.parse(JSON.stringify(value)); changed[1].sourceEvidence.relationships[0].text = 'Changed';
   expect(createProjectEvidenceHash()(value)).not.toBe(createProjectEvidenceHash()(changed));
 });
