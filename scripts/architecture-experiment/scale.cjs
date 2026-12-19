// Offline synthetic benchmark. Run as a standalone Node process from the repository root.
const path = require('node:path');
const assert = require('node:assert/strict');
const babel = require('@babel/core');
const load = require.extensions['.js'];
const sourcePath = path.resolve('src') + path.sep;
require.extensions['.js'] = (module, file) => {
  if (!file.startsWith(sourcePath)) return load(module, file);
  const result = babel.transformFileSync(file, {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  });
  module._compile(result.code, file);
};
const { scanPython } = require('../../src/features/semantic-experiment/catalogFirst');
const { generateModular } = require('../../src/features/semantic-experiment/moduleGraph');
require.extensions['.js'] = load;

const source = Array.from({length: 10}, (_, fn) => [
  'def evaluate_' + fn + '(sample):',
  '    """Condition the input and store its value."""',
  ...Array.from({length: 4}, (_, s) => [
    '    sample = stage_' + s + '(sample)', '    if sample < ' + s + ':',
    '        sample = ' + s, '    sample = sample + ' + s,
  ]).flat(),
  '    return sample', '',
]).flat().join('\n');

async function benchmark(n) {
  assert(Number.isSafeInteger(n) && n > 0, 'Supply a positive file count');
  const files = Array.from({length: n}, (_, i) => ({
    path: 'src/module' + Math.floor(i / 20) + '/file' + i + '.py',
  }));
  const start = performance.now();
  const scan = await scanPython({
    listFiles: async () => files, readText: async () => ({content: source}),
  }, null, undefined, true);
  const indexMs = performance.now() - start;
  let largest = 0;
  const out = await generateModular(scan, {hybrid: process.argv.includes('--hybrid'), mixed: true, send: async (prompt, signal, {kind}) => {
    largest = Math.max(largest, prompt.length);
    const data = JSON.parse(prompt.split('\n').at(-1));
    if (kind === 'module') return {
      roles: data.map(([id]) => [[id], 'Component ' + data[0][0], 'Check sample ' + id, 'Compare channel limits']),
    };
    if (kind === 'hierarchy') return {
      groups: [['Measurement', data.map(a => a[0])]],
      external: [['Provider', 'Service', 'Report value', 'Send result']],
    };
    if (kind === 'critique') return {findings: [], fixes: [], explained: []};
    assert.equal(kind, 'classify');
    const target = data.roles.find(r => r[0].startsWith('x'))[0];
    return {decisions: data.calls.map(([i]) => i % 4 === 1
      ? [i, 'A', target, 'service', 'Report sample', 'Send value'] : [i, 'I', 'Local'])};
  }});
  assert.equal(out.scorecard.classified, n * 40);
  assert.equal(out.counts.traces, n * 10);
  console.log(JSON.stringify({
    n, indexMs, totalMs: performance.now() - start, sites: scan.sites.length,
    characters: out.scorecard.promptCharacters, simulatedRequests: out.requests.length,
    largest, counts: out.counts, heap: process.memoryUsage().heapUsed,
  }));
}
benchmark(Number(process.argv[2]));
