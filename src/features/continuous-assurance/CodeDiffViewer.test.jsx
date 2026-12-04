import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import CodeDiffViewer from './CodeDiffViewer';
import createWorker from './createCodeDiffWorker';
import {buildCodeDiff} from './codeDiff';
import {readGitHubSnapshotFile} from '../code-architecture-context/codeSourceAcquisition';

jest.mock('./createCodeDiffWorker', () => ({__esModule:true,default:jest.fn()}));
jest.mock('../code-architecture-context/codeSourceAcquisition', () => ({readGitHubSnapshotFile:jest.fn()}));
global.IS_REACT_ACT_ENVIRONMENT = true;
let root, host, workers;
const repo = {owner:'example',repo:'control'};
const observation = {baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40)};
const change = {kind:'modified',path:'control.py'};

beforeEach(() => {
  host = document.createElement('div');root = createRoot(host);workers = [];
  createWorker.mockImplementation(() => {
    let timer;
    const worker = {terminate:jest.fn(() => clearTimeout(timer)),postMessage:input => {
      timer = setTimeout(() => worker.onmessage({data:{result:buildCodeDiff(input.before,input.after)}}),0);
    }};
    workers.push(worker);return worker;
  });
});
afterEach(() => {act(() => root.unmount());jest.clearAllMocks();});
async function settle() {await act(async () => {await new Promise(resolve => setTimeout(resolve,20));});await act(async () => {await new Promise(resolve => setTimeout(resolve,20));});}
const button = name => [...host.querySelectorAll('button')].find(item => item.textContent === name);

test('shows old and new source with revision links and allows unified review', async () => {
  readGitHubSnapshotFile.mockImplementation(async ({ref}) => ({content:ref === observation.baselineSha ? 'old()\n' : 'new()\n'}));
  act(() => root.render(<CodeDiffViewer {...{repo,observation,change}}/>));await settle();
  expect(host.textContent).toContain('old()');expect(host.textContent).toContain('new()');
  expect(host.querySelectorAll('a')[0].href).toContain(observation.baselineSha);
  expect(host.querySelectorAll('a')[1].href).toContain(observation.targetSha);
  act(() => button('Unified').click());
  expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
  expect(host.querySelector('.as-diff-removed code').textContent).toBe('old()');
});

test('bounds rendered rows and pages through the complete source', async () => {
  readGitHubSnapshotFile.mockResolvedValue({content:Array.from({length:620},(_,index) => 'line ' + index + '\n').join('')});
  act(() => root.render(<CodeDiffViewer repo={repo} observation={observation} change={{kind:'added',path:'large.py'}}/>));await settle();
  expect(host.querySelectorAll('tbody tr')).toHaveLength(200);
  act(() => button('Next lines').click());act(() => button('Next lines').click());act(() => button('Next lines').click());
  expect(host.querySelectorAll('tbody tr')).toHaveLength(20);
  expect(host.textContent).toContain('line 619');
});

test('shows source-read errors with retry and ignores a superseded read', async () => {
  let resolve;
  readGitHubSnapshotFile.mockImplementation(() => new Promise(done => {resolve = done;}));
  act(() => root.render(<CodeDiffViewer repo={repo} observation={observation} change={{kind:'added',path:'old.py'}}/>));
  readGitHubSnapshotFile.mockRejectedValue(Error('Source unavailable'));
  act(() => root.render(<CodeDiffViewer repo={repo} observation={observation} change={{kind:'added',path:'current.py'}}/>));await settle();
  expect(host.querySelector('[role=alert]').textContent).toBe('Source unavailable');
  resolve({content:'obsolete code\n'});await settle();
  expect(host.textContent).not.toContain('obsolete code');
  readGitHubSnapshotFile.mockResolvedValue({content:'recovered code\n'});
  act(() => button('Retry code diff').click());await settle();
  expect(host.textContent).toContain('recovered code');
});
