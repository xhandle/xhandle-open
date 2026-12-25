import { webcrypto } from 'crypto';
import { TextEncoder as NodeTextEncoder } from 'util';
import { architectureDiagram } from './architectureSources';
import { compactDocumentEvidence, fingerprintEvidence, usesCompactEvidence } from './evidenceFingerprint';

const source = { projectId: 'fixture', workspaceType: 'functional', label: 'Fixture diagram' };
const relationship = { id: 'link', from: 'Sender', to: 'Receiver', controlAction: 'Send' };

test('compact diagram identities preserve citation IDs and cover the complete saved graph and presentation', async () => {
  const files = [{ filePath: 'sender.js', content: '// Saved synthetic source\n'.repeat(2000) }];
  const rows = [{ ...relationship, codeEvidence: { files }, sourceEvidence: { files } }];
  const capture = (nextRows, storage = {}) => architectureDiagram(source, nextRows, {
    compact: true, native: { rows: nextRows, storage },
  });
  const entries = await capture(rows);
  const [diagram, ...elements] = entries;
  expect(usesCompactEvidence(diagram.diagramHash)).toBe(true);
  expect(entries.map(entry => entry.id)).toEqual(architectureDiagram(source, rows).map(entry => entry.id));
  expect(elements.find(entry => entry.elementType === 'edge').element).toBe(diagram.snapshot.edges[0]);
  expect(diagram.snapshot.edges[0].row.codeEvidence.files).toBe(files);
  expect(compactDocumentEvidence(entries)).toEqual([expect.objectContaining({ id: diagram.id, diagramHash: diagram.diagramHash })]);
  expect(compactDocumentEvidence(entries)[0]).not.toHaveProperty('snapshot');
  expect((await capture(JSON.parse(JSON.stringify(rows))))[0].diagramHash).toBe(diagram.diagramHash);
  expect((await capture(rows, { comments: 'Saved review comment' }))[0].diagramHash).not.toBe(diagram.diagramHash);
  const edited = JSON.parse(JSON.stringify(rows));
  edited[0].sourceEvidence.files[0].content += '// Source edit';
  expect((await capture(edited))[0].diagramHash).not.toBe(diagram.diagramHash);
});

test('bounded native hashing and the browser fallback produce identical digests', async () => {
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const originalEncoder = globalThis.TextEncoder;
  // Distinct records exceed the interning budget. Copies after that point
  // still encode exactly like shared references.
  const shared = { payload: 'π'.repeat(8191) + '🚀\ud800', nested: [true, { key: 'saved' }] };
  const values = Array.from({ length: 78 }, (_, index) => ({ content: Array.from({ length: 8 }, (_, page) => `${index}/${page}/` + 'é'.repeat(8170)).join('') }));
  const evidence = [shared, ...values, shared, values[77], shared];
  let active = 0, maxActive = 0, maxBytes = 0;
  try {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {} });
    const fallback = await fingerprintEvidence(evidence);
    globalThis.TextEncoder = NodeTextEncoder;
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { subtle: { async digest(algorithm, bytes) {
      active++;
      maxActive = Math.max(maxActive, active);
      maxBytes = Math.max(maxBytes, bytes.byteLength);
      try { return await webcrypto.subtle.digest(algorithm, bytes); }
      finally { active--; }
    } } } });
    expect(await fingerprintEvidence(JSON.parse(JSON.stringify(evidence)))).toBe(fallback);
    expect(maxActive).toBe(2);
    expect(maxBytes).toBeLessThan(256 * 1024);
  } finally {
    if (originalCrypto) Object.defineProperty(globalThis, 'crypto', originalCrypto);
    else delete globalThis.crypto;
    globalThis.TextEncoder = originalEncoder;
  }
});

test('a cancelled digest stops before accepting its result', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(fingerprintEvidence({ evidence: 'Saved' }, { signal: controller.signal })).rejects.toHaveProperty('name', 'AbortError');
});
