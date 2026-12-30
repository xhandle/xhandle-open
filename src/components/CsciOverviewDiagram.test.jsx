/* global globalThis */
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import CsciOverviewDiagram from './CsciOverviewDiagram';
import {scanCsciOverview} from './csciOverview';
import prepareDiagramHazards from './prepareDiagramHazards';

let captured, host, root;
const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
beforeAll(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; });
afterAll(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment; });
jest.mock('./LiteSummaryDiagramReactFlow', () => function Canvas(props) {
  captured = props;
  return null;
});
beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

const a = {subsystem:'Example', csci:'Acquisition'};
const b = {subsystem:'Example', csci:'Analysis'};
const key = item => JSON.stringify([item.subsystem, item.csci]);
const edge = (source, target, action) => ({
  fromNodeId:'producer', toNodeId:'consumer', fromFunction:'Collect', toFunction:'Evaluate',
  fromArchitecture:source, toArchitecture:target, controlAction:action, functionalModel:{kind:'data'},
});
async function render(rows, choose, limit) {
  const overview = await scanCsciOverview(rows);
  act(() => root.render(<CsciOverviewDiagram {...overview} groups={overview.groups.slice(0, limit)}
    allGroups={overview.groups} choose={choose} storageKey="synthetic"/>));
}

test('keeps one node per CSCI and only the directed interfaces between them', async () => {
  const choose = jest.fn();
  const rows = [edge(a,a,'Samples'), edge(a,b,'Observations'), edge(b,b,'Results'), edge(b,a,'Acknowledgement')];
  await render(rows, choose);
  expect(captured.layoutOnly).toBe(true);
  expect(captured.subsystemEndpoints).toBe(true);
  expect(captured.storageKey).toContain('synthetic:csci-overview:interfaces:');
  expect(captured.autoCategories).toBeUndefined();
  expect(captured.nodeLabels).toEqual({['n:'+key(a)]:'Acquisition', ['n:'+key(b)]:'Analysis'});
  expect(captured.rows).toEqual([
    expect.objectContaining({fromFunction:key(a), toFunction:key(b), controlAction:'Observations'}),
    expect.objectContaining({fromFunction:key(b), toFunction:key(a), controlAction:'Acknowledgement'}),
  ]);
  captured.onInspectElement({type:'edge',id:'n:'+key(a)});
  captured.onInspectElement({type:'node',id:'n:'+key(b)});
  expect(choose.mock.calls).toEqual([[key(b)]]);
  expect(rows).toHaveLength(4);
});

test('retains named exchanges and keeps disconnected nodes without internal edges', async () => {
  const c = {subsystem:'Example', csci:'Independent'};
  await render([edge(a,b,'Observations'), edge(a,b,'Time tags'), edge(c,c,'Process')]);
  expect(captured.rows).toHaveLength(2);
  expect(captured.rows[0].controlAction).toBe('Observations · Time tags');
  expect(captured.rows[1]).toMatchObject({fromFunction:key(c), toFunction:''});
  await render([edge(a,a,'Process')]);
  expect(host.textContent).toContain('No interfaces between CSCIs');
  expect(captured.rows.some(row => row.toFunction)).toBe(false);
});

test('distinguishes duplicate CSCI names across pages and reports off-page connections', async () => {
  const other = {...a, subsystem:'Second'};
  const rows = [edge(a,other,'Forward')];
  await render(rows);
  expect(Object.values(captured.nodeLabels)).toEqual(['Acquisition · Example','Acquisition · Second']);
  await render(rows, undefined, 1);
  expect(captured.nodeLabels['n:'+key(a)]).toBe('Acquisition · Example');
  expect(captured.rows).toEqual([{fromFunction:key(a), toFunction:'', controlAction:''}]);
  expect(host.textContent).toContain('1 off-page interface.');
});

test('marks only the cited CSCI across pages even with internal calls and identical CSCI names',async()=>{
  const other={...a,subsystem:'Another'};
  const rows=Array.from({length:201},(_,i)=>({...edge(other,b,'Transfer'),traceId:'item'+i}));
  rows.push({...edge(a,a,'Local'),traceId:'internal'});
  const overview=await scanCsciOverview(rows);
  const hazardSummary=[['UCA / SD ID','Source Trace IDs','Safety Significance'],
    ['SD-01','["source","internal"]','Safety — Direct'],
    ['SD-02','["other","item1"]','Safety — Related'],
    ['SD-03','["source","item2"]','Mission/Reliability']];
  act(()=>root.render(<CsciOverviewDiagram {...overview} rows={rows} hazardSummary={hazardSummary} hazardSourceId="source"/>));
  expect(captured.safetyNodeIds).toEqual(new Map([['n:'+key(a),'Safety Critical'],['n:'+key(other),'Mission/Reliability'],['n:'+key(b),'Mission/Reliability']]));
});

test('reads paged safety links for both sides of a cited interface',async()=>{
  const rows=[{...edge(a,b,'Transfer'),traceId:'cross'}];
  const overview=await scanCsciOverview(rows);
  const request=jest.spyOn(require('../features/code-architecture-hazard-analysis/requestHazardRows'),'default')
    .mockImplementation(async ()=>{
      const index=require('./diagramSafety').createDiagramSafetyIndex(['Trace ID','Safety Classification']);
      index.add(['cross','Safety — Related']);
      return {levels:[],safety:index.finish()};
    });
  try {
    await act(async()=>root.render(<CsciOverviewDiagram {...overview} rows={rows} hazardRunDescriptor={{id:'synthetic'}}/>));
    expect(captured.safetyNodeIds).toEqual(new Map([['n:'+key(a),'Safety Related'],['n:'+key(b),'Safety Related']]));
    expect(request).toHaveBeenCalledTimes(1);
  } finally {request.mockRestore();}
});

test('an overview without traceable endpoints does not wait forever for a safety scan',async()=>{
  const overview=await scanCsciOverview([edge(a,b,'Data')]);
  await act(async()=>root.render(<CsciOverviewDiagram {...overview} rows={[]} hazardRunDescriptor={{id:'empty'}}/>));
  expect(host.textContent).not.toContain('Loading safety links');
  expect(captured.safetyNodeIds.size).toBe(0);
});

test('shares the hazard preparation and aborts the scan after its last reader leaves', async () => {
  const request = jest.spyOn(require('../features/code-architecture-hazard-analysis/requestHazardRows'), 'default')
    .mockImplementation((_, {signal}) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), {once: true});
    }));
  try {
    const run = {id: 'scan-fixture'};
    const overview = prepareDiagramHazards(run);
    const details = prepareDiagramHazards(run);
    expect(overview.promise).toBe(details.promise);
    const rejected = expect(details.promise).rejects.toMatchObject({name: 'AbortError'});
    const signal = request.mock.calls[0][1].signal;
    overview.release();
    await Promise.resolve();
    expect(signal.aborted).toBe(false);
    details.release();
    await rejected;
    expect(signal.aborted).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
  } finally { request.mockRestore(); }
});
