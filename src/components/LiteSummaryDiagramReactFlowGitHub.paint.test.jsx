import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { IDBFactory } from 'fake-indexeddb';
import { readFileSync } from 'fs';
import { serialize, deserialize } from 'v8';
import ScopedDiagram, {ArchitectureCanvas as Diagram} from './LiteSummaryDiagramReactFlowGitHub';
import FunctionalDiagram from './LiteSummaryDiagramReactFlow';
import { architectureDiagram } from '../features/design-management/artifacts/architectureSources';
import { architecturePages } from '../features/design-management/artifacts/architecturePages';
import {createDiagramHazardIndex} from '../features/code-architecture-hazard-analysis/diagramHazardIndex';

// Exercise the actual CBA component, React Flow edge wrappers/marker definitions,
// and SVG edge components. Only browser geometry/observation is supplied by the
// test: jsdom has no layout engine. Real browser raster cost is measured by the
// production-App diagnostic, not inferred from these DOM checks.
const architecture = csc => ({ subsystem: 'Control', csci: 'Application', csc, csu: `${csc} unit` });
const rows = [
  { fromNodeId: 'paint-a', toNodeId: 'paint-b', edgeId: 'paint-command', fromFunction: 'Plan', toFunction: 'Control', controlAction: 'Command', fromFile: 'plan.cpp', toFile: 'control.cpp', fromArchitecture: architecture('Planning'), toArchitecture: architecture('Execution') },
  { fromNodeId: 'paint-b', toNodeId: 'paint-a', edgeId: 'paint-feedback', fromFunction: 'Control', toFunction: 'Plan', controlAction: 'Feedback', fromFile: 'control.cpp', toFile: 'plan.cpp', fromArchitecture: architecture('Execution'), toArchitecture: architecture('Planning') },
];
const storageKey = 'cba:paint-regression:fixture/repo';
const originalGlobals = { indexedDB: global.indexedDB, structuredClone: global.structuredClone, ResizeObserver: global.ResizeObserver, DOMMatrixReadOnly: window.DOMMatrixReadOnly, getBBox: SVGElement.prototype.getBBox, elementsFromPoint: document.elementsFromPoint };
let host, root, darkStyles, navigationStyles, functionalNavigationStyles;

function bounds(element) {
  const value = (property, fallback) => {
    const css = element.style?.[property] || '';
    return css.endsWith('%') ? fallback : parseFloat(css) || fallback;
  };
  const isHandle = element.classList?.contains('react-flow__handle');
  const isNode = element.classList?.contains('react-flow__node');
  const width = value('width', isHandle ? 10 : isNode ? 240 : 800);
  const height = value('height', isHandle ? 10 : isNode ? 96 : 600);
  return { x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON() {} };
}

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.indexedDB = new IDBFactory();
  global.structuredClone = value => deserialize(serialize(value));
  localStorage.clear();
  global.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.targets = new Set(); }
    observe(target) {
      this.targets.add(target);
      queueMicrotask(() => {
        if (this.targets.has(target)) this.callback([{ target, contentRect: bounds(target) }]);
      });
    }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  };
  window.DOMMatrixReadOnly = class {
    constructor(transform) { this.m22 = Number(String(transform).match(/scale\(([^)]+)\)/)?.[1]) || 1; }
  };
  SVGElement.prototype.getBBox = function () { return { x: 0, y: 0, width: this.textContent.length * 7, height: 14 }; };
  jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function () { return bounds(this).width; });
  jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () { return bounds(this).height; });
  jest.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function () { return bounds(this).width; });
  jest.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function () { return bounds(this).height; });
  jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () { return bounds(this); });
  // The shared theme may style label chrome, but must never repaint authored paths.
  const css = readFileSync(require.resolve('../index.css'), 'utf8');
  const darkRule = css.match(/\.dark \.react-flow__edge-path\s*\{[^}]+\}/)?.[0];
  expect(darkRule).toBeUndefined();
  darkStyles = document.createElement('style');
  darkStyles.textContent = css.match(/html\.dark \.react-flow__edge-text\s*\{[^}]+\}/)?.[0] || '';
  document.head.appendChild(darkStyles);
  navigationStyles = document.createElement('style');
  navigationStyles.textContent = readFileSync(require.resolve('./csuNavigation.css'), 'utf8');
  document.head.appendChild(navigationStyles);
  functionalNavigationStyles = document.createElement('style');
  functionalNavigationStyles.textContent = readFileSync(require.resolve('./functionalViewportNavigation.css'), 'utf8');
  document.head.appendChild(functionalNavigationStyles);
  host = document.createElement('div');
  host.style.cssText = 'width:800px;height:600px';
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  darkStyles.remove();
  navigationStyles.remove();
  functionalNavigationStyles.remove();
  document.documentElement.classList.remove('dark');
  jest.restoreAllMocks();
  global.indexedDB = originalGlobals.indexedDB;
  global.structuredClone = originalGlobals.structuredClone;
  global.ResizeObserver = originalGlobals.ResizeObserver;
  window.DOMMatrixReadOnly = originalGlobals.DOMMatrixReadOnly;
  if (originalGlobals.getBBox) SVGElement.prototype.getBBox = originalGlobals.getBBox;
  else delete SVGElement.prototype.getBBox;
  if (originalGlobals.elementsFromPoint) document.elementsFromPoint = originalGlobals.elementsFromPoint;
  else delete document.elementsFromPoint;
});

async function mount(abstraction = 'detailed', onOuterDoubleClick, options = {}) {
  const DiagramView = options.scoped ? ScopedDiagram : Diagram;
  const modelRows = options.rows || rows;
  const expectedEdges = options.expectedEdges ?? 2;
  await act(async () => {
    const Wrapper = options.strict ? React.StrictMode : React.Fragment;
    root.render(<Wrapper><div onDoubleClick={onOuterDoubleClick}><DiagramView {...options.hazardProps} rows={modelRows} storageKey={options.storageKey || storageKey} architectureMode reviewMode={options.reviewMode} allowLayoutChanges={options.allowLayoutChanges} canvasToolsTarget={options.canvasToolsTarget} architectureAbstraction={abstraction} onNavigateAbstraction={options.onNavigateAbstraction} includeFiles={options.includeFiles} preserveLayoutOnMount={options.preserveLayoutOnMount} cleanOnceKey={options.cleanOnceKey} onCleanApplied={options.onCleanApplied} /></div></Wrapper>);
  });
  // IndexedDB and React Flow dimension observation settle asynchronously.
  for (let attempt = 0; attempt < 30 && host.querySelectorAll('.react-flow__edge-path').length !== expectedEdges; attempt += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  expect(host.querySelectorAll('.react-flow__edge-path')).toHaveLength(expectedEdges);
}

const paths = () => [...host.querySelectorAll('.react-flow__edge-path')];
const geometry = () => [...host.querySelectorAll('.react-flow__node')].map(node => [node.dataset.id, node.style.transform]).sort();

test('the CSCI overview prepares paged hazards and releases the scan when it closes', async () => {
  const request = jest.spyOn(require('../features/code-architecture-hazard-analysis/requestHazardRows'), 'default')
    .mockImplementation((_, {signal}) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), {once: true});
    }));
  try {
    await mount('detailed', undefined, {scoped: true, expectedEdges: 0,
      hazardProps: {hazardRunDescriptor: {id: 'paged-overview-fixture'}}});
    expect(host.querySelector('[aria-label="Architecture explorer"]')).not.toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    const signal = request.mock.calls[0][1].signal;
    await act(async () => root.render(null));
    expect(signal.aborted).toBe(true);
  } finally { request.mockRestore(); }
});

test('CSC source canvas and artifact capture retain shared relationship allocations', async () => {
  const modelRows = [
    { fromFunction: 'A', toFunction: 'B', architecture: architecture('Planning') },
    { fromFunction: 'B', toFunction: 'C', architecture: architecture('Execution') },
    { fromFunction: 'C', toFunction: 'D', architecture: { ...architecture('Interfaces'), subsystem: 'Sensors' } },
    { fromFunction: 'D', toFunction: 'A', architecture: architecture('Planning') },
  ].map((row, i) => ({ ...row, traceId: `shared-${i}`, controlAction: `Call ${i}` }));
  await mount('csc', undefined, { rows: modelRows, expectedEdges: 3 });
  const sourceGeometry = geometry();
  expect(sourceGeometry.some(([id]) => id === 'box:csc:Control::Application::Planning')).toBe(true);
  await act(async () => { root.render(null); });
  const saved = architectureDiagram({ projectId: 'p', repoId: 'repo', workspaceType: 'code-architecture', abstraction: 'csc' }, modelRows)[0];
  expect(architecturePages(saved)).toHaveLength(1);
  expect(saved.snapshot.nodes).toHaveLength(3);
  expect(saved.snapshot.nodes.some(node => node.id.startsWith('unallocated:'))).toBe(false);
  const retained = [...saved.snapshot.edges.flatMap(edge => edge.relationships), ...saved.snapshot.nodes.flatMap(node => node.internalRelationships)];
  expect(retained.map(edge => edge.id).sort()).toEqual(modelRows.map(row => row.traceId).sort());

});

test.each([['Functions', 'detailed'], ['CSCI', 'csci']])('navigator reveals a %s target from the subsystem abstraction', async (group, level) => {
  jest.spyOn(Element.prototype, 'getClientRects').mockImplementation(function () { return [bounds(this)]; });
  const navigate = jest.fn();
  await mount('subsystem', undefined, { expectedEdges: 0, onNavigateAbstraction: navigate });
  for (let attempt = 0; attempt < 30 && !host.querySelector('.react-flow__node'); attempt += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  const entries = [];
  act(() => window.dispatchEvent(new CustomEvent('xhandle:quick-search-collect', { detail: { entries } })));
  const target = entries.find(entry => entry.navigator?.group === group);
  expect(target).toBeTruthy();
  act(() => target.activate());
  expect(navigate).toHaveBeenCalledWith(level);
  await mount(level, undefined, { expectedEdges: level === 'detailed' ? 2 : 0, onNavigateAbstraction: navigate });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 150)); });
  const node = [...host.querySelectorAll('.react-flow__node')].find(item => item.dataset.id === target.navigator.identity);
  expect(node).toBeTruthy();
  expect(node.classList.contains('selected')).toBe(true);
});

test('navigator respects CBA file filters while exposing finer abstraction levels', async () => {
  jest.spyOn(Element.prototype, 'getClientRects').mockImplementation(function () { return [bounds(this)]; });
  await mount('subsystem', undefined, { expectedEdges: 0, onNavigateAbstraction: jest.fn(), includeFiles: ['plan.cpp'] });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
  const entries = [];
  act(() => window.dispatchEvent(new CustomEvent('xhandle:quick-search-collect', { detail: { entries } })));
  const functions = entries.filter(entry => entry.navigator?.group === 'Functions');
  expect(functions.map(entry => entry.label)).toEqual(['Plan']);
});
const paint = path => ({ opacity: Number(getComputedStyle(path).opacity), strokeOpacity: Number(getComputedStyle(path).strokeOpacity) });
const color = value => {
  const channels = String(value).match(/[\d.]+/g)?.map(Number);
  return channels?.length === 3 ? [...channels, 1] : channels;
};
function marker(path, end = 'end') {
  const reference = path.getAttribute(`marker-${end}`);
  const id = reference?.replace(/^url\(['"]?#/, '').replace(/['"]?\)$/, '');
  const definition = document.getElementById(id);
  expect(definition?.tagName.toLowerCase()).toBe('marker');
  const glyph = definition.querySelector('polyline');
  expect(glyph).not.toBeNull();
  expect(color(glyph.style.fill)).toEqual(color(glyph.style.stroke));
  return color(glyph.style.fill);
}
async function click(element) {
  expect(element).not.toBeNull();
  await act(async () => { element.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

async function savePositions(positions, key = storageKey) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('xhandle', 4);
    request.onupgradeneeded = () => {
      for (const name of ['code_index', 'copilot_baseline', 'diagram_positions']) {
        request.result.createObjectStore(name, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('diagram_positions', 'readwrite');
      transaction.objectStore('diagram_positions').put({ key, value: Object.entries(positions) });
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

function absoluteFunctionPositions() {
  // React Flow renders nested nodes at absolute coordinates; the model's
  // node.position is relative to rebuilt architecture containers.
  return Object.fromEntries([...host.querySelectorAll('.react-flow__node-bidirectional')].map(node => {
    const match = node.style.transform.match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)/);
    expect(match).not.toBeNull();
    return [node.dataset.id, { x: Number(match[1]), y: Number(match[2]) }];
  }));
}

test('initial CBA reopening restores saved absolute positions while explicit Arrange recomputes the hierarchy', async () => {
  const saved = { 'paint-a': { x: 1380, y: -240 }, 'paint-b': { x: -530, y: 910 } };
  await savePositions(saved);
  const onCleanApplied = jest.fn();
  const options = { preserveLayoutOnMount: true, onCleanApplied, cleanOnceKey: 'initial-reopen' };
  await mount('detailed', undefined, options);
  expect(onCleanApplied).toHaveBeenCalledWith('initial-reopen');
  expect(absoluteFunctionPositions()).toEqual(saved);
  expect(host.querySelectorAll('.react-flow__node-groupBox').length).toBeGreaterThan(0);

  await mount('detailed', undefined, { ...options, cleanOnceKey: 'clean-explicit-arrange' });
  expect(onCleanApplied).toHaveBeenCalledWith('clean-explicit-arrange');
  const arranged = absoluteFunctionPositions();
  expect(Object.keys(arranged).sort()).toEqual(Object.keys(saved).sort());
  for (const [id, position] of Object.entries(arranged)) {
    expect(position).not.toEqual(saved[id]);
    expect(Number.isFinite(position.x) && Number.isFinite(position.y)).toBe(true);
  }
  expect(new Set(paths().map(path => path.closest('.react-flow__edge').dataset.testid))).toEqual(new Set(['rf__edge-paint-command', 'rf__edge-paint-feedback']));
});

test.each([['new', {}], ['partially saved', { 'paint-a': { x: 1380, y: -240 } }]])('%s CBA layouts arrange all nodes when saved position IDs are incomplete', async (_label, saved) => {
  await savePositions(saved);
  const onCleanApplied = jest.fn();
  await mount('detailed', undefined, { preserveLayoutOnMount: true, cleanOnceKey: 'initial-incomplete', onCleanApplied });
  expect(onCleanApplied).toHaveBeenCalledWith('initial-incomplete');
  const positions = absoluteFunctionPositions();
  expect(Object.keys(positions).sort()).toEqual(['paint-a', 'paint-b']);
  for (const position of Object.values(positions)) {
    expect(Number.isFinite(position.x) && Number.isFinite(position.y)).toBe(true);
  }
  expect(positions['paint-a']).not.toEqual({ x: 1380, y: -240 });
  expect(positions['paint-a']).not.toEqual(positions['paint-b']);
});

test('detailed edges keep stroke and arrow alpha without route-wide opacity; selection restores full paint', async () => {
  await mount();
  const before = geometry();
  const beforePaths = paths().map(path => path.getAttribute('d'));
  for (const path of paths()) {
    expect(paint(path)).toEqual({ opacity: 1, strokeOpacity: 0.92 });
    expect(marker(path)).toEqual([45, 125, 254, 0.92]);
  }
  expect(host.textContent).toContain('Command');
  const command = () => host.querySelector('[data-testid="rf__edge-paint-command"] .react-flow__edge-path');
  await click(command());
  expect(paint(command())).toEqual({ opacity: 1, strokeOpacity: 1 });
  expect(marker(command())).toEqual([45, 125, 254, 1]);
  await click(host.querySelector('.react-flow__pane'));
  expect(paint(command())).toEqual({ opacity: 1, strokeOpacity: 0.92 });
  expect(paths().map(path => path.getAttribute('d'))).toEqual(beforePaths);
  expect(geometry()).toEqual(before);
});

test.each(['detailed', 'csc'])('%s paint alpha and authored color survive dark appearance without global stroke overrides', async abstraction => {
  await mount(abstraction);
  const alpha = abstraction === 'detailed' ? 0.92 : 0.58;
  const before = paths().map(path => path.getAttribute('d'));
  document.documentElement.classList.add('dark');
  const rule = darkStyles.sheet.cssRules[0];
  expect(rule.style.getPropertyPriority('stroke')).toBe('');
  // Theme changes preserve the paint and alpha supplied by the diagram.
  for (const path of paths()) {
    expect(paint(path)).toEqual({ opacity: 1, strokeOpacity: alpha });
    expect(path.style.strokeOpacity).toBe(String(alpha));
    expect(marker(path)).toEqual([45, 125, 254, alpha]);
  }
  expect(paths().map(path => path.getAttribute('d'))).toEqual(before);
});

test.each(['detailed', 'csc'])('%s bidirectional aggregation paints both arrowheads at the idle alpha and expands intact', async abstraction => {
  await mount(abstraction);
  const alpha = abstraction === 'detailed' ? 0.92 : 0.58;
  const before = geometry();
  const toggle = host.querySelector('button[aria-label="Toggle all bidirectional edge bundles"]');
  await click(toggle);
  expect(paths()).toHaveLength(1);
  const bundle = paths()[0];
  expect(paint(bundle)).toEqual({ opacity: 1, strokeOpacity: alpha });
  expect(marker(bundle, 'start')).toEqual([122, 55, 255, alpha]);
  expect(marker(bundle, 'end')).toEqual([122, 55, 255, alpha]);
  await click(toggle);
  expect(paths()).toHaveLength(2);
  expect(geometry()).toEqual(before);
  for (const path of paths()) expect(marker(path)).toEqual([45, 125, 254, alpha]);
});

test.each([[false, 'wrapper'], [false, 'content'], [true, 'wrapper'], [true, 'content']])('reviewMode=%s: double-clicking function %s opens its details above an underlying edge and stops at the diagram', async (reviewMode, targetKind) => {
  const onOuterDoubleClick = jest.fn();
  await mount('detailed', onOuterDoubleClick, { reviewMode });
  const node = host.querySelector('[data-testid="rf__node-paint-a"]');
  const target = targetKind === 'content' ? node.querySelector('.x-node') : node;
  const underlyingEdge = host.querySelector('[data-testid="rf__edge-paint-command"] .react-flow__edge-path');
  document.elementsFromPoint = jest.fn(() => [target, node, underlyingEdge]);
  await act(async () => {
    target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: 40, clientY: 30 }));
  });
  expect(host.querySelector('h3')?.textContent).toBe(reviewMode ? 'Node Details' : 'Edit Node');
  expect(host.querySelector('input[type="text"]')?.value).toBe('Plan');
  expect(host.querySelector('input[type="text"]')?.disabled).toBe(reviewMode);
  expect(host.textContent).toContain('plan.cpp');
  expect(onOuterDoubleClick).not.toHaveBeenCalled();
});

test.each([false, true])('reviewMode=%s: double-clicking an edge still opens that edge and does not reach an outer workspace handler', async reviewMode => {
  const onOuterDoubleClick = jest.fn();
  await mount('detailed', onOuterDoubleClick, { reviewMode });
  const edge = host.querySelector('[data-testid="rf__edge-paint-command"] .react-flow__edge-path');
  document.elementsFromPoint = jest.fn(() => [edge]);
  await act(async () => {
    edge.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: 40, clientY: 30 }));
  });
  expect(host.querySelector('h3')?.textContent).toBe(reviewMode ? 'Edge Details' : 'Edit Edge');
  expect(host.querySelector('input[type="text"]')?.value).toBe('Command');
  expect(host.querySelector('input[type="text"]')?.disabled).toBe(reviewMode);
  expect(onOuterDoubleClick).not.toHaveBeenCalled();
});

test('large CSU promotion and hidden labels reset on interruption, scope replacement and unmount without retaining listeners', async () => {
  const windowAdd = jest.spyOn(window, 'addEventListener');
  const windowRemove = jest.spyOn(window, 'removeEventListener');
  const documentAdd = jest.spyOn(document, 'addEventListener');
  const documentRemove = jest.spyOn(document, 'removeEventListener');
  const largeRows = Array.from({ length: 500 }, (_, index) => ({ ...rows[index % rows.length], edgeId: `paint-large-${index}`, controlAction: `Command ${index}` }));
  const options = { rows: largeRows, expectedEdges: 500 };
  await mount('detailed', undefined, options);
  const canvas = host.querySelector('.x-csu-large');
  const viewport = canvas.querySelector('.react-flow__viewport');
  const labels = canvas.querySelector('.react-flow__edgelabel-renderer');
  const before = geometry();
  const beforePaths = paths().map(path => path.getAttribute('d'));
  const resetHandlers = () => windowAdd.mock.calls
    .filter(([type, callback]) => type === 'blur'
      && windowAdd.mock.calls.some(([event, handler]) => event === 'pointercancel' && handler === callback)
      && documentAdd.mock.calls.some(([event, handler]) => event === 'visibilitychange' && handler === callback))
    .map(([, callback]) => callback);
  expect(resetHandlers()).toHaveLength(1);
  const firstHandler = resetHandlers()[0];
  const releaseListeners = () => windowAdd.mock.calls.filter(([type, , capture]) => ['mouseup', 'touchend'].includes(type) && capture === true);
  const firstReleaseListeners = releaseListeners();
  expect(firstReleaseListeners).toHaveLength(2);
  const expectIdle = () => {
    expect(canvas.hasAttribute('data-viewport-moving')).toBe(false);
    expect(getComputedStyle(viewport).willChange).not.toBe('transform');
    expect(getComputedStyle(labels).visibility).not.toBe('hidden');
  };
  const markMoving = () => {
    // Trusted D3 move-start/end are covered by the production-App diagnostic.
    // Set the existing presentation boundary to isolate cancellation cleanup.
    canvas.setAttribute('data-viewport-moving', '');
    expect(getComputedStyle(viewport).willChange).toBe('transform');
    expect(getComputedStyle(labels).visibility).toBe('hidden');
  };
  expectIdle();
  for (const [target, type] of [[window, 'blur'], [window, 'pointercancel'], [document, 'visibilitychange']]) {
    markMoving();
    await act(async () => { target.dispatchEvent(new Event(type)); });
    expectIdle();
  }
  expect(geometry()).toEqual(before);
  expect(paths().map(path => path.getAttribute('d'))).toEqual(beforePaths);
  markMoving();
  await mount('detailed', undefined, { ...options, storageKey: `${storageKey}:other-repository` });
  expectIdle();
  expect(windowRemove).toHaveBeenCalledWith('blur', firstHandler);
  expect(windowRemove).toHaveBeenCalledWith('pointercancel', firstHandler);
  expect(documentRemove).toHaveBeenCalledWith('visibilitychange', firstHandler);
  for (const [type, handler, capture] of firstReleaseListeners) expect(windowRemove).toHaveBeenCalledWith(type, handler, capture);
  const lastHandler = resetHandlers().at(-1);
  expect(lastHandler).not.toBe(firstHandler);
  const lastReleaseListeners = releaseListeners().slice(-2);
  markMoving();
  await act(async () => { root.render(null); });
  expect(canvas.hasAttribute('data-viewport-moving')).toBe(false);
  expect(windowRemove).toHaveBeenCalledWith('blur', lastHandler);
  expect(windowRemove).toHaveBeenCalledWith('pointercancel', lastHandler);
  expect(documentRemove).toHaveBeenCalledWith('visibilitychange', lastHandler);
  for (const [type, handler, capture] of lastReleaseListeners) expect(windowRemove).toHaveBeenCalledWith(type, handler, capture);
});

test('small CSU diagrams retain labels and do not request the transient compositor layer', async () => {
  await mount();
  expect(host.querySelector('.x-csu-large')).toBeNull();
  const viewport = host.querySelector('.react-flow__viewport');
  const labels = host.querySelector('.react-flow__edgelabel-renderer');
  host.setAttribute('data-viewport-moving', '');
  expect(getComputedStyle(viewport).willChange).not.toBe('transform');
  expect(getComputedStyle(labels).visibility).not.toBe('hidden');
});

test('a delayed React Flow end callback cannot retire presentation during a newer held pan', async () => {
  const largeRows = Array.from({ length: 500 }, (_, index) => ({ ...rows[index % rows.length], edgeId: `paint-restart-${index}` }));
  await mount('detailed', undefined, { rows: largeRows, expectedEdges: 500 });
  // Let initial fit/resize work settle before controlling the two real D3
  // gestures. React Flow itself delays onMoveEnd by 150 ms for panOnScroll;
  // this exercises that delayed callback, not a direct mocked prop call.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  const canvas = host.querySelector('.x-csu-large');
  const pane = canvas.querySelector('.react-flow__pane');
  const viewport = canvas.querySelector('.react-flow__viewport');
  const labels = canvas.querySelector('.react-flow__edgelabel-renderer');
  const mouse = (target, type, x, y, buttons) => act(() => target.dispatchEvent(new MouseEvent(type, {
    bubbles: true, cancelable: true, view: window, button: 1, buttons, clientX: x, clientY: y,
  })));
  const advance = async milliseconds => act(async () => { jest.advanceTimersByTime(milliseconds); });
  const expectMoving = () => {
    expect(canvas.hasAttribute('data-viewport-moving')).toBe(true);
    expect(getComputedStyle(viewport).willChange).toBe('transform');
    expect(getComputedStyle(labels).visibility).toBe('hidden');
  };
  jest.useFakeTimers();
  try {
    const initialTransform = viewport.style.transform;
    mouse(pane, 'mousedown', 350, 190, 4);
    mouse(window, 'mousemove', 390, 210, 4);
    expect(viewport.style.transform).not.toBe(initialTransform);
    expectMoving();
    mouse(window, 'mouseup', 390, 210, 0);
    await advance(50);
    // The first end callback is still waiting inside React Flow here.
    const beforeRestart = viewport.style.transform;
    mouse(pane, 'mousedown', 390, 210, 4);
    mouse(window, 'mousemove', 470, 250, 4);
    expect(viewport.style.transform).not.toBe(beforeRestart);
    await advance(350);
    expectMoving();
    mouse(window, 'mouseup', 470, 250, 0);
    await advance(350);
    expect(canvas.hasAttribute('data-viewport-moving')).toBe(false);
    expect(getComputedStyle(viewport).willChange).not.toBe('transform');
    expect(getComputedStyle(labels).visibility).not.toBe('hidden');
  } finally {
    mouse(window, 'mouseup', 470, 250, 0);
    jest.useRealTimers();
  }
});

async function mountFunctionalNavigation(key, edgeCount) {
  localStorage.setItem(key, JSON.stringify([
    ['n:Plan', { position: { x: 100, y: 100 } }],
    ['n:Control', { position: { x: 500, y: 100 } }],
  ]));
  localStorage.setItem(`${key}:initial-layout:v1`, 'complete');
  localStorage.setItem(`${key}:viewport:v1`, JSON.stringify({ x: 25, y: 30, zoom: 0.8 }));
  localStorage.setItem(`${key}:edge-aggregation:v1`, JSON.stringify({ aggregateAll: false, aggregateBidirectionalAll: false }));
  const modelRows = Array.from({ length: edgeCount }, (_, index) => ({ ...rows[0], controlAction: `Command ${index}` }));
  await act(async () => { root.render(<FunctionalDiagram rows={modelRows} storageKey={key} />); });
  for (let attempt = 0; attempt < 30 && paths().length !== edgeCount; attempt += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  expect(paths()).toHaveLength(edgeCount);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
}

const panMouse = (target, type, x, y, buttons) => act(() => target.dispatchEvent(new MouseEvent(type, {
  bubbles: true, cancelable: true, view: window, button: 1, buttons, clientX: x, clientY: y,
})));
const viewportWheel = (target, ctrlKey, deltaY = -20) => act(() => target.dispatchEvent(new WheelEvent('wheel', {
  bubbles: true, cancelable: true, view: window, clientX: 390, clientY: 210, deltaY, ctrlKey,
})));
const advancePanTimers = async milliseconds => act(async () => { jest.advanceTimersByTime(milliseconds); });
function renderedViewport(viewport) {
  const match = viewport.style.transform.match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/);
  expect(match).not.toBeNull();
  return { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) };
}

test('CBA pinch reads the viewport extent before changing motion styles', async () => {
  const modelRows = Array.from({ length: 500 }, (_, index) => ({ ...rows[index % rows.length], edgeId: `paint-pinch-${index}` }));
  await mount('detailed', undefined, { rows: modelRows, expectedEdges: 500 });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  const canvas = host.querySelector('.x-csu-large');
  const viewport = canvas.querySelector('.react-flow__viewport');
  const renderer = canvas.querySelector('.react-flow__renderer');
  const reads = [];
  jest.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function () {
    if (this === renderer) reads.push(canvas.hasAttribute('data-viewport-moving'));
    return bounds(this).width;
  });
  const before = renderedViewport(viewport);
  viewportWheel(canvas.querySelector('.react-flow__pane'), true);
  expect(renderedViewport(viewport).zoom).toBeGreaterThan(before.zoom);
  expect(reads.length).toBeGreaterThan(0);
  expect(reads).not.toContain(true);
  expect(canvas.hasAttribute('data-viewport-moving')).toBe(true);
});

test('overview pinch animates the actual React Flow camera without repeated motion-time extent reads', async () => {
  const modelRows = Array.from({ length: 500 }, (_, index) => ({ ...rows[index % rows.length], edgeId: `smooth-pinch-${index}` }));
  await mount('detailed', undefined, { rows: modelRows, expectedEdges: 500 });
  const canvas = host.querySelector('.x-csu-large'), pane = canvas.querySelector('.react-flow__pane');
  const viewport = canvas.querySelector('.react-flow__viewport'), renderer = canvas.querySelector('.react-flow__renderer');
  viewportWheel(pane, true, 10000);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
  expect(renderedViewport(viewport).zoom).toBeCloseTo(.15, 8);
  const reads = [];
  jest.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function () {
    if (this === renderer) reads.push(canvas.hasAttribute('data-viewport-moving'));
    return bounds(this).width;
  });
  jest.useFakeTimers();
  try {
    const before = renderedViewport(viewport);
    viewportWheel(pane, true, -100);
    await advancePanTimers(20);
    const intermediate = renderedViewport(viewport);
    expect(intermediate.zoom).toBeGreaterThan(before.zoom);
    expect(canvas.hasAttribute('data-pinch-animating')).toBe(true);
    await advancePanTimers(600);
    expect(renderedViewport(viewport).zoom).toBeGreaterThan(intermediate.zoom);
    expect(reads.length).toBeGreaterThan(0); expect(reads).not.toContain(true);
    expect(canvas.hasAttribute('data-pinch-animating')).toBe(false);
    expect(canvas.hasAttribute('data-viewport-moving')).toBe(false);
  } finally { jest.useRealTimers(); }
});

test.each([
  ['Functional', 'minimum', 0.15, 10000],
  ['Functional', 'maximum', 1.8, -10000],
  ['CBA', 'minimum', 0.15, 10000],
  ['CBA', 'maximum', 1.8, -10000],
])('%s no-op wheel at the %s zoom limit restores idle presentation', async (kind, _limit, zoom, deltaY) => {
  if (kind === 'Functional') {
    await mountFunctionalNavigation('diagram:paint-regression:zoom-bound', 500);
  } else {
    const modelRows = Array.from({ length: 500 }, (_, index) => ({ ...rows[index % rows.length], edgeId: `paint-bound-${index}` }));
    await mount('detailed', undefined, { rows: modelRows, expectedEdges: 500 });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  }
  const canvas = host.querySelector(kind === 'Functional' ? '.project-functional-diagram' : '.x-csu-large');
  const pane = canvas.querySelector('.react-flow__pane');
  const viewport = canvas.querySelector('.react-flow__viewport');
  const labels = canvas.querySelector('.react-flow__edgelabel-renderer');
  const expectIdle = () => {
    expect(canvas.hasAttribute('data-viewport-moving')).toBe(false);
    expect(getComputedStyle(viewport).willChange).not.toBe('transform');
    expect(getComputedStyle(labels).visibility).not.toBe('hidden');
  };
  jest.useFakeTimers();
  try {
    const initial = renderedViewport(viewport);
    if (initial.zoom !== zoom) {
      viewportWheel(pane, true, deltaY);
      expect(renderedViewport(viewport).zoom).toBe(zoom);
      expect(canvas.hasAttribute('data-viewport-moving')).toBe(true);
      expect(getComputedStyle(viewport).willChange).toBe('transform');
      await advancePanTimers(350);
      expectIdle();
    }
    const atLimit = renderedViewport(viewport);
    // D3 still emits start/zoom/end at this limit. React Flow suppresses
    // onMoveEnd when the resulting transform is unchanged.
    viewportWheel(pane, true, deltaY);
    expect(renderedViewport(viewport)).toEqual(atLimit);
    await advancePanTimers(350);
    expectIdle();
  } finally {
    jest.useRealTimers();
  }
});

test.each(['Functional', 'CBA'])('%s no-motion mouse release restores idle presentation without timing out a held press', async kind => {
  if (kind === 'Functional') {
    await mountFunctionalNavigation('diagram:paint-regression:stationary-mouse', 500);
  } else {
    const modelRows = Array.from({ length: 500 }, (_, index) => ({ ...rows[index % rows.length], edgeId: `paint-stationary-${index}` }));
    await mount('detailed', undefined, { rows: modelRows, expectedEdges: 500 });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  }
  const canvas = host.querySelector(kind === 'Functional' ? '.project-functional-diagram' : '.x-csu-large');
  const viewport = canvas.querySelector('.react-flow__viewport');
  const before = renderedViewport(viewport);
  jest.useFakeTimers();
  try {
    panMouse(canvas.querySelector('.react-flow__pane'), 'mousedown', 390, 210, 4);
    await advancePanTimers(350);
    expect(renderedViewport(viewport)).toEqual(before);
    expect(canvas.hasAttribute('data-viewport-moving')).toBe(kind === 'CBA');
    panMouse(window, 'mouseup', 390, 210, 0);
    await advancePanTimers(350);
    expect(renderedViewport(viewport)).toEqual(before);
    expect(canvas.hasAttribute('data-viewport-moving')).toBe(false);
    expect(getComputedStyle(viewport).willChange).not.toBe('transform');
    expect(getComputedStyle(canvas.querySelector('.react-flow__edgelabel-renderer')).visibility).not.toBe('hidden');
  } finally {
    panMouse(window, 'mouseup', 390, 210, 0);
    jest.useRealTimers();
  }
});

test('small functional diagrams pan, zoom and persist the viewport without transient promotion', async () => {
  const key = 'diagram:paint-regression:small-navigation';
  await mountFunctionalNavigation(key, 1);
  const canvas = host.querySelector('.project-functional-diagram');
  const viewport = canvas.querySelector('.react-flow__viewport');
  const initial = renderedViewport(viewport);
  jest.useFakeTimers();
  try {
    panMouse(canvas.querySelector('.react-flow__pane'), 'mousedown', 350, 190, 4);
    panMouse(window, 'mousemove', 390, 210, 4);
    expect(renderedViewport(viewport)).not.toEqual(initial);
    expect(canvas.hasAttribute('data-viewport-moving')).toBe(false);
    expect(getComputedStyle(viewport).willChange).not.toBe('transform');
    panMouse(window, 'mouseup', 390, 210, 0);
    await advancePanTimers(350);
    const beforeZoom = renderedViewport(viewport);
    viewportWheel(canvas.querySelector('.react-flow__pane'), true);
    expect(renderedViewport(viewport).zoom).not.toBe(beforeZoom.zoom);
    expect(canvas.hasAttribute('data-viewport-moving')).toBe(false);
    expect(getComputedStyle(viewport).willChange).not.toBe('transform');
    await advancePanTimers(350);
    expect(JSON.parse(localStorage.getItem(`${key}:viewport:v1`))).toEqual(renderedViewport(viewport));
  } finally {
    panMouse(window, 'mouseup', 390, 210, 0);
    jest.useRealTimers();
  }
});

test('large functional promotion follows scaling only, survives late D3 ends and cleans up without changing viewport saving', async () => {
  const windowAdd = jest.spyOn(window, 'addEventListener');
  const windowRemove = jest.spyOn(window, 'removeEventListener');
  const documentAdd = jest.spyOn(document, 'addEventListener');
  const documentRemove = jest.spyOn(document, 'removeEventListener');
  const key = 'diagram:paint-regression:large-navigation';
  await mountFunctionalNavigation(key, 500);
  const canvas = host.querySelector('.project-functional-diagram');
  const setAttribute = jest.spyOn(canvas, 'setAttribute');
  const removeAttribute = jest.spyOn(canvas, 'removeAttribute');
  const promotionCalls = spy => spy.mock.calls.filter(([name]) => name === 'data-viewport-moving').length;
  const pane = canvas.querySelector('.react-flow__pane');
  const viewport = canvas.querySelector('.react-flow__viewport');
  const labels = canvas.querySelector('.react-flow__edgelabel-renderer');
  const beforeGeometry = geometry();
  const beforePaths = paths().map(path => path.getAttribute('d'));
  const handlesBefore = canvas.querySelectorAll('.react-flow__handle').length;
  const resetHandlers = () => windowAdd.mock.calls
    .filter(([type, callback]) => type === 'blur'
      && windowAdd.mock.calls.some(([event, handler]) => event === 'pointercancel' && handler === callback)
      && documentAdd.mock.calls.some(([event, handler]) => event === 'visibilitychange' && handler === callback))
    .map(([, callback]) => callback);
  expect(resetHandlers()).toHaveLength(1);
  const resetHandler = resetHandlers()[0];
  const releaseListeners = () => windowAdd.mock.calls.filter(([type, , capture]) => ['mouseup', 'touchend'].includes(type) && capture === true);
  const firstReleaseListeners = releaseListeners();
  expect(firstReleaseListeners).toHaveLength(2);
  const expectPresentation = moving => {
    expect(canvas.hasAttribute('data-viewport-moving')).toBe(moving);
    if (moving) expect(getComputedStyle(viewport).willChange).toBe('transform');
    else expect(getComputedStyle(viewport).willChange).not.toBe('transform');
    expect(getComputedStyle(labels).visibility).not.toBe('hidden');
    expect(canvas.querySelectorAll('.react-flow__handle')).toHaveLength(handlesBefore);
  };
  expectPresentation(false);
  jest.useFakeTimers();
  try {
    const initial = renderedViewport(viewport);
    panMouse(pane, 'mousedown', 350, 190, 4);
    panMouse(window, 'mousemove', 390, 210, 4);
    expect(renderedViewport(viewport)).not.toEqual(initial);
    expect(renderedViewport(viewport).zoom).toBe(initial.zoom);
    expectPresentation(false);
    panMouse(window, 'mouseup', 390, 210, 0);
    await advancePanTimers(350);
    const beforeScroll = renderedViewport(viewport);
    viewportWheel(pane, false);
    expect(renderedViewport(viewport)).not.toEqual(beforeScroll);
    expect(renderedViewport(viewport).zoom).toBe(beforeScroll.zoom);
    expectPresentation(false);
    await advancePanTimers(350);
    viewportWheel(pane, true);
    expect(renderedViewport(viewport).zoom).not.toBe(beforeScroll.zoom);
    expectPresentation(true);
    expect(promotionCalls(setAttribute)).toBe(1);
    const removalsBeforePinchSequence = promotionCalls(removeAttribute);
    // panOnScroll makes every ctrl-wheel a separate scaleTo start/end. The
    // layer must survive those starts, rather than being recreated per input.
    for (const deltaY of [20, -20]) {
      await advancePanTimers(20);
      const previousZoom = renderedViewport(viewport).zoom;
      viewportWheel(pane, true, deltaY);
      expect(renderedViewport(viewport).zoom).not.toBe(previousZoom);
      expectPresentation(true);
      expect(promotionCalls(setAttribute)).toBe(1);
      expect(promotionCalls(removeAttribute)).toBe(removalsBeforePinchSequence);
    }
    await advancePanTimers(50);
    const beforeRestart = renderedViewport(viewport);
    panMouse(pane, 'mousedown', 390, 210, 4);
    // A pan starting before the zoom's delayed end must remove its hint now.
    expectPresentation(false);
    panMouse(window, 'mousemove', 470, 250, 4);
    expect(renderedViewport(viewport)).not.toEqual(beforeRestart);
    expect(renderedViewport(viewport).zoom).toBe(beforeRestart.zoom);
    expectPresentation(false);
    // Scale during the new held D3 gesture. Unlike standalone ctrl-wheel,
    // which starts/ends synchronously, this remains active across the old end.
    viewportWheel(pane, true);
    expect(renderedViewport(viewport).zoom).not.toBe(beforeRestart.zoom);
    expectPresentation(true);
    // React Flow's first 150 ms end callback arrives during the held second
    // gesture; it must not schedule retirement of the newer scaling layer.
    await advancePanTimers(350);
    expectPresentation(true);
    panMouse(window, 'mouseup', 470, 250, 0);
    await advancePanTimers(350);
    expectPresentation(false);
    expect(JSON.parse(localStorage.getItem(`${key}:viewport:v1`))).toEqual(renderedViewport(viewport));
    for (const [target, type] of [[window, 'blur'], [window, 'pointercancel'], [document, 'visibilitychange']]) {
      viewportWheel(pane, true);
      expectPresentation(true);
      await act(async () => { target.dispatchEvent(new Event(type)); });
      expectPresentation(false);
      await advancePanTimers(350);
      expectPresentation(false);
    }
  } finally {
    panMouse(window, 'mouseup', 470, 250, 0);
    jest.useRealTimers();
  }
  expect(geometry()).toEqual(beforeGeometry);
  expect(paths().map(path => path.getAttribute('d'))).toEqual(beforePaths);
  canvas.setAttribute('data-viewport-moving', '');
  await mountFunctionalNavigation(`${key}:next-project`, 500);
  expectPresentation(false);
  expect(windowRemove).toHaveBeenCalledWith('blur', resetHandler);
  expect(windowRemove).toHaveBeenCalledWith('pointercancel', resetHandler);
  expect(documentRemove).toHaveBeenCalledWith('visibilitychange', resetHandler);
  for (const [type, handler, capture] of firstReleaseListeners) expect(windowRemove).toHaveBeenCalledWith(type, handler, capture);
  const currentHandler = resetHandlers().at(-1);
  const lastReleaseListeners = releaseListeners().slice(-2);
  const releaseRemovalCounts = lastReleaseListeners.map(([type, handler, capture]) => windowRemove.mock.calls.filter(call => call[0] === type && call[1] === handler && call[2] === capture).length);
  const removalsBefore = windowRemove.mock.calls.filter(([type, handler]) => type === 'blur' && handler === currentHandler).length;
  canvas.setAttribute('data-viewport-moving', '');
  await act(async () => { root.render(null); });
  expect(canvas.hasAttribute('data-viewport-moving')).toBe(false);
  expect(windowRemove.mock.calls.filter(([type, handler]) => type === 'blur' && handler === currentHandler)).toHaveLength(removalsBefore + 1);
  expect(windowRemove).toHaveBeenCalledWith('pointercancel', currentHandler);
  expect(documentRemove).toHaveBeenCalledWith('visibilitychange', currentHandler);
  lastReleaseListeners.forEach(([type, handler, capture], index) => {
    expect(windowRemove.mock.calls.filter(call => call[0] === type && call[1] === handler && call[2] === capture)).toHaveLength(releaseRemovalCounts[index] + 1);
  });
});

test.each([
  ['default', null, [45, 125, 254, 0.92]],
  ['custom hex', '#123456', [18, 52, 86, 0.92]],
  ['existing alpha', 'rgba(18,52,86,0.4)', [18, 52, 86, 0.4]],
])('functional diagram preserves %s edge paint, selection, dark alpha and geometry', async (_name, savedColor, expectedMarker) => {
  const key = 'diagram:paint-regression:functional';
  const edgeId = 'e:n:Plan->n:Control-0';
  const functionalRows = [rows[0]];
  localStorage.setItem(key, JSON.stringify([
    ['n:Plan', { position: { x: 100, y: 100 } }],
    ['n:Control', { position: { x: 500, y: 100 } }],
  ]));
  localStorage.setItem(`${key}:initial-layout:v1`, 'complete');
  if (savedColor) localStorage.setItem(`${key}:edge-routing:v1`, JSON.stringify({ defaultStyle: 'rectangular', colors: { [edgeId]: savedColor } }));
  await act(async () => { root.render(<FunctionalDiagram rows={functionalRows} storageKey={key} />); });
  for (let attempt = 0; attempt < 30 && paths().length !== 1; attempt += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  expect(paths()).toHaveLength(1);
  const before = geometry();
  const beforePath = paths()[0].getAttribute('d');
  const usesFallback = savedColor?.startsWith('rgba');
  document.documentElement.classList.add('dark');
  if (usesFallback) {
    // Unknown/custom alpha remains on the existing paint path rather than
    // being reparsed, compounded or applied again to a custom marker.
    expect(paths()[0].style.opacity).toBe('0.92');
    expect(paths()[0].style.strokeOpacity).toBe('');
    expect(color(paths()[0].style.stroke)).toEqual(expectedMarker);
  } else {
    expect(paint(paths()[0])).toEqual({ opacity: 1, strokeOpacity: 0.92 });
  }
  expect(marker(paths()[0])).toEqual(expectedMarker);
  expect(host.textContent).toContain('Command');
  await click(paths()[0]);
  expect(paths()[0].style.opacity).toBe('1');
  if (!usesFallback) expect(paint(paths()[0])).toEqual({ opacity: 1, strokeOpacity: 1 });
  expect(marker(paths()[0])).toEqual(usesFallback ? expectedMarker : [...expectedMarker.slice(0, 3), 1]);
  await click(host.querySelector('.react-flow__pane'));
  expect(marker(paths()[0])).toEqual(expectedMarker);
  expect(paths()[0].getAttribute('d')).toBe(beforePath);
  expect(geometry()).toEqual(before);
  if (savedColor) expect(JSON.parse(localStorage.getItem(`${key}:edge-routing:v1`)).colors[edgeId]).toBe(savedColor);
});

test('functional undo and redo retain base custom paint without compounding idle alpha', async () => {
  const key = 'diagram:paint-regression:history';
  const edgeId = 'e:n:Plan->n:Control-0';
  const functionalRows = [rows[0]];
  localStorage.setItem(key, JSON.stringify([
    ['n:Plan', { position: { x: 100, y: 100 } }],
    ['n:Control', { position: { x: 500, y: 100 } }],
  ]));
  localStorage.setItem(`${key}:initial-layout:v1`, 'complete');
  localStorage.setItem(`${key}:edge-routing:v1`, JSON.stringify({ defaultStyle: 'rectangular', colors: { [edgeId]: '#123456' } }));
  await act(async () => { root.render(<FunctionalDiagram rows={functionalRows} storageKey={key} />); });
  for (let attempt = 0; attempt < 30 && paths().length !== 1; attempt += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  expect(paths()).toHaveLength(1);
  const initialGeometry = geometry();
  const initialPath = paths()[0].getAttribute('d');
  const assertPaint = alpha => {
    expect(paint(paths()[0])).toEqual({ opacity: 1, strokeOpacity: alpha });
    expect(marker(paths()[0])).toEqual([18, 52, 86, alpha]);
    expect(paths()[0].getAttribute('d')).toBe(initialPath);
    expect(JSON.parse(localStorage.getItem(`${key}:edge-routing:v1`)).colors[edgeId]).toBe('#123456');
  };
  assertPaint(0.92);
  // A real edit checkpoints React Flow's currently presented idle edges.
  await click(host.querySelector('button[title="Add note"]'));
  expect(host.querySelectorAll('.react-flow__node-note')).toHaveLength(1);
  for (let round = 0; round < 2; round += 1) {
    await click(paths()[0]);
    assertPaint(1);
    await click(host.querySelector('button[title="Undo last diagram change"]'));
    expect(host.querySelectorAll('.react-flow__node-note')).toHaveLength(0);
    expect(geometry()).toEqual(initialGeometry);
    assertPaint(0.92);
    await click(host.querySelector('button[title="Redo diagram change"]'));
    expect(host.querySelectorAll('.react-flow__node-note')).toHaveLength(1);
    assertPaint(0.92);
  }
});

test('native CSU review mode arranges functions without overlap under Strict Mode', async () => {
  const modelRows = Array.from({ length: 60 }, (_, index) => ({ ...rows[0], edgeId: 'parallel-' + index,
    fromArchitecture: { subsystem: 'Control', csci: 'Application', csc: 'Commands', csu: 'Input' },
    toArchitecture: { subsystem: 'Control', csci: 'Application', csc: 'Commands', csu: 'Storage' } }));
  const onCleanApplied = jest.fn();
  await mount('detailed', undefined, { strict: true, rows: modelRows, expectedEdges: 60, reviewMode: true, preserveLayoutOnMount: true, cleanOnceKey: 'initial-artifact-empty', onCleanApplied });
  expect(onCleanApplied).toHaveBeenCalledWith('initial-artifact-empty');
  const positions = absoluteFunctionPositions(), a = positions['paint-a'], b = positions['paint-b'];
  expect(a.x + 240 <= b.x || b.x + 240 <= a.x || a.y + 96 <= b.y || b.y + 96 <= a.y).toBe(true);
});

test('large architecture opens before React Flow construction and loads only the selected CSCI', async () => {
  const modelRows = Array.from({length: 1500}, (_, index) => ({
    ...rows[0], fromNodeId: `bounded-from-${index}`, toNodeId: `bounded-to-${index}`, edgeId: `bounded-edge-${index}`,
    fromArchitecture: {...architecture('Planning'), csci: index === 1499 ? 'Scoped only' : 'Application'},
    toArchitecture: {...architecture('Execution'), csci: index === 1499 ? 'Scoped only' : 'Application'},
  }));
  await mount('detailed', undefined, {rows: modelRows, expectedEdges: 0, scoped: true});
  expect(host.querySelector('.react-flow')).toBeNull();
  for (let attempt = 0; attempt < 20 && !host.textContent.includes('Scoped only'); attempt++) {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 10));});
  }
  act(() => host.querySelector('[aria-label="Open CSCI Scoped only"]').click());
  for (let attempt = 0; attempt < 40 && !host.querySelector('.react-flow__edge-path'); attempt++) {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 10));});
  }
  expect(host.querySelectorAll('.react-flow__edge-path')).toHaveLength(1);
  expect(host.querySelectorAll('.react-flow__node').length).toBeLessThan(15);
  expect(host.textContent).toContain('1 of 1 relationships');
});

 test('small saved diagrams also open at the CSCI overview', async () => {
  await mount('detailed', undefined, {scoped: true, expectedEdges: 0});
  expect(host.querySelector('.react-flow')).toBeNull();
  expect(host.textContent).toContain('Software configuration items');
  expect(host.querySelector('[aria-label="Open CSCI Application"]')).not.toBeNull();
  expect([...host.querySelectorAll('button')].map(button => button.textContent)).toEqual(expect.arrayContaining(['Cards', 'Table', 'Diagram']));
  expect(host.textContent).not.toContain('Browse all relationships');
 });


test.each([false, true])('scoped CSU opening arranges 28 relationships without a parent clean key (cached seeds: %s)', async cached => {
  const allocation = { subsystem: 'Synthetic system', csci: 'Synthetic software', csc: 'Processing', csu: 'Worker' };
  const modelRows = Array.from({ length: 28 }, (_, i) => ({
    fromNodeId: `synthetic-${i}`, toNodeId: `synthetic-${i + 1}`,
    fromFunction: `Function ${i}`, toFunction: `Function ${i + 1}`, controlAction: 'Call',
    edgeId: `synthetic-edge-${i}`, fromArchitecture: allocation, toArchitecture: allocation,
  }));
  if (cached) await savePositions(Object.fromEntries(Array.from({ length: 29 }, (_, i) =>
    [`synthetic-${i}`, { x: 120 + 48 * (i % 10), y: 120 + 48 * Math.floor(i / 10) }])),
    `${storageKey}:bounded-v1:${JSON.stringify(['Synthetic system', 'Synthetic software'])}:0`);
  await mount('detailed', undefined, { scoped: true, strict: true, rows: modelRows, expectedEdges: 0, preserveLayoutOnMount: true });
  for (let attempt = 0; attempt < 40 && !host.querySelector('[aria-label="Open CSCI Synthetic software"]'); attempt++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  await click(host.querySelector('[aria-label="Open CSCI Synthetic software"]'));
  for (let attempt = 0; attempt < 40 && paths().length !== 28; attempt++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  expect(paths()).toHaveLength(28);
  const positions = Object.values(absoluteFunctionPositions());
  expect(positions).toHaveLength(29);
  for (let i = 0; i < positions.length; i++) for (let j = i + 1; j < positions.length; j++) {
    const a = positions[i], b = positions[j];
    expect(a.x + 240 <= b.x || b.x + 240 <= a.x || a.y + 96 <= b.y || b.y + 96 <= a.y).toBe(true);
  }
});

async function toggleDetails(details, open) {
  await act(async () => {
    details.open = open;
    details.dispatchEvent(new Event('toggle'));
  });
}

test('Architecture Trace opens saved and reconstructed GitHub links through the desktop bridge', async () => {
  const previous = window.xhandleDesktop;
  const openExternal = jest.fn().mockResolvedValue(undefined);
  window.xhandleDesktop = {openExternal};
  const savedUrl = 'https://github.com/example/fixture/blob/pinned/plan.cpp#L5-L7';
  const sources = [
    {functionName:'Plan',filePath:'plan.cpp',startLine:5,endLine:7,sourceUrl:savedUrl},
    {functionName:'Dispatch',filePath:'src/control #1.cpp',startLine:9,endLine:11,sourceType:'github',snapshotId:'a'.repeat(40)},
    {functionName:'Validate',filePath:'validate.cpp',startLine:12},
    {functionName:'Local only',filePath:'local.cpp',startLine:4,sourceType:'local',content:'void local() {}'},
    // eslint-disable-next-line no-script-url -- Fixture verifies that unsafe saved URLs do not become links.
    {functionName:'Invalid URL',sourceUrl:'javascript:void(0)'},
  ];
  const modelRows = [
    {...rows[0],codeEvidence:{sourceFunctions:sources},
      sourceEvidence:{functions:[{functionName:'Plan',filePath:'plan.cpp',startLine:'5',endLine:7}]}},
    rows[1],
  ];
  try {
    await mount('detailed', undefined, {reviewMode:true, rows:modelRows,
      hazardProps:{repoMeta:{owner:'example',repo:'fixture',commitSha:'savedRevision'}}});
    const target = host.querySelector('[data-testid="rf__node-paint-a"]');
    document.elementsFromPoint = () => [target];
    await act(async () => target.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true})));
    const trace = [...host.querySelectorAll('details')].find(details => details.querySelector('summary')?.textContent.startsWith('Architecture Trace'));
    await toggleDetails(trace, true);
    await toggleDetails(trace.querySelector('details'), true);
    const links = [...trace.querySelectorAll('a')];
    const restoredUrl = `https://github.com/example/fixture/blob/${'a'.repeat(40)}/src/control%20%231.cpp#L9-L11`;
    const repoFallbackUrl = 'https://github.com/example/fixture/blob/savedRevision/validate.cpp#L12';
    expect([...new Set(links.map(link => link.href))]).toEqual([savedUrl,restoredUrl,repoFallbackUrl]);
    expect(trace.textContent).toContain('Local only - L4 · View saved source');
    expect(trace.textContent).toContain('Invalid URL - source · GitHub link unavailable');
    for (const url of [savedUrl, restoredUrl]) {
      const link = links.find(candidate => candidate.href === url);
      const click = new MouseEvent('click',{bubbles:true,cancelable:true});
      await act(async () => link.dispatchEvent(click));
      expect(click.defaultPrevented).toBe(true);
    }
    expect(openExternal.mock.calls).toEqual([[savedUrl],[restoredUrl]]);
    expect(host.textContent).not.toContain('Selected Source Trace');
    openExternal.mockRejectedValueOnce(new Error('No browser handler'));
    await act(async () => links[0].click());
    expect(trace.querySelector('[role="alert"]').textContent).toContain('Couldn’t open GitHub');

    delete window.xhandleDesktop;
    const click = new MouseEvent('click',{bubbles:true,cancelable:true});
    await act(async () => links[0].dispatchEvent(click));
    expect(click.defaultPrevented).toBe(false);
    expect(links[0].target).toBe('_blank');
    expect(openExternal).toHaveBeenCalledTimes(3);
  } finally {
    if (previous === undefined) delete window.xhandleDesktop;
    else window.xhandleDesktop = previous;
  }
});

test.each(['node','edge'])('links scenario findings by repository and trace in the %s popup', async type => {
  const traceId = 'functional-relationship:1';
  const trace = JSON.stringify(['source', traceId]);
  const other = JSON.stringify(['other', traceId]);
  const hazardSummary = [
    ['Scenario ID','UCA / SD ID','Trace ID','Source Trace IDs','Safety Significance','Hazard','Function (From)'],
    ['OS-01','SD-01',other,other,'Safety — Direct','Wrong repository','Plan'],
    ['OS-02','SD-02','',other+'; '+trace,'Safety — Related','Linked safety issue','Abstract controller'],
    ['OS-03','SD-03',trace,trace,'Mission/Reliability','Service interruption','Abstract controller'],
    ['OS-04','SD-04','','','Safety — Direct','Untraced assumption','Plan'],
    ['OS-05','SD-05',trace,trace,'','Legacy issue','Abstract controller'],
  ];
  const onOpenHazardRow = jest.fn(), onRequestHazardDetails = jest.fn();
  await mount('detailed', undefined, {reviewMode:true, rows:[{...rows[0],traceId}, rows[1]],
    hazardProps:{hazardSourceId:'source',hazardSummary,onOpenHazardRow,onRequestHazardDetails}});
  for(const id of ['paint-a','paint-b']){
    const element=host.querySelector(`[data-testid="rf__node-${id}"] .x-node`);
    expect(element.title).toBe('Linked issue · Safety Related');
    expect(element.style.borderWidth).toBe('3px');
    expect(element.style.borderColor).toMatch(/249, 115, 22|#f97316/i);
  }
  const target=host.querySelector(type==='node'?'[data-testid="rf__node-paint-a"]':'[data-testid="rf__edge-paint-command"] .react-flow__edge-path');
  document.elementsFromPoint = () => [target];
  await act(async()=>target.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true})));
  expect(onRequestHazardDetails).not.toHaveBeenCalled();
  const section=label=>[...host.querySelectorAll('details')].find(d=>d.querySelector('summary')?.textContent.startsWith(label));
  const hazards=section('Associated Hazard Analysis');
  expect(hazards.open).toBe(false);
  expect(hazards.textContent).not.toContain('Linked safety issue');
  const mission = section('Mission/Reliability');
  expect(mission.textContent).not.toContain('Service interruption');
  await toggleDetails(hazards, true);
  expect(hazards.textContent).not.toContain(')}');
  expect(hazards.textContent).toContain('2 results');
  expect(hazards.textContent).toContain('OS-02 · SD-02 · Safety — Related · Linked safety issue');
  expect(hazards.textContent).toContain('Legacy issue');
  expect(hazards.textContent).not.toMatch(/Wrong repository|Untraced assumption|Service interruption/);
  expect(mission.textContent).not.toContain('Service interruption');
  await toggleDetails(mission, true);
  expect(mission.textContent).toContain('Service interruption');
  act(()=>hazards.querySelector('button').click());
  expect(onOpenHazardRow).toHaveBeenCalledWith(1);
});

test('hazards, mission findings, architecture trace, and requirements share the node details disclosures',async()=>{
  const traceId='synthetic-trace';
  const headers=['UCA / SD ID','Hazard','Evidence','Trace ID','Safety Significance'];
  const index=createDiagramHazardIndex(headers);
  index.add(['SD-01','Missing update','Synthetic evidence',traceId,'Safety — Direct'],23);
  index.add(['SD-02','Slow response','Synthetic evidence',traceId,'Mission/Reliability'],24);
  const request=jest.spyOn(require('../features/code-architecture-hazard-analysis/requestHazardRows'),'default')
    .mockResolvedValue({levels:[],index:index.finish()});
  try {
    const onOpenHazardRow=jest.fn();
    await mount('detailed',undefined,{reviewMode:true,rows:[{...rows[0],traceId},rows[1]],hazardProps:{
      hazardRunDescriptor:{id:'synthetic'},onOpenHazardRow,
      assuranceArtifacts:{softwareRequirements:[{
        id:'SWR-1',requirementText:'The planner shall publish a command.',priority:'High',sourceArchitectureRefs:[{fromNodeId:'paint-a'}],
      }]},
    }});
    const target=host.querySelector('[data-testid="rf__node-paint-a"]');
    document.elementsFromPoint=()=>[target];
    await act(async()=>target.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true})));
    const find=label=>[...host.querySelectorAll('details')].find(d=>d.firstElementChild?.textContent.startsWith(label));
    const hazards=find('Associated Hazard Analysis');
    const mission=find('Mission/Reliability');
    const trace=find('Architecture Trace');
    const software=find('Software Requirements');
    for(const section of [hazards,mission,trace,software]){
      expect(section.open).toBe(false);
      expect(section.children).toHaveLength(1);
      expect(section.firstElementChild.style.display).toBe('flex');
      expect(section.firstElementChild.style.listStyle).toBe('none');
      expect(section.firstElementChild.style.cssText).toBe(trace.firstElementChild.style.cssText);
    }
    expect(request.mock.calls.every(([,options])=>options.operation==='diagramSafety')).toBe(true);
    expect(hazards.firstElementChild.textContent).toContain('1 result');
    expect(mission.firstElementChild.textContent).toContain('1 result');
    const readsBeforeExpansion=request.mock.calls.length;
    await toggleDetails(hazards, true);
    expect(hazards.textContent).toContain('Missing update');
    expect(hazards.textContent).not.toMatch(/Next page|Synthetic evidence/);
    expect(mission.children).toHaveLength(1);
    expect(software.children).toHaveLength(1);
    act(()=>hazards.querySelector('button').click());
    expect(onOpenHazardRow).toHaveBeenCalledWith(23);

    await toggleDetails(mission, true);
    await toggleDetails(trace, true);
    await toggleDetails(software, true);
    expect(mission.textContent).toContain('Slow response');
    expect(software.textContent).toContain('The planner shall publish a command.');
    const cardDetails=[hazards,mission,trace,software].map(section=>section.querySelector('details'));
    for(const details of cardDetails){
      expect(details.children).toHaveLength(1);
      expect(details.firstElementChild.style.cssText).toBe(cardDetails[2].firstElementChild.style.cssText);
      await toggleDetails(details,true);
    }
    expect(hazards.textContent).toContain('Synthetic evidence');
    expect(software.textContent).toContain('High');
    expect(request.mock.calls).toHaveLength(readsBeforeExpansion);
  } finally { request.mockRestore(); }
});

test('paging node hazards reads only the requested ordinals and reopening reuses the first page',async()=>{
  const indices=Array.from({length:22},(_,index)=>index+100);
  const traceId='synthetic-trace';
  const headers=['UCA / SD ID','Hazard','Trace ID'];
  const cells=id=>['SD-01',`Finding ${id}`,traceId];
  const index=createDiagramHazardIndex(headers);
  for(const ordinal of indices)index.add(cells(ordinal),ordinal);
  const request=jest.spyOn(require('../features/code-architecture-hazard-analysis/requestHazardRows'),'default')
    .mockImplementation(async (_,options)=>{
      if(options.operation==='diagramSafety')return {levels:[],index:index.finish()};
      const rowIndices=options.indices;
      return {headers,rows:rowIndices.map(cells),rowIndices};
    });
  try {
    const onOpenHazardRow=jest.fn();
    await mount('detailed',undefined,{reviewMode:true,rows:[{...rows[0],traceId},rows[1]],
      hazardProps:{hazardRunDescriptor:{id:'synthetic'},onOpenHazardRow}});
    const target=host.querySelector('[data-testid="rf__node-paint-a"]');
    document.elementsFromPoint=()=>[target];
    await act(async()=>target.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true})));
    const section=host.querySelector('section[aria-label="Linked hazard analyses"] details');
    await toggleDetails(section,true);
    expect(section.textContent).toContain('1–20 of 22');
    expect(section.textContent).not.toContain('Finding 120');
    const next=[...section.querySelectorAll('button')].find(button=>button.textContent==='Next page');
    await act(async()=>next.click());
    expect(section.textContent).toContain('21–22 of 22');
    expect(section.textContent).not.toContain('Finding 100');
    await toggleDetails(section,false);
    expect(section.textContent).not.toContain('Finding 120');
    await toggleDetails(section,true);
    expect(section.textContent).toContain('Finding 120');
    const open=[...section.querySelectorAll('button')].find(button=>button.textContent==='Open in table');
    act(()=>open.click());
    expect(onOpenHazardRow).toHaveBeenCalledWith(120);
    expect(request.mock.calls.filter(([,options])=>options.operation!=='diagramSafety').map(([,options])=>options.indices))
      .toEqual([[120,121]]);
    await act(async()=>[...section.querySelectorAll('button')].find(button=>button.textContent==='First page').click());
    expect(section.textContent).toContain('Finding 100');
  } finally { request.mockRestore(); }
});

test('a large saved analysis can show linked titles while the selected details are fetched',async()=>{
  const traceId='synthetic-trace';
  const headers=['UCA / SD ID','Hazard','Trace ID'];
  const cells=['SD-14800','Late control response',traceId];
  const index=createDiagramHazardIndex(headers);
  index.add(cells,14799);
  const prepared=index.finish();
  prepared.previews.clear();
  let finishPage;
  const request=jest.spyOn(require('../features/code-architecture-hazard-analysis/requestHazardRows'),'default')
    .mockImplementation(async (_,options)=>{
      if(options.operation==='diagramSafety')return {levels:[],index:prepared};
      return new Promise(resolve=>{finishPage=()=>resolve({headers,rows:[cells],rowIndices:[14799]});});
    });
  const run={id:'synthetic-late-finding'};
  try {
    await mount('detailed',undefined,{reviewMode:true,rows:[{...rows[0],traceId},rows[1]],hazardProps:{hazardRunDescriptor:run}});
    const target=host.querySelector('[data-testid="rf__node-paint-a"]');
    document.elementsFromPoint=()=>[target];
    await act(async()=>target.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true})));
    expect(request).toHaveBeenCalledWith(run,expect.objectContaining({indices:[14799]}));
    const reads=request.mock.calls.length;
    const section=host.querySelector('section[aria-label="Linked hazard analyses"] details');
    await toggleDetails(section,true);
    expect(section.textContent).toContain('Late control response');
    expect(section.textContent).not.toContain('Preparing linked hazards');
    expect(request.mock.calls).toHaveLength(reads);
    await toggleDetails(section.querySelector('details'),true);
    expect(section.textContent).toContain('Preparing finding details');
    await act(async()=>finishPage());
    expect(section.textContent).toContain(traceId);
    expect(section.textContent).not.toContain('Preparing finding details');
  } finally { request.mockRestore(); }
});

test.each(['detailed','csu','csc','csci','subsystem'])('linked safety issues reach the %s architecture boxes',async level=>{
  const modelRows=[{...rows[0],traceId:'command'},rows[1]];
  const hazardProps={hazardSourceId:'source',hazardSummary:[
    ['UCA / SD ID','Source Trace IDs','Safety Significance'],
    ['SD-01','["source","command"]','Safety — Direct'],
  ]};
  await mount(level,undefined,{rows:modelRows,hazardProps,expectedEdges:['subsystem','csci'].includes(level)?0:2});
  for(let i=0;i<30 && !host.querySelector('.react-flow__node-groupBox');i++) {
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
  }
  const boxes=[...host.querySelectorAll('.react-flow__node-groupBox')];
  expect(boxes.length).toBeGreaterThan(0);
  for(const box of boxes) {
    const marked=box.querySelector('[title^="Contains linked issue"]');
    expect(marked).toBeTruthy();
    expect(marked.style.borderColor).toMatch(/239, 68, 68|#ef4444/i);
  }
});

test('subsystem view reads paged safety links without rendering the functions',async()=>{
  const request=jest.spyOn(require('../features/code-architecture-hazard-analysis/requestHazardRows'),'default')
    .mockResolvedValue([['paint-a','Mission/Reliability']]);
  try {
    await mount('subsystem',undefined,{expectedEdges:0,hazardProps:{hazardRunDescriptor:{id:'synthetic'}}});
    const selector='.react-flow__node-groupBox [title^="Contains linked issue"]';
    for(let i=0;i<30 && !host.querySelector(selector);i++) {
      await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
    }
    expect(host.querySelector(selector).style.borderColor).toMatch(/250, 204, 21|#facc15/i);
    expect(host.querySelector('.react-flow__node-bidirectional')).toBeNull();
    expect(request).toHaveBeenCalledWith({id:'synthetic'},expect.objectContaining({operation:'diagramSafety'}));
  } finally { request.mockRestore(); }
});

test('CSCI overview paints linked group boxes after the safety lookup resolves',async()=>{
  const model=[{fromFunction:'Sender',toFunction:'Receiver',controlAction:'Update'}];
  const render=ids=>act(async()=>{root.render(<FunctionalDiagram rows={model} storageKey="synthetic-overview-safety"
    layoutOnly subsystemEndpoints safetyNodeIds={ids}/>);});
  await render(new Set());
  for(let attempt=0;attempt<40 && !host.querySelector('.react-flow__node-groupBox');attempt++){
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
  }
  expect(host.querySelectorAll('.react-flow__node-groupBox')).toHaveLength(2);
  await render(new Set(['n:Sender']));
  const marked=host.querySelectorAll('.react-flow__node-groupBox [title^="Contains linked issue"]');
  expect(marked).toHaveLength(1);
  expect(marked[0].style.borderColor).toMatch(/239, 68, 68|#ef4444/i);
  await render(new Set());
  expect(host.querySelector('[title^="Contains linked issue"]')).toBeNull();
});

test.each([false,true])('overview fits measured nodes on opening, complete saved layout %s',async complete=>{
  const key='synthetic-overview-layout';
  const model=[{fromFunction:'Sender',toFunction:'Receiver',controlAction:'Update'}];
  const positions=[['n:Sender',{x:9000,y:8000}],['n:Receiver',{x:9600,y:8000}]];
  localStorage.setItem(key,JSON.stringify(complete?positions:positions.slice(0,1)));
  localStorage.setItem(key+':initial-layout:v1','complete');
  localStorage.setItem(key+':viewport:v1',JSON.stringify({x:-50000,y:-50000,zoom:1}));
  await act(async()=>{root.render(<FunctionalDiagram rows={model} storageKey={key} layoutOnly subsystemEndpoints/>);});
  const viewport=()=>host.querySelector('.react-flow__viewport')?.style.transform || '';
  for(let i=0;i<40 && !/scale\((?!1\))/.test(viewport());i++){
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
  }
  const [tx,ty,zoom]=viewport().match(/-?[\d.]+/g).map(Number);
  const boxes=[...host.querySelectorAll('.react-flow__node-groupBox')];
  expect(boxes).toHaveLength(2);
  for(const box of boxes){
    const [x,y]=box.style.transform.match(/-?[\d.]+/g).map(Number);
    expect(x>=9000).toBe(complete);
    expect(tx+x*zoom).toBeGreaterThanOrEqual(0);
    expect(ty+y*zoom).toBeGreaterThanOrEqual(0);
    expect(tx+(x+box.offsetWidth)*zoom).toBeLessThanOrEqual(801);
    expect(ty+(y+box.offsetHeight)*zoom).toBeLessThanOrEqual(601);
  }
});
