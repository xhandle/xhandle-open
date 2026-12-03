import {searchArchitectureScopes} from './useArchitectureScopeQuickSearch';
const rows = Array.from({length: 5000}, (_, index) => ({traceId: `trace-${index}`, fromFunction: `Producer ${index}`, toFunction: `Receiver ${index}`, controlAction: `Dispatch ${index}`, architecture: {subsystem: 'System', csci: `Component ${index % 10}`}}));
test('shared search finds unmounted functions and connections and keeps source identity', async () => {
  const openTarget = jest.fn(), openScope = jest.fn(), signal = new AbortController().signal;
  const options = {rows, groups: [], openTarget, openScope, storageKey: 'synthetic', signal};
  const matches = await searchArchitectureScopes({...options, query: 'Producer 4999'});
  const node = matches.find(item => item.kind === 'Diagram node');
  node.activate();expect(openTarget).toHaveBeenCalledWith(expect.objectContaining({nodeId: 'n:Producer 4999', traceId: 'trace-4999', rowIndex: 4999}));
  const edges = await searchArchitectureScopes({...options, query: 'Dispatch 4999'});
  edges[0].activate();expect(openTarget).toHaveBeenLastCalledWith(expect.objectContaining({type: 'edge', rowIndex: 4999}));
});
test('scope search includes groups beyond the browsing window; broad matches and cancellation are bounded', async () => {
  const groups = Array.from({length: 300}, (_, index) => ({key: `group-${index}`, label: `Component ${index}`, count: 10}));
  const openScope = jest.fn(), controller = new AbortController();
  const options = {rows, groups, openScope, openTarget: jest.fn(), signal: controller.signal};
  const scoped = await searchArchitectureScopes({...options, query: 'Component 299'});
  scoped[0].activate();expect(openScope).toHaveBeenCalledWith('group-299');
  expect((await searchArchitectureScopes({...options, query: 'Component'})).length).toBe(200);
  controller.abort();expect(await searchArchitectureScopes({...options, query: 'Producer'})).toEqual([]);
});
test('stale search results cannot navigate a replaced or hidden workspace', async () => {
  let available = true;const openTarget = jest.fn();
  const result = await searchArchitectureScopes({rows, groups: [], query: 'Producer 4999', signal: new AbortController().signal, openTarget, available: () => available});
  available = false;result[0].activate();expect(openTarget).not.toHaveBeenCalled();
});
