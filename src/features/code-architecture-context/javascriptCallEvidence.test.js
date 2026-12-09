import { javascriptCallEvidence } from './javascriptCallEvidence';

test('records imported call sites and their actual lexical owners', () => {
  const calls = javascriptCallEvidence("const path = require('node:path');\nconst root = path.resolve('.');\nfunction build() { return path.join(root, 'out'); }", 'build.cjs');
  expect(calls).toEqual(expect.arrayContaining([
    expect.objectContaining({ from: '(module scope)', to: 'path.resolve', module: 'node:path', line: 2 }),
    expect.objectContaining({ from: 'build', to: 'path.join', module: 'node:path', line: 3 }),
  ]));
});

test('does not treat relative imports or shadowed parameters as external calls', () => {
  expect(javascriptCallEvidence("import local from './local.js'; import api from 'package'; function run(api) { api.send(); local(); }", 'task.mjs')).toEqual([]);
});

test('records callback ownership without inventing callable symbols', () => {
  expect(javascriptCallEvidence("import api from 'package'; queue.run(() => api.send());", 'task.mjs')).toEqual([
    expect.objectContaining({ from: 'queue.run callback', to: 'api.send', module: 'package' }),
  ]);
});
