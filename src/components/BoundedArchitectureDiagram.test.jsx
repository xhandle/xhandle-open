import React, {forwardRef, useImperativeHandle} from 'react';
import {act} from 'react-dom/test-utils';
import {createRoot} from 'react-dom/client';
import BoundedArchitectureDiagram from './BoundedArchitectureDiagram';
jest.mock('./CsciOverviewDiagram', () => function Overview({groups, choose}) {
  return <button onClick={() => choose(groups[0].key)}>Open overview CSCI</button>;
});
const calls = [];
const focus = jest.fn(() => true);
const Canvas = forwardRef((props, ref) => {
  calls.push(props);
  useImperativeHandle(ref, () => ({focusArchitectureTarget: focus, isReady: () => true}));
  return <div data-testid="canvas">{props.rows.length} relationships loaded</div>;
});
let host, root;
beforeEach(() => {calls.length = 0;focus.mockReset().mockReturnValue(true);host = document.createElement('div');document.body.append(host);root = createRoot(host);});
afterEach(() => {act(() => root.unmount());host.remove();});
const rows = Array.from({length: 2501}, (_, index) => ({fromFunction: `Node ${index}`, toFunction: `Node ${index + 1}`, traceId: `row-${index}`, architecture: {subsystem: 'Synthetic system', csci: `Item ${index % 3}`}}));
const settle = () => act(async () => {await new Promise(resolve => setTimeout(resolve, 30));});
const click = label => act(() => {const button = [...host.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === label || item.textContent.trim() === label);button.click();});
const select = () => click('Open CSCI Item 0');

test('initial large view never mounts a canvas, including persisted detailed abstraction; pages stay bounded', async () => {
  act(() => root.render(<BoundedArchitectureDiagram Canvas={Canvas} rows={rows} architectureAbstraction="detailed" storageKey="synthetic" />));
  await settle();expect(calls).toHaveLength(0);
  select('');await settle();
  expect(calls.at(-1).rows).toHaveLength(200);
  const firstLayoutKey = calls.at(-1).cleanOnceKey;
  expect(firstLayoutKey).toMatch(/^initial-bounded:/);
  expect(calls.at(-1).preserveLayoutOnMount).toBe(false);
  expect(calls.at(-1).onUpdateRows).toBeUndefined();expect(calls.at(-1).reviewMode).toBe(true);
  act(() => host.querySelector('[aria-label="Next diagram page"]').click());
  expect(calls.at(-1).rows[0].traceId).toBe('row-600');
  expect(calls.at(-1).cleanOnceKey).toMatch(/^initial-bounded:/);
  expect(calls.at(-1).cleanOnceKey).not.toBe(firstLayoutKey);
  expect(host.textContent).toContain('Page 2 of 5');
  expect(calls.at(-1).storageKey).not.toBe('synthetic');
  act(() => host.querySelector('[aria-label="Back to CSCIs"]').click());
  expect(host.querySelector('[data-testid="canvas"]')).toBeNull();
});

test('navigation selects the page containing a linked row and then delegates focus', async () => {
  const ref = React.createRef();
  act(() => root.render(<BoundedArchitectureDiagram ref={ref} Canvas={Canvas} rows={rows} />));
  const target = {traceId: 'row-2300', rowIndex: 2300};
  act(() => {expect(ref.current.focusArchitectureTarget(target)).toBe(false);});
  await settle();
  act(() => {expect(ref.current.focusArchitectureTarget(target)).toBe(false);});
  await settle();
  expect(calls.at(-1).rows.some(row => row.traceId === target.traceId)).toBe(true);
  act(() => {expect(ref.current.focusArchitectureTarget(target)).toBe(true);});
  expect(focus).toHaveBeenCalledWith(target);
  expect(await ref.current.exportReportImages()).toBeNull();
});

test('source changes unmount the old page until a fresh scan finishes', async () => {
  const render = source => act(() => root.render(<BoundedArchitectureDiagram Canvas={Canvas} rows={source} />));
  render(rows);await settle();select('');await settle();
  render(rows.slice(1000));
  expect(host.querySelector('[data-testid="canvas"]')).toBeNull();
  await settle();expect(calls.at(-1).rows[0].traceId).toBe('row-1002');
});

test('CSCI cards stay bounded and later scopes are available without a separate search field', async () => {
  const many = rows.map((row, index) => ({...row, architecture: {csci: `Item ${index}`}}));
  act(() => root.render(<BoundedArchitectureDiagram Canvas={Canvas} rows={many} />));
  await settle();expect(host.querySelectorAll('.architecture-explorer__card')).toHaveLength(16);
  expect(host.querySelector('input')).toBeNull();
  click('Next CSCIs');expect(host.querySelector('[aria-label="Open CSCI Item 16"]')).toBeTruthy();
  click('Open CSCI Item 16');await settle();
  expect(calls.at(-1).rows.map(row => row.traceId)).toEqual(['row-16']);
});

test('small architectures also start with CSCI selection and never offer an all-scope canvas', async () => {
  act(() => root.render(<BoundedArchitectureDiagram Canvas={Canvas} rows={rows.slice(0, 3)} />));
  await settle();expect(calls).toHaveLength(0);
  expect(host.textContent).not.toContain('Browse all relationships');
  select();await settle();expect(calls.at(-1).rows.map(row => row.traceId)).toEqual(['row-0']);
});

test('table lists CSCI definitions and uses the same bounded detail navigation as cards',async()=>{
  act(()=>root.render(<BoundedArchitectureDiagram Canvas={Canvas} rows={rows}/>));await settle();
  click('Table');expect(host.querySelector('table[aria-label="CSCI categories"]')).toBeTruthy();
  expect(host.textContent).toContain('Needs definition');expect(calls).toHaveLength(0);
  click('Open CSCI Item 1');await settle();expect(calls.at(-1).rows).toHaveLength(200);
  expect(calls.at(-1).rows[0].traceId).toBe('row-1');
  click('Back to CSCIs');expect(host.querySelector('table[aria-label="CSCI categories"]')).toBeTruthy();
});

test('table pages expose all categories without mounting hundreds of detail canvases',async()=>{
  const many=Array.from({length:640},(_,i)=>({...rows[0],architecture:{csci:'Item '+i}}));
  act(()=>root.render(<BoundedArchitectureDiagram Canvas={Canvas} rows={many}/>));await settle();click('Table');
  expect(host.querySelectorAll('tbody tr')).toHaveLength(50);click('Next CSCIs');
  expect(host.querySelector('[aria-label="Open CSCI Item 50"]')).toBeTruthy();expect(calls).toHaveLength(0);
  click('Cards');expect(host.querySelectorAll('.architecture-explorer__card')).toHaveLength(16);
});

test('shared CSCI selection survives an abstraction canvas remount', async () => {
  let changeAbstraction;
  function Workspace() {
    const [selection,setSelection]=React.useState({scope:null,page:0});
    const [abstraction,setAbstraction]=React.useState('functional');
    changeAbstraction=setAbstraction;
    return <BoundedArchitectureDiagram key={abstraction} Canvas={Canvas} rows={rows} scopeSelection={selection} onScopeSelectionChange={setSelection} architectureAbstraction={abstraction}/>;
  }
  act(()=>root.render(<Workspace/>));await settle();select();await settle();
  act(()=>changeAbstraction('csci'));await settle();
  expect(host.querySelector('[data-testid="canvas"]')).toBeTruthy();
  expect(host.querySelector('.architecture-explorer__cards')).toBeNull();
  expect(calls.at(-1).architectureAbstraction).toBe('csci');
  expect(calls.at(-1).rows[0].architecture.csci).toBe('Item 0');
  click('Back to CSCIs');await settle();expect(host.querySelector('.architecture-explorer__cards')).toBeTruthy();
});

test.each(['detailed', 'subsystem', 'csci', 'csc', 'functional'])('overview diagram opens Functional from %s and Back restores the original diagram', async initial => {
  function Workspace() {
    const [selection, setSelection] = React.useState({scope:null, page:0});
    const [abstraction, setAbstraction] = React.useState(initial);
    const functional = abstraction === 'functional';
    return <div data-level={abstraction}><BoundedArchitectureDiagram key={abstraction} Canvas={Canvas} rows={rows}
      scopeSelection={selection} onScopeSelectionChange={setSelection}
      functionalPresentation={functional} architectureAbstraction={functional ? 'detailed' : abstraction}
      onReturnAbstraction={functional ? setAbstraction : undefined}
      onNavigateAbstraction={functional ? undefined : setAbstraction}/></div>;
  }
  act(() => root.render(<Workspace/>));await settle();
  click('Diagram');await settle();click('Open overview CSCI');await settle();
  expect(calls.at(-1).functionalPresentation).toBe(true);
  expect(calls.at(-1).rows).toHaveLength(200);
  expect(calls.at(-1).rows.every(row => row.architecture.csci === 'Item 0')).toBe(true);
  expect(host.querySelector('[data-testid="canvas"]')).toBeTruthy();
  click('Next diagram page');await settle();
  click('Back to CSCIs');await settle();
  expect(host.querySelector('[data-level]').dataset.level).toBe(initial);
  expect(host.querySelector('[aria-pressed="true"]').textContent).toBe('Diagram');
  expect(host.textContent).toContain('Open overview CSCI');
});

test('Back keeps the CSCI diagram page separate from the detail page', async () => {
  const many = Array.from({length:30}, (_, i) => ({...rows[0], architecture:{csci:'Item '+i}}));
  act(() => root.render(<BoundedArchitectureDiagram Canvas={Canvas} rows={many}/>));await settle();
  click('Diagram');await settle();click('Next CSCIs');
  click('Open overview CSCI');await settle();
  expect(calls.at(-1).rows[0].architecture.csci).toBe('Item 24');
  click('Back to CSCIs');await settle();
  expect(host.textContent).toContain('2 / 2');
  expect(host.textContent).toContain('Open overview CSCI');
});
