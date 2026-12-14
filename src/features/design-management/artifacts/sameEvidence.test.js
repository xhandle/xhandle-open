import { sameEvidence } from './sameEvidence';
import { projectInputSources, sameProjectInputs } from './engineeringProjectModel';

test('compares shared and independently reconstructed evidence including nested changes', () => {
  const node = { id: 'node', values: [0, false, null, { text: 'original' }] };
  const left = { a: node, b: node, absent: undefined };
  const right = JSON.parse(JSON.stringify(left));
  expect(sameEvidence(left, right)).toBe(true);
  right.b.values[3].text = 'changed';
  expect(sameEvidence(left, right)).toBe(false);
  expect(sameEvidence({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  expect(sameEvidence([1, 2], [2, 1])).toBe(false);
  expect(sameEvidence([], {})).toBe(false);
  expect(sameEvidence({ a: null }, {})).toBe(false);
  expect(sameEvidence({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
});

test('undefined hashes do not bypass evidence comparison', () => {
  expect(sameProjectInputs({ entries: [{ id: 'a' }] }, { entries: [{ id: 'b' }] })).toBe(false);
});

test('resumes a legacy manifest with 25GB of expanded repeated evidence without rehashing or replacing it', () => {
  const payload = { text: 'x'.repeat(1000000) };
  const entries = Array.from({ length: 25000 }, (_, i) => ({ id: `e${i}`, payload }));
  const reconstructed = { text: payload.text };
  const base = { modules: [], entries: entries.map(entry => ({ ...entry, payload: reconstructed })), hash: 'verified-live-base' };
  const saved = { ...base, entries, baseHash: base.hash, dependencies: [], hash: 'original-checkpoint-hash' };
  const config = { templateId: 'conops' };
  const result = projectInputSources(config, [], base, { evidenceVersion: 1, savedSources: saved });
  expect(result).toBe(saved);
  expect(result.hash).toBe('original-checkpoint-hash');
  const changed = { ...base, entries: [...entries] };
  changed.entries[24000] = { ...entries[24000], payload: { text: 'changed' } };
  expect(() => projectInputSources(config, [], changed, { evidenceVersion: 1, savedSources: saved })).toThrow('Sources or upstream documents changed');
});
