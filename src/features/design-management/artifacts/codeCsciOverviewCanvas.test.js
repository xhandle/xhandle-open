import { scanCsciOverview, csciOverviewGraph } from '../../../components/csciOverview';
import { architectureScopeKey } from '../../../components/architectureSceneScope';
import { codeCsciOverviewCanvas } from './codeCsciOverviewCanvas';
import { architecturePages, architecturePageForElement } from './architecturePages';
import { nativeArchitectureState } from './nativeArchitectureSnapshot';

test('renders the same grouped exchanges, labels and saved arrangement as the source CSCI overview', async () => {
  const controller = { subsystem: 'Control', csci: 'Monitor' };
  const transport = { subsystem: 'Communications', csci: 'Monitor' };
  const a = architectureScopeKey(controller), b = architectureScopeKey(transport);
  const rows = ['Send status', 'Send alarm', 'Send status'].map(action => ({
    fromFunction: 'Sender', toFunction: 'Receiver', fromArchitecture: controller, toArchitecture: transport, controlAction: action,
  }));
  const overview = await scanCsciOverview(rows);
  const expected = csciOverviewGraph(overview.groups, overview.groups, overview.interfaces);
  const storage = {
    '': JSON.stringify([['n:' + a, { x: 100, y: 40 }], ['n:' + b, { x: 500, y: 90 }]]),
    ':edge-aggregation:v1': JSON.stringify({ aggregateAll: true }),
    ':safety-highlights:v1': JSON.stringify([['n:' + b, 'Safety Related']]),
  };
  const source = { id: 'overview', diagramHash: 'snapshot', abstraction: 'csci', workspaceType: 'code-architecture', snapshot: {
    csciOverview: overview, codeNative: { overviewLayouts: { [a]: storage } },
    nodes: [{ id: 'source-a', displayArchitecture: controller }, { id: 'source-b', displayArchitecture: transport }],
    edges: [{ id: 'source-edge', from: 'source-a', to: 'source-b' }],
  } };
  const { diagram, nodeSources } = codeCsciOverviewCanvas(source);
  expect(diagram.snapshot.native).toMatchObject({
    rows: expected.rows, nodeLabels: expected.labels, subsystemEndpoints: true, safety: [['n:' + b, 'Safety Related']],
  });
  expect(diagram.snapshot.edges).toEqual([expect.objectContaining({ id: 'source-edge', label: 'Send status +2' })]);
  expect(nodeSources.get('n:' + b)).toBe('source-b');
  const state = nativeArchitectureState(diagram);
  expect(state.storage.getItem(state.key)).toBe(storage['']);
  expect(state.storage.getItem(state.key + ':edge-aggregation:v1')).toBe(storage[':edge-aggregation:v1']);
});

test('pages large overviews at the source view size and keeps isolated CSCIs searchable', () => {
  const areas = Array.from({ length: 26 }, (_, i) => ({ subsystem: 'Synthetic', csci: `Part ${i}` }));
  const source = {
    id: 'overview', title: 'Synthetic architecture', abstraction: 'csci', workspaceType: 'code-architecture',
    snapshot: {
      csciOverview: { groups: areas.map(area => ({ key: architectureScopeKey(area) })), interfaces: [] },
      nodes: areas.map((displayArchitecture, i) => ({ id: `part-${i}`, displayArchitecture })),
      edges: [],
    },
  };
  const pages = architecturePages(source);
  expect(pages.map(page => page.snapshot.nodes.length)).toEqual([24, 2]);
  expect(architecturePageForElement(pages, 'part-25')).toBe(1);
  expect(codeCsciOverviewCanvas(pages[1]).diagram.snapshot.native.rows).toHaveLength(2);
});
