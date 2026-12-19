const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, serialize, index, project } = require('./catalog.cjs');
const { account } = require('./evidence.cjs');
const { synthesize } = require('./synthesize.cjs');
const rows = ['a','b'].map((id, i) => [id, id, 'c', 'Include', 'assessment', 'why', 'data',
  'Supply sample', 'Sample, "value"', 'Transfer', 'Detail', 'Read', 'Consume', 'System',
  'Input', 'Filter', 'System', 'Output', 'Display', String(i+1), 't'+i]);
const base = index(rows);
const allocations = [...base.components].map(([component, path]) => ({ component, path, rationale: 'Role' }));
const group = { members: ['a','b'], name: 'Sample', description: 'Acquire', rationale: 'Same stream' };
const plan = { revision: base.revision, allocations, groups: [group] };

test('two passes can propose one responsibility across two files without losing evidence', async () => {
  const files = new Map([['a',['one.js']],['b',['two.js']]]);
  const calls = [];
  const proposal = await synthesize(rows, base, async (prompt, signal, { kind }) => {
    calls.push(kind);
    if (kind === 'capabilities') return { allocations };
    assert.match(prompt, /one.js/);
    assert.match(prompt, /two.js/);
    return { groups: [group] };
  }, { files });
  assert.deepEqual(calls, ['capabilities','responsibilities']);
  const result = project(rows, base, proposal);
  assert.equal(result.counts.endpoints, 2);
  assert.deepEqual(parse(serialize(result.projected)), result.projected);
  assert.deepEqual(result.projected.map(r => r.slice(19)), rows.map(r => r.slice(19)));
  assert.equal(rows[0][1], 'a');
});

test('reject stale, invented, overlapping, missing and conflicting assignments', () => {
  for (const change of [{ revision: 'old' }, { allocations: [] }, { groups: [group, group] },
    { groups: [{...group, members: ['a','x']}] }, { groups: [{...group, members: ['a','c']}] }]) {
    assert.throws(() => project(rows, base, { ...plan, ...change }));
  }
  const same = allocations.map(a => ({ ...a, path: allocations[0].path }));
  assert.throws(() => project(rows, base, { ...plan, allocations: same,
    groups: [{...group, members: ['a','c']}] }), /hides interaction/);
});

test('unmatched inventory records stay unresolved and references must agree', () => {
  const inventory = ['one','two','three','four'].map((path,i) => ({ row:i+1, trace:'t'+i, path }));
  const evidence = account(base, inventory, [{function_id:'a',source_rows:'[1,3]',traces:'["t0","t2"]'}]);
  assert.deepEqual(evidence.counts, { interaction:2, responsibilityOnly:1, unresolved:1 });
  assert.equal(evidence.crossFile, 1);
  assert.throws(() => account(base, inventory.slice(1)), /Unresolved evidence/);
});

test('uncertain internal links keep both endpoints and eligibility', () => {
  const changed = rows.map(row => row.map((v,i) => i === 6 ? 'Internal operations' : v));
  const input = index(changed);
  const result = project(changed, input, { ...plan, groups: [], revision: input.revision });
  assert.equal(result.review.length, 2);
  assert.equal(result.projected[0][6], 'unknown');
  assert.deepEqual(result.projected[0].slice(1,4), ['a','c','Include']);
});

test('bounded neighborhoods retain all units and keep matching responsibilities visible', async () => {
  const { replay } = require('./replay.cjs');
  const many = Array.from({length: 80}, (_, i) => rows[0].map((v, column) => ({
    0: 'edge-' + i, 1: 'unit-' + i, 7: i === 0 || i === 79 ? 'Filter response samples' : 'Measure channel ' + i,
    19: String(i+1), 20: 'trace-' + i
  })[column] || v));
  const proposal = { ...plan, revision: index(many).revision,
    groups: [{ ...group, members: ['unit-0', 'unit-79'] }] };
  const result = await replay(many, proposal);
  assert.equal(result.visible, 1);
  assert.ok(result.requests > 2 && result.largest <= 60000);
  assert.equal(project(many, index(many), proposal).counts.interactions, 80);
});

test('reject proposals from a different batch, invalid input and aborted synthesis', async () => {
  await assert.rejects(synthesize(rows, base, async () => ({ allocations,
    groups: [{ ...group, members: ['a','c'] }] })), /outside requested batch/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(synthesize(rows, base, () => assert.fail(), { signal: controller.signal }),
    { name: 'AbortError' });
  assert.throws(() => index([...rows, rows[0]]), /duplicate/);
  assert.throws(() => index([rows[0], [...rows[1].slice(0,20), 't0']]), /Conflicting trace/);
});

test('large catalogs bind shared parents and reject missing or conflicting allocations before caching', async () => {
  const many = Array.from({length: 64}, (_, i) => rows[0].map((v, column) => ({
    0: 'edge-' + i, 1: 'unit-' + i, 2: 'sink-' + i, 15: 'Filter ' + i, 18: 'Display ' + i,
    19: String(i+1), 20: 'trace-' + i
  })[column] || v));
  const input = index(many);
  let batches = 0, accepted = 0;
  const request = async (prompt, signal, { kind }) => {
    assert.ok(prompt.length <= 5000);
    if (kind !== 'capabilities') return { groups: [] };
    const batch = JSON.parse(prompt.split('\n').at(-1));
    batches++;
    if (batches > 1) assert.ok(batch.every(item => item.assignedParent?.[0] === 'Unified'));
    return { allocations: batch.map(({ component, path }) => ({
      component, path: ['Unified', ...path.slice(1)], rationale: 'Common capability'
    })) };
  };
  request.accept = (_, result) => { if (result.allocations) accepted++; };
  const result = await synthesize(many, input, request, { limit: 5000 });
  assert.ok(batches > 1 && accepted === batches);
  assert.equal(result.allocations.length, 128);
  assert.equal(project(many, input, result).counts.interactions, 64);
  await assert.rejects(synthesize(many, input, async () => ({ allocations: [] })), /Missing component/);
  let calls = 0;
  const conflict = async prompt => ({ allocations: JSON.parse(prompt.split('\n').at(-1)).map(
    ({ component, path }) => ({ component, path: ['Domain ' + calls++, ...path.slice(1)], rationale: 'Role' })) });
  conflict.accept = () => assert.fail('Cached invalid assignments');
  await assert.rejects(synthesize(many, input, conflict), /Conflicting parent/);
});
