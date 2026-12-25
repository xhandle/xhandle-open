import { architectureSummaryBatches, architectureSummaryTargets, architectureSummaryDiagram, summarizeArchitectureObjects } from './architectureSummaries';
import { codeDisplayDiagram } from './codeArchitectureDisplay';
import { codeArchitectureCanvas } from './codeArchitectureCanvas';

const path = name => ({ subsystem: name, csci: name, csc: name, csu: name });
const diagram = { id: 'd', workspaceType: 'code-architecture', sourceType: 'architecture-diagram', abstraction: 'csci', csciKeys: [JSON.stringify(['Selected', 'Selected']), JSON.stringify(['Neighbor', 'Neighbor'])], snapshot: {
  nodes: [{ id: 'a', label: 'Selected', displayArchitecture: path('Selected') }, { id: 'b', label: 'Neighbor', displayArchitecture: path('Neighbor') }],
  edges: [{ id: 'ab', from: 'a', to: 'b', label: 'Raw calls', relationships: [{ id: 'r1', label: 'Call one' }, { id: 'r2', label: 'Call two' }] }],
} };
const sources = { entries: [diagram, ...['a', 'b', 'ab'].map(id => ({ id: `source:${id}`, diagramId: 'd', elementId: id, sourceType: 'architecture-element' }))] };

test('summaries target selected CSCIs and mutual interfaces, preserve evidence and render one labeled interface', () => {
  expect(architectureSummaryTargets(sources).map(s => s.elementId)).toEqual(['a', 'b', 'ab']);
  const before = JSON.stringify(diagram);
  const objects = summarizeArchitectureObjects([{ id: 'object', sourceIds: ['source:ab'], sourceEvidence: [sources.entries[3]], title: 'Original' }], { 'source:ab': { edge: true, title: 'Command transfer', text: 'Carries recorded commands.', status: 'proposed' } });
  const overlay = architectureSummaryDiagram(codeDisplayDiagram(diagram), objects);
  const canvas = codeArchitectureCanvas(overlay).diagram;
  expect(canvas.snapshot.edges.map(e => e.label)).toEqual(['Command transfer']);
  expect(canvas.snapshot.nodes.filter(n => !n.group && n.height > 56)).toHaveLength(2);
  expect(canvas.snapshot.nodes.some(n => n.label.startsWith('Boundary:'))).toBe(false);
  expect(JSON.stringify(diagram)).toBe(before);
  const edited = architectureSummaryDiagram(diagram, [{ ...objects[0], title: 'Edited label', text: 'Edited description', manual: true }]);
  expect(edited.snapshot.edges[0].label).toBe('Edited label');
  expect(edited.summaryVersion).not.toBe(overlay.summaryVersion);
});

test('summary generation excludes interfaces to unselected CSCIs', () => {
  const scoped = { ...diagram, csciKeys: [diagram.csciKeys[0]] };
  expect(architectureSummaryTargets({ entries: [scoped, ...sources.entries.slice(1)] }).map(s => s.elementId)).toEqual(['a']);
});

test('annotation batches cover each source once and cap both target count and input size', () => {
  const targets = Array.from({ length: 24 }, (_, index) => ({ id: `element:${index}`, sourceType: 'architecture-element', title: `Component ${index}` }));
  const batches = architectureSummaryBatches(targets);
  expect(batches.map(batch => batch.length)).toEqual([8, 8, 8]);
  expect(batches.flat().map(source => source.id)).toEqual(targets.map(source => source.id));
  const long = targets.slice(0, 3).map(source => ({ ...source, text: 'evidence '.repeat(3000) }));
  expect(architectureSummaryBatches(long).map(batch => batch.length)).toEqual([1, 1, 1]);
});
