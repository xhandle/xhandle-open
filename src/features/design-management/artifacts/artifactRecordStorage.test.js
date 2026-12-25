import 'fake-indexeddb/auto';
import { webcrypto } from 'crypto';
import { deserialize, serialize } from 'v8';
import { openArtifactDatabase } from './artifactRepository';
import { citationContext } from './artifactCitations';
import { createProjectEvidenceHash } from './projectEvidenceHash';
import { deleteStoredArtifact, readStoredArtifact, readStoredArtifactRevisions, readStoredArtifactSource, writeStoredArtifact } from './artifactRecordStorage';

test('large checkpoint and revision evidence uses bounded storage pages and retains exact values', async () => {
  const { crypto: oldCrypto, structuredClone: oldClone } = global;
  global.crypto = webcrypto;
  global.structuredClone = value => deserialize(serialize(value));
  const db = await openArtifactDatabase();
  const id = 'synthetic-paged-artifact';
  const content = 'Synthetic relationship evidence 🧩.'.repeat(52000) + '\ud800';
  const file = { filePath: 'synthetic.js', content };
  const sources = { hash: 'fixture-fingerprint', entries: [{ snapshot: { edges: Array.from({ length: 8 }, (_, index) => ({ index, file })) } }] };
  const job = { id, artifactId: id, projectId: 'synthetic', token: 'draft', version: 1, sources, sections: {} };
  try {
    await writeIn('jobs', store => writeStoredArtifact(store, job, true));
    const header = await db.get('jobs', id);
    expect(header.sources).toBeUndefined();
    expect(header.payloadPages.sources.pages).toBeGreaterThan(1);
    const saved = await readStoredArtifact(db.transaction('jobs').store, id);
    expect(saved).toEqual(job);
    const edges = saved.sources.entries[0].snapshot.edges;
    expect(edges[0].file).toBe(edges.at(-1).file);
    expect(edges[0].file.content).toBe(content);

    const checkpoint = { ...saved, version: 2, sections: { s1: [{ title: 'Synthetic draft', sourceIds: ['fixture-source'] }] } };
    await writeIn('jobs', store => writeStoredArtifact(store, checkpoint));
    expect((await db.get('jobs', id)).payloadPages.sources).toEqual(header.payloadPages.sources);
    expect(await readStoredArtifact(db.transaction('jobs').store, id)).toEqual(checkpoint);

    const revision = { id: `${id}:1`, artifactId: id, projectId: 'synthetic', sources: saved.sources, objects: checkpoint.sections.s1 };
    await writeIn('revisions', store => writeStoredArtifact(store, revision, true));
    expect(await readStoredArtifactRevisions(db.transaction('revisions').store, id)).toEqual([revision]);
    await writeIn('jobs', store => deleteStoredArtifact(store, id));
    expect(await db.getAllKeysFromIndex('jobs', 'artifactId', id)).toEqual([]);
  } finally {
    db.close();
    global.crypto = oldCrypto;
    global.structuredClone = oldClone;
  }

  async function writeIn(name, write) {
    const tx = db.transaction(name, 'readwrite');
    await write(tx.store);
    await tx.done;
  }
});

test('replacing the current manifest preserves evidence already cited by saved sections', async () => {
  const { crypto: oldCrypto, structuredClone: oldClone } = global;
  global.crypto = webcrypto;
  global.structuredClone = value => deserialize(serialize(value));
  const db = await openArtifactDatabase();
  const id = 'synthetic-historical-citation';
  const file = { content: 'Synthetic original evidence.'.repeat(60000) };
  const original = { id: 'diagram:fixture', snapshot: { nodes: [], edges: [{ file }] }, workspaceType: 'code-architecture' };
  const originalSources = { hash: 'original', entries: [original] };
  const job = { id, artifactId: id, projectId: 'synthetic', sources: originalSources,
    sections: { s1: [{ sourceIds: [original.id], sourceEvidence: [original] }] } };
  try {
    let tx = db.transaction('jobs', 'readwrite');
    await writeStoredArtifact(tx.store, job, true);
    await tx.done;
    expect((await db.get('jobs', id)).linkedEvidence).toContain('sections');

    const current = { ...original, snapshot: { nodes: [], edges: [] } };
    tx = db.transaction('jobs', 'readwrite');
    await writeStoredArtifact(tx.store, { ...job, sources: { hash: 'updated', entries: [current] } }, false, { changedFields: ['sources'] });
    await tx.done;
    const restored = await readStoredArtifact(db.transaction('jobs').store, id);
    expect(restored.sources.entries[0]).toEqual(current);
    expect(restored.sections.s1[0].sourceEvidence[0]).toEqual(original);
  } finally {
    db.close();
    global.crypto = oldCrypto;
    global.structuredClone = oldClone;
  }
});

test('draft checkpoints link exact citations to the manifest and keep historical evidence', async () => {
  const { crypto: oldCrypto, structuredClone: oldClone } = global;
  global.crypto = webcrypto;
  global.structuredClone = value => deserialize(serialize(value));
  const db = await openArtifactDatabase();
  const id = 'synthetic-linked-checkpoint';
  const body = '  Synthetic file text with 🧩 and controls\n'.repeat(56000) + '\ud800';
  const files = [{ path: 'fixture.js', content: body }, { path: 'other.js', content: body + 'distinct' }];
  const edge = { id: 'edge-a', from: 'node-a', to: 'node-b', row: { fromFunction: 'A', toFunction: 'B', codeEvidence: files } };
  const diagram = { id: 'diagram-a', diagramId: 'diagram-a', diagramHash: 'evidence-v3:synthetic', title: 'Fixture graph',
    sourceType: 'architecture-diagram', workspaceType: 'code-architecture', contentHash: 'diagram-fingerprint',
    snapshot: { nodes: [{ id: 'node-a', label: 'A' }, { id: 'node-b', label: 'B' }], edges: [edge, { ...edge, id: 'edge-b' }] } };
  const element = { id: 'element-a', diagramId: diagram.id, diagramHash: diagram.diagramHash, title: 'Fixture relationship',
    sourceType: 'architecture-element', workspaceType: 'code-architecture', contentHash: 'element-fingerprint', element: edge };
  const historical = { ...element, diagramHash: 'historical-fingerprint' };
  const sources = { hash: 'fixture', entries: [diagram, element] };
  const job = { id, artifactId: id, projectId: 'synthetic', token: 'draft', version: 1, sources, sections: {} };
  const write = async (next, add, options) => {
    const tx = db.transaction('jobs', 'readwrite');
    await writeStoredArtifact(tx.store, next, add, options);
    await tx.done;
  };
  try {
    await write(job, true);
    const original = await db.get('jobs', id);
    const saved = await readStoredArtifact(db.transaction('jobs').store, id, undefined, { draft: true });
    const [draftDiagram, draftElement] = saved.sources.entries;
    expect(draftDiagram.snapshot).toBeUndefined();
    expect(draftElement.element).toBeUndefined();
    expect(citationContext(saved.sources).sources).toEqual(citationContext(sources).sources);

    const checkpoint = { ...saved, version: 2, sections: { s1: [
      { title: 'Current', sourceIds: [diagram.id, element.id], sourceEvidence: [draftDiagram, draftElement] },
      { title: 'Historical', sourceIds: [element.id], sourceEvidence: [historical] },
    ] } };
    await write(checkpoint, false, { changedFields: ['sections'], previousRecord: saved });
    const header = await db.get('jobs', id);
    expect(header.payloadPages.sources).toEqual(original.payloadPages.sources);
    const full = await readStoredArtifact(db.transaction('jobs').store, id);
    const restored = full.sections.s1;
    expect(restored[0].sourceEvidence[0]).toBe(full.sources.entries[0]);
    expect(restored[0].sourceEvidence[1]).toBe(full.sources.entries[1]);
    expect(full.sources.entries[0].snapshot.edges[0]).toBe(full.sources.entries[1].element);
    expect(full.sources.entries[0].snapshot.edges[1].row.codeEvidence).toBe(full.sources.entries[1].element.row.codeEvidence);
    expect(restored[1].sourceEvidence[0]).toEqual(historical);
    const selected = await readStoredArtifactSource(db.transaction('jobs').store, id, 1);
    expect(selected.element.row.codeEvidence.map(file => file.content)).toEqual([body, body + 'distinct']);
    const cited = await readStoredArtifact(db.transaction('jobs').store, id, ['sections'], { citedOnly: true });
    expect(cited.sources).toBeUndefined();
    expect(cited.sections.s1).toEqual(restored);
    expect(cited.sections.s1[0].sourceEvidence[0].snapshot.edges[0]).toBe(cited.sections.s1[0].sourceEvidence[1].element);

    const store = db.transaction('jobs').store;
    const get = jest.fn(key => store.get(key));
    const projected = await readStoredArtifact({ get }, id, ['sections'], { citedOnly: true, referenceEvidence: true });
    const [current, prior] = projected.sections.s1;
    expect(current.sourceEvidence[0]).toMatchObject({ id: diagram.id, contentHash: diagram.contentHash });
    expect(current.sourceEvidence[0]).not.toHaveProperty('snapshot');
    expect(current.sourceEvidence[1]).not.toHaveProperty('element');
    expect(prior.sourceEvidence[0]).not.toHaveProperty('element');
    const hash = createProjectEvidenceHash({ projectEvidenceVersion: 3 });
    expect(hash(projected.sections)).toBe(hash(cited.sections));
    const { prefix, pages } = header.payloadPages.sources;
    expect(pages).toBeGreaterThan(4);
    expect(get.mock.calls.flat()).not.toContain(prefix + Math.floor(pages / 2));
    await write({ ...checkpoint, version: 3, state: 'paused' }, false, { changedFields: [], previousRecord: checkpoint });
    expect((await db.get('jobs', id)).payloadPages).toEqual(header.payloadPages);
  } finally {
    db.close();
    global.crypto = oldCrypto;
    global.structuredClone = oldClone;
  }
});

test('opening a legacy paged draft skips the middle of its embedded evidence graph', async () => {
  const { crypto: oldCrypto, structuredClone: oldClone } = global;
  global.crypto = webcrypto;
  global.structuredClone = value => deserialize(serialize(value));
  const db = await openArtifactDatabase();
  const id = 'synthetic-legacy-draft';
  const source = { id: 'fixture-evidence', sourceType: 'architecture-diagram', snapshot: {
    files: Array.from({ length: 8 }, (_, index) => ({ content: `Evidence ${index}.`.repeat(90000) })),
  } };
  const job = { id, artifactId: id, projectId: 'synthetic', sources: { hash: 'fixture', entries: [source] },
    sections: {
      first: [{ title: 'Opening', text: 'First saved section', sourceIds: [source.id], sourceEvidence: [{ ...source }] }],
      second: [{ title: 'Closing', text: 'Second saved section', sourceIds: [source.id], sourceEvidence: [{ ...source }] }],
    } };
  try {
    const tx = db.transaction('jobs', 'readwrite');
    await writeStoredArtifact(tx.store, job, true);
    const header = await tx.store.get(id);
    const { pages, prefix } = header.payloadPages.sections;
    expect(pages).toBeGreaterThan(8);
    delete header.payloadPages.sections.starts;
    await tx.store.put(header);
    await tx.done;

    const store = db.transaction('jobs').store;
    const get = jest.fn(key => store.get(key));
    const saved = await readStoredArtifact({ get }, id, ['sources', 'sections'], { overview: true });
    expect(saved.sections).toEqual({
      first: [{ title: 'Opening', text: 'First saved section', sourceIds: [source.id] }],
      second: [{ title: 'Closing', text: 'Second saved section', sourceIds: [source.id] }],
    });
    expect(saved.sources).toMatchObject({ hash: 'fixture', deferred: true });
    const pageKeys = get.mock.calls.map(([key]) => key);
    expect(pageKeys).toContain(prefix + '0');
    expect(pageKeys).toContain(prefix + (pages - 1));
    expect(pageKeys).not.toContain(prefix + Math.floor(pages / 2));
    expect(pageKeys.filter(key => key.startsWith(header.payloadPages.sources.prefix))).toEqual([]);
    expect(await readStoredArtifact(db.transaction('jobs').store, id)).toEqual(job);
  } finally {
    db.close();
    global.crypto = oldCrypto;
    global.structuredClone = oldClone;
  }
});
