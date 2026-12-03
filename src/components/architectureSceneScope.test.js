import {architectureRowScopes, scanArchitectureScopes, architectureScenePage, architectureTargetIndex, ARCHITECTURE_PAGE_ROWS} from './architectureSceneScope';
const row = index => ({fromFunction: `Producer ${index}`, toFunction: `Consumer ${index}`, traceId: `trace-${index}`, architecture: {subsystem: 'Synthetic system', csci: `Item ${index % 12}`}});

test('large synthetic sources retain every relationship across bounded pages', async () => {
  const rows = Array.from({length: 120000}, (_, index) => row(index));
  const started = performance.now();
  const groups = await scanArchitectureScopes(rows);
  const indices = await scanArchitectureScopes(rows, {scope: ''});
  expect(groups).toHaveLength(12);
  expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(rows.length);
  let total = 0;
  for (let page = 0; page < rows.length / ARCHITECTURE_PAGE_ROWS; page++) {
    const scene = architectureScenePage(rows, indices, page);
    expect(scene.rows.length).toBeLessThanOrEqual(ARCHITECTURE_PAGE_ROWS);
    expect(scene.rows[0].traceId).toBe(rows[page * ARCHITECTURE_PAGE_ROWS].traceId);
    total += scene.rows.length;
  }
  expect(total).toBe(rows.length);
  console.info('[architecture-bounded-scene]', JSON.stringify({sourceRows: rows.length, pageRows: ARCHITECTURE_PAGE_ROWS, pages: total / ARCHITECTURE_PAGE_ROWS, elapsedMs: Math.round(performance.now() - started)}));
});

test('CSCI scope includes incoming and outgoing interfaces without duplicating an internal interface', async () => {
  const a = {subsystem: 'System', csci: 'Item A'}, b = {subsystem: 'System', csci: 'Item B'};
  const rows = [{...row(0), fromArchitecture: a, toArchitecture: b}, {...row(1), fromArchitecture: a, toArchitecture: a}];
  const scopes = architectureRowScopes(rows[0]);
  expect(scopes).toHaveLength(2);
  expect(await scanArchitectureScopes(rows, {scope: scopes[0].key})).toEqual([0, 1]);
  expect(await scanArchitectureScopes(rows, {scope: scopes[1].key})).toEqual([0]);
  expect((await scanArchitectureScopes(rows)).map(group => group.count)).toEqual([2, 1]);
});

test('scope identity includes subsystem and missing allocations remain accessible', async () => {
  const rows = [row(0), {...row(1), architecture: {subsystem: 'Other', csci: 'Item 0'}}, {...row(2), architecture: null}];
  expect(await scanArchitectureScopes(rows)).toHaveLength(3);
  expect(architectureRowScopes(rows[2])[0].label).toContain('Unassigned CSCI');
});

test('page projection preserves original row, edge and endpoint identities without copying evidence', () => {
  const evidence = {files: [{content: 'synthetic source'}]};
  const rows = [row(0), {...row(1), codeEvidence: evidence}, {...row(2), edgeId: 'explicit-edge', rowRef: 77}];
  const scene = architectureScenePage(rows, [1, 2], 99);
  expect(scene.page).toBe(0);
  expect(scene.rows[0]).toMatchObject({rowRef: 2, edgeId: 'e:n:Producer 1->n:Consumer 1-1'});
  expect(scene.rows[0].codeEvidence).toBe(evidence);
  expect(scene.rows[1]).toMatchObject({rowRef: 77, edgeId: 'explicit-edge'});
  expect(rows[1].edgeId).toBeUndefined();
});

test('scans cancel and navigation resolves stable identities instead of stale indices', async () => {
  const rows = [row(0), row(1)];
  const controller = new AbortController();controller.abort();
  expect(await scanArchitectureScopes(rows, {signal: controller.signal})).toBeNull();
  expect(architectureTargetIndex(rows, {traceId: 'trace-1', rowIndex: 0})).toBe(1);
  expect(architectureTargetIndex(rows, {nodeId: 'n:Consumer 1'})).toBe(1);
  expect(architectureTargetIndex(rows, {traceId: 'missing'})).toBe(-1);
});
