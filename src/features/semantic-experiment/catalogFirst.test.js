import { distinguishRoles, scanPython, generateCatalogFirst } from './catalogFirst';
import { verify } from './live';
import { parse } from './catalog';

jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub', () => () => null);

const provider = {
  listFiles: async () => [{ path: 'sensor.py' }, { path: 'test_sensor.py' }, { path: 'other.ts' }],
  readText: async () => ({ content: 'def observe(x):\n    record(x)\n    emit(x)\n' }),
};
const roles = [
  { key: 'read', name: 'Observe value', details: 'Acquire sample', path: ['System','Inputs','Sampler'], callers: [1] },
  { key: 'write', name: 'Record value', details: 'Store sample', path: ['System','Outputs','Recorder'], callers: [] }
];
const edge = { refs: [1], to: 'write', action: 'Submit sample', details: 'Pass sample for recording', kind: 'data' };
const response = async (_, signal, { kind }) => kind === 'capabilities' ? { roles } : { edges: [edge] };

test('role qualifiers preserve existing names and distinguish repeated callers in one file', () => {
  const names = ['Read', 'Read', 'Read', 'Read (sensor.py)', 'Read', 'Read'];
  const entries = names.map((name, i) => ({
    name, key: 'role' + i, path: ['System', 'Inputs', i === 4 ? 'Other' : 'Sampler']
  }));
  const qualify = () => distinguishRoles(entries, role => role.key === 'role5' ? undefined : 'sensor.py');
  qualify();
  const expected = ['Read', 'Read (sensor.py) #2', 'Read (sensor.py) #3', 'Read (sensor.py)', 'Read', 'Read (role5)'];
  expect(entries.map(role => role.name)).toEqual(expected);
  qualify();
  expect(entries.map(role => role.name)).toEqual(expected);
});

test('selection preserves unselected evidence outside the importable functional CSV', async () => {
  const scan = await scanPython(provider);
  expect(scan.files).toHaveLength(1);
  expect(scan.sites).toHaveLength(2);
  const result = await generateCatalogFirst(scan, { send: response });
  expect(result.ledger.filter(item => item.disposition === 'unselected')).toHaveLength(1);
  expect(result.unselected).toBe(1);
  expect(result.requests).toHaveLength(2);
  const [row] = parse(result.candidate);
  expect(row[3]).toBe('Needs Review');
  expect(row[20]).toBe(result.ledger[0].trace);
  verify(result.candidate);
});

test('missing callers, invented refs, duplicate evidence and invalid destinations fail closed', async () => {
  const scan = await scanPython(provider);
  for (const override of [{ roles: [] }, { edges: [{ ...edge, refs: [999] }] },
    { edges: [edge,edge] }, { edges: [{ ...edge, to: 'read' }] }, { edges: [{ ...edge, to: 'other' }] }]) {
    await expect(generateCatalogFirst(scan, { send: async () => ({ edges: [edge], roles, ...override }) })).rejects.toThrow();
  }
  const controller = new AbortController();
  controller.abort();
  await expect(generateCatalogFirst(scan, { send: response, signal: controller.signal })).rejects.toThrow();
});

test('concurrent selection rejects citations from a different batch', async () => {
  const scan = await scanPython({ ...provider, readText: async () => ({
    content: 'def observe(x):\n' + Array.from({ length: 49 }, (_, i) => '    send' + i + '(x)').join('\n')
  }) });
  expect(scan.sites).toHaveLength(49);
  await expect(generateCatalogFirst(scan, { send: response })).rejects.toThrow('Invalid citation');
});

if (process.env.LOCAL_PYTHON_BENCHMARK) {
  test('offline request sizing with synthetic responses and real import validation', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const root = process.env.LOCAL_PYTHON_BENCHMARK;
    const started = performance.now();
    const scan = await scanPython({
      listFiles: async () => fs.readdirSync(root, { recursive: true }).sort()
        .filter(name => !name.split(path.sep).some(part => part.startsWith('.') || ['venv','vendor','node_modules'].includes(part)))
        .map(name => ({ path: name })),
      readText: async file => ({ content: fs.readFileSync(path.join(root, file.path), 'utf8') }),
    });
    const scanned = performance.now();
    const result = await generateCatalogFirst(scan, { send: async (prompt, signal, { kind }) => {
      const data = JSON.parse(prompt.split('\n').at(-1));
      if (kind === 'capabilities') return { roles: [
        ...data.map(([id]) => ({ ...roles[0], key: 'c' + id, name: 'Caller ' + id, callers: [id] })), roles[1]
      ] };
      return { edges: data.sites.map(([ref]) => ({ ...edge, refs: [ref] })) };
    } });
    const projected = performance.now();
    verify(result.candidate);
    const validated = performance.now();
    expect(result.counts.traces).toBe(scan.sites.length);
    const sizes = result.requests.map(r => r.characters);
    console.info(JSON.stringify({ mode: 'offline mock', files: scan.files.length, callers: scan.callers.length,
      sites: scan.sites.length, records: scan.ledger.length, requests: sizes.length, largest: Math.max(...sizes),
      characters: sizes.reduce((a,b) => a + b), scanMs: scanned - started, mockAndExportMs: projected - scanned,
      verifyMs: validated - projected }));
  }, 60000);
}
