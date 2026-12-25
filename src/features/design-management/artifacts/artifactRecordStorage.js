import { fitsArchiveLine } from '../../code-architecture-transfer/archiveValueStream';
import { newId } from './artifactModel';
import { projectDraftSources } from './artifactCitations';
import { fingerprintedArchitecturePayload } from './projectEvidenceHash';

const PAGE_PREFIX = '$xhandle-artifact-page:';
const FORMAT = 'artifact-pages-v1';
const INLINE_LIMIT = 8 * 1024 * 1024;
const PAGE_SIZE = 1024 * 1024;
const STRING_SIZE = 32 * 1024;
const payloadFields = new Set(['sources', 'objects', 'sections', 'previousSections', 'sectionParts', 'sectionSynthesis', 'evidenceBrief', 'previousEvidenceBrief', 'architectureSummaries', 'hazardSafetyIssues']);
const savedFields = new WeakMap();
const savedHeaders = new WeakMap();
const linkedFields = new Set(['objects', 'sections', 'previousSections']);
const draftSourcesField = 'draftSources';

function mapEvidence(field, value, map) {
  const rows = list => list.map(row => {
    if (!Array.isArray(row?.sourceEvidence) || !row.sourceEvidence.length) return row;
    const sourceEvidence = row.sourceEvidence.map(map);
    return sourceEvidence.some((entry, index) => entry !== row.sourceEvidence[index]) ? { ...row, sourceEvidence } : row;
  });
  return field === 'objects' ? rows(value) : Object.fromEntries(Object.entries(value).map(([key, list]) => [key, rows(list)]));
}

function architectureReference(source) {
  if (!source || typeof source !== 'object') return source;
  const payload = fingerprintedArchitecturePayload(source);
  const children = source.architectureEvidence?.map(architectureReference);
  if (!(payload && Object.prototype.hasOwnProperty.call(source, payload)) && !children?.some((child, index) => child !== source.architectureEvidence[index])) return source;
  const reference = { ...source };
  if (payload) delete reference[payload];
  if (children) reference.architectureEvidence = children;
  return reference;
}

const fieldPrefix = (id, field) => `${PAGE_PREFIX}${JSON.stringify([id, field])}:`;
const recordPrefix = id => `${PAGE_PREFIX}${JSON.stringify([id]).slice(0, -1)},`;
const prefixRange = prefix => IDBKeyRange.bound(prefix, `${prefix}\uffff`);

// Encode immutable evidence as a graph. Shared rows and file bodies remain
// shared, and each storage request moves only a bounded page of nodes.
async function writeField(store, record, field, value) {
  const prefix = `${fieldPrefix(record.id, field)}${newId()}:`;
  let nodes = [], bytes = 0, count = 0, pages = 0;
  const objects = new WeakMap(), strings = new Map(), starts = [];
  const flush = async () => {
    if (!nodes.length) return;
    starts.push(count - nodes.length);
    await store.put({ id: prefix + pages++, artifactId: record.artifactId, projectId: record.projectId, workspaceType: record.workspaceType, nodes });
    nodes = [];
    bytes = 0;
  };
  const add = async (node, size) => {
    if (bytes && bytes + size > PAGE_SIZE) await flush();
    bytes += size;
    nodes.push(node);
    return count++;
  };
  async function encode(item) {
    if (typeof item === 'string' && item.length > STRING_SIZE) {
      if (strings.has(item)) return [strings.get(item)];
      let tail = null;
      for (let end = item.length; end > 0; end -= STRING_SIZE) {
        const part = item.slice(Math.max(0, end - STRING_SIZE), end);
        tail = await add(['text', part, tail], 64 + part.length * 2);
      }
      if (strings.size < 8192) strings.set(item, tail);
      return [tail];
    }
    if (item == null || typeof item !== 'object' || item instanceof Date || item instanceof Blob) return item;
    if (objects.has(item)) return [objects.get(item)];
    const array = Array.isArray(item);
    const entries = array ? item : Object.keys(item);
    let tail = null;
    for (let end = entries.length; end > 0; end -= 32) {
      const part = [];
      let size = 64;
      for (let index = Math.max(0, end - 32); index < end; index++) {
        const key = array ? null : entries[index];
        const child = await encode(array ? item[index] : item[key]);
        size += 64 + (key?.length || 0) * 2 + (typeof child === 'string' ? child.length * 2 : 0);
        part.push(array ? child : [key, child]);
      }
      tail = await add([array ? 'array' : 'object', part, tail], size);
    }
    const ref = await add(['root', array, tail], 64);
    objects.set(item, ref);
    return [ref];
  }
  const root = await encode(value);
  await flush();
  return { prefix, pages, root, ...(field === 'sources' || linkedFields.has(field) ? { starts } : {}) };
}

async function readField(store, { prefix, pages, root }) {
  const values = [];
  const resolve = value => Array.isArray(value) ? values[value[0]] : value;
  for (let page = 0; page < pages; page++) {
    const data = await store.get(prefix + page);
    if (!data || !Array.isArray(data.nodes)) throw new Error('A saved artifact evidence page is missing. Restore it from backup before continuing.');
    for (const [type, part, tail] of data.nodes) {
      if (type === 'text') {
        values.push(part + (tail == null ? '' : values[tail]));
        if (tail != null) values[tail] = undefined;
      }
      else if (type === 'root') {
        const value = part ? [] : {};
        for (let next = tail; next != null;) {
          const [entries, rest] = values[next];
          if (part) for (const entry of entries) value.push(resolve(entry));
          else for (const [key, entry] of entries) Object.defineProperty(value, key, { value: resolve(entry), writable: true, enumerable: true, configurable: true });
          values[next] = undefined;
          next = rest;
        }
        values.push(value);
      } else values.push([part, tail]);
    }
  }
  return resolve(root);
}

// Follow only the graph nodes reachable from selected manifest entries.
function artifactPageReader(store, reference, { omitted = [], referenceEvidence = false } = {}) {
  const { prefix } = reference;
  const starts = reference.starts || new Array(reference.pages);
  // Legacy graphs assign refs in write order and end at the root. Discover
  // offsets from either end on demand so a small document with a large
  // embedded snapshot can skip the middle of its section archive.
  let firstUnknown = 0, lastUnknown = reference.pages - 1;
  let lower = 0, upper = reference.root?.[0] + 1;
  const pages = new Map(), decoded = new Map();
  async function pageAt(index) {
    if (!pages.has(index)) {
      const page = await store.get(prefix + index);
      if (!page?.nodes) throw new Error('A saved artifact evidence page is missing. Restore it from backup before continuing.');
      if (pages.size === 4) pages.delete(pages.keys().next().value);
      pages.set(index, page.nodes);
    }
    return pages.get(index);
  }
  async function node(ref) {
    while (!reference.starts && ref >= lower && ref < upper && firstUnknown <= lastUnknown) {
      if (ref - lower < upper - 1 - ref) {
        const index = firstUnknown++;
        starts[index] = lower;
        lower += (await pageAt(index)).length;
      } else {
        const index = lastUnknown--;
        upper -= (await pageAt(index)).length;
        starts[index] = upper;
      }
    }
    let start = !reference.starts && ref >= upper ? lastUnknown + 1 : 0;
    let end = !reference.starts && ref < lower ? firstUnknown : starts.length;
    while (start + 1 < end) {
      const middle = Math.floor((start + end) / 2);
      if (starts[middle] <= ref) start = middle;
      else end = middle;
    }
    return (await pageAt(start))[ref - starts[start]];
  }
  async function* parts(ref) {
    for (let next = (await node(ref[0]))[2]; next != null;) {
      const [, entries, tail] = await node(next);
      yield entries;
      next = tail;
    }
  }
  async function resolve(value) {
    if (!Array.isArray(value)) return value;
    const [ref] = value;
    if (decoded.has(ref)) return decoded.get(ref);
    const [type, part, tail] = await node(ref);
    let result;
    if (type === 'text') {
      const chunks = [part];
      for (let next = tail; next != null;) {
        const [, text, rest] = await node(next);
        chunks.push(text);
        next = rest;
      }
      result = chunks.join('');
    } else if (part) {
      result = [];
      for await (const entries of parts(value)) {
        for (const entry of entries) result.push(await resolve(entry));
      }
    } else {
      result = {};
      if (referenceEvidence) {
        // Determine whether the fingerprint covers this payload before
        // resolving its page references. The data may span thousands of pages.
        const fields = new Map();
        for await (const entries of parts(value)) for (const [key, entry] of entries) fields.set(key, entry);
        const sourceType = await resolve(fields.get('sourceType'));
        const payload = sourceType === 'architecture-diagram' || sourceType === 'architecture-element'
          ? fingerprintedArchitecturePayload({ sourceType, contentHash: await resolve(fields.get('contentHash')) }) : undefined;
        for (const [key, entry] of fields) if (key !== payload && !omitted.includes(key)) {
          Object.defineProperty(result, key, { value: await resolve(entry), writable: true, enumerable: true, configurable: true });
        }
      } else for await (const entries of parts(value)) for (const [key, entry] of entries) {
        if (!omitted.includes(key)) Object.defineProperty(result, key, { value: await resolve(entry), writable: true, enumerable: true, configurable: true });
      }
    }
    decoded.set(ref, result);
    return result;
  }
  return { parts, resolve };
}

async function* sourceReferences({ parts }, root) {
  let entriesRef;
  for await (const fields of parts(root)) {
    entriesRef = fields.find(([key]) => key === 'entries')?.[1];
    if (entriesRef) break;
  }
  if (!entriesRef) return;
  for await (const entries of parts(entriesRef)) {
    yield* entries;
  }
}

async function readSourcePositions(store, reference, positions, { referenceEvidence = false } = {}) {
  if (!positions.size) return new Map();
  const reader = artifactPageReader(store, reference, { referenceEvidence });
  const result = new Map();
  let position = 0;
  for await (const entry of sourceReferences(reader, reference.root)) {
    if (positions.has(position)) result.set(position, await reader.resolve(entry));
    if (result.size === positions.size) break;
    position++;
  }
  return result;
}

const registerFields = new Set(['id', 'title', 'sourceType', 'workspaceType', 'artifactTitle', 'diagramTitle', 'diagramId', 'diagramHash',
  'elementId', 'elementType', 'scenarioVersion', 'revision', 'level', 'abstraction', 'folderId', 'moduleId', 'rowId', 'kind', 'status']);
export async function readStoredArtifactRegister(store, id) {
  const record = await store.get(id);
  const reference = record?.payloadPages?.sources;
  if (!reference) return record?.sources && { ...record.sources, entries: record.sources.entries.map((entry, evidencePosition) => ({
    ...Object.fromEntries(Object.entries(entry).filter(([key]) => registerFields.has(key))), evidencePosition,
  })) };
  const reader = artifactPageReader(store, reference);
  const entries = [];
  for await (const entry of sourceReferences(reader, reference.root)) {
    const source = { evidencePosition: entries.length };
    for await (const fields of reader.parts(entry)) for (const [key, value] of fields) {
      if (registerFields.has(key)) source[key] = await reader.resolve(value);
    }
    entries.push(source);
  }
  return { ...record.payloadSourceIdentity, entries };
}

export async function readStoredArtifactSource(store, id, position) {
  const record = await store.get(id);
  if (!record) return undefined;
  const reference = record.payloadPages?.sources;
  return reference ? (await readSourcePositions(store, reference, new Set([position]))).get(position) : record.sources?.entries[position];
}

export async function readStoredObjectEvidence(store, id, objectId, sourceId, position) {
  const record = await store.get(id);
  if (!record) return undefined;
  for (const field of linkedFields) {
    const reference = record.payloadPages?.[field];
    let evidence;
    if (reference) {
      const reader = artifactPageReader(store, reference);
      async function* rows() {
        if (field === 'objects') { yield* reader.parts(reference.root); return; }
        for await (const groups of reader.parts(reference.root)) for (const [, group] of groups) yield* reader.parts(group);
      }
      for await (const batch of rows()) {
        for (const row of batch) {
          let matches = false, sourceEvidence;
          for await (const fields of reader.parts(row)) {
            matches ||= fields.some(([key, value]) => key === 'id' && value === objectId);
            sourceEvidence ||= fields.find(([key]) => key === 'sourceEvidence')?.[1];
          }
          if (!matches || !sourceEvidence) continue;
          for await (const sources of reader.parts(sourceEvidence)) for (const source of sources) {
            if (typeof source === 'number') {
              if (source === position) return readStoredArtifactSource(store, id, source);
            } else if (Array.isArray(source)) {
              for await (const fields of reader.parts(source)) {
                if (fields.some(([key, value]) => key === 'id' && value === sourceId)) return reader.resolve(source);
              }
            }
          }
        }
      }
    } else {
      const value = record[field];
      const rows = field === 'objects' ? value || [] : Object.values(value || {}).flat();
      evidence = rows.find(row => row.id === objectId)?.sourceEvidence;
    }
    for (const source of evidence || []) {
      if (typeof source === 'number' && source === position) return readStoredArtifactSource(store, id, source);
      if (source?.id === sourceId) return source;
    }
  }
  return undefined;
}

export async function readStoredArtifact(store, id, fields, { draft = false, citedOnly = false, previousSources, briefStatus = false, overview = false, referenceEvidence = false } = {}) {
  const record = await store.get(id);
  if (!record) return record;
  if (record.storageFormat !== FORMAT) {
    if (!fields) { savedHeaders.set(record, record); return record; }
    const value = Object.fromEntries(Object.entries(record).filter(([field]) => !payloadFields.has(field) || fields.includes(field)));
    if (referenceEvidence) for (const field of linkedFields) if (value[field]) value[field] = mapEvidence(field, value[field], architectureReference);
    if (briefStatus) value.hasEvidenceBrief = !!record.evidenceBrief;
    savedHeaders.set(value, record);
    return value;
  }
  const { storageFormat, payloadPages, payloadSourceIdentity, linkedEvidence, sourceDependencies, ...value } = record;
  // Older paged jobs have no projection. Keep their original sources and
  // evidence semantics until a full write can add the projection.
  const projected = draft && payloadPages[draftSourcesField];
  const deferSources = overview && !!(payloadPages.sources || [...linkedFields].some(field => payloadPages[field]));
  for (const field of payloadFields) {
    if (fields && !fields.includes(field)) { delete value[field]; continue; }
    if (field === 'sources' && deferSources) {
      value.sources = { ...payloadSourceIdentity, entries: [], deferred: true };
      continue;
    }
    const reference = field === 'sources' && projected ? projected : payloadPages[field];
    if (!reference) {
      if (referenceEvidence && linkedFields.has(field) && value[field]) value[field] = mapEvidence(field, value[field], architectureReference);
      continue;
    }
    if (linkedFields.has(field) && (deferSources || referenceEvidence)) {
      const reader = artifactPageReader(store, reference, { omitted: deferSources ? ['sourceEvidence'] : [], referenceEvidence });
      value[field] = await reader.resolve(reference.root);
    } else {
      value[field] = field === 'sources' && previousSources && savedFields.get(previousSources)?.prefix === reference.prefix
        ? previousSources : await readField(store, reference);
    }
    if (value[field] && typeof value[field] === 'object') savedFields.set(value[field], reference);
  }
  if (deferSources) {
    for (const field of linkedFields) if (value[field]) value[field] = mapEvidence(field, value[field], entry => {
      if (!entry || typeof entry === 'number') return null;
      return Object.fromEntries(Object.entries(entry).filter(([key]) => registerFields.has(key)));
    });
    for (const field of linkedFields) if (value[field]) {
      const rows = field === 'objects' ? value[field] : Object.values(value[field]).flat();
      for (const row of rows) if (row.sourceEvidence?.includes(null)) delete row.sourceEvidence;
    }
  } else if (linkedEvidence?.length) {
    let selected;
    if (citedOnly && !value.sources) {
      const positions = new Set();
      for (const field of linkedEvidence) if (value[field]) {
        const rows = field === 'objects' ? value[field] : Object.values(value[field]).flat();
        for (const row of rows) for (const entry of row.sourceEvidence || []) if (typeof entry === 'number') positions.add(entry);
      }
      selected = await readSourcePositions(store, payloadPages.sources, positions, { referenceEvidence });
    }
    for (const field of linkedEvidence) {
      if (!value[field]) continue;
      value[field] = mapEvidence(field, value[field], entry => {
        if (typeof entry !== 'number') return entry;
        if (!value.sources && !selected) return undefined;
        const source = value.sources ? value.sources.entries[entry] : selected.get(entry);
        if (!source) throw new Error('A saved artifact citation is missing. Restore it from backup before continuing.');
        return source;
      });
    }
  }
  if (briefStatus) value.hasEvidenceBrief = !!(payloadPages.evidenceBrief || record.evidenceBrief);
  savedHeaders.set(value, record);
  return value;
}

export async function readStoredArtifactSourceIdentity(store, id) {
  const record = await store.get(id);
  if (!record) return record;
  return { state: record.state, hash: (record.payloadSourceIdentity || record.sources)?.hash,
    baseHash: (record.payloadSourceIdentity || record.sources)?.baseHash,
    projectEvidenceVersion: (record.sourceDependencies || record.sources)?.projectEvidenceVersion };
}

export async function readStoredArtifactDependencies(store, id) {
  const record = await store.get(id);
  if (!record) return undefined;
  if (record.sourceDependencies) return record.sourceDependencies;
  const sources = record.payloadPages?.sources ? await readField(store, record.payloadPages.sources) : record.sources;
  return { dependencies: sources?.dependencies, projectEvidenceVersion: sources?.projectEvidenceVersion };
}

export async function writeStoredArtifact(store, record, add = false, { changedFields, previousRecord } = {}) {
  const previous = add ? null : savedHeaders.get(previousRecord) || await store.get(record.id);
  const payloadPages = {}, linkedEvidence = [];
  const recordToSave = { ...record };
  const sourcePages = previous?.payloadPages?.sources;
  const sourceRef = record.sources && savedFields.get(record.sources);
  const reuseSources = sourcePages && sourceRef && previous.projectId === record.projectId &&
    (sourcePages.prefix === sourceRef.prefix || previous.payloadPages[draftSourcesField]?.prefix === sourceRef.prefix);
  const packSources = reuseSources || (record.sources && !fitsArchiveLine(record.sources, INLINE_LIMIT));
  // An explicit manifest replacement can change the meaning of an old
  // position. Recover unchanged citations from the previous manifest before
  // publishing the replacement. Repository excerpts only append to it.
  const historicalFields = !reuseSources && changedFields?.includes('sources')
    ? (previous?.linkedEvidence || []).filter(field => !changedFields.includes(field)) : [];
  const historical = historicalFields.length
    ? await readStoredArtifact(store, record.id, historicalFields, { citedOnly: true }) : null;
  // References are local to the immutable manifest. Historical or edited
  // evidence that isn't the exact current entry is still saved verbatim.
  let sourcePositions;
  for (const field of payloadFields) {
    if (field === 'sources') continue;
    const old = previous?.payloadPages?.[field];
    if (previous && changedFields && !changedFields.includes(field) && !historicalFields.includes(field)) {
      delete recordToSave[field];
      if (old) payloadPages[field] = old;
      else if (field in previous) recordToSave[field] = previous[field];
      if (previous.linkedEvidence?.includes(field)) linkedEvidence.push(field);
      continue;
    }
    let value = historical?.[field] ?? record[field];
    if (!value) continue;
    if (packSources && linkedFields.has(field)) {
      const positions = sourcePositions ||= new Map(record.sources.entries.map((source, index) => [source, index]));
      let linked = false;
      value = mapEvidence(field, value, entry => {
        const position = positions.get(entry);
        if (position === undefined) return entry;
        linked = true;
        return position;
      });
      if (linked) linkedEvidence.push(field);
    }
    if (!fitsArchiveLine(value, INLINE_LIMIT)) {
      payloadPages[field] = await writeField(store, record, field, value);
      delete recordToSave[field];
    } else recordToSave[field] = value;
  }
  if (packSources) {
    payloadPages.sources = reuseSources ? sourcePages : await writeField(store, record, 'sources', record.sources);
    const oldDraft = reuseSources && previous.payloadPages[draftSourcesField];
    if (oldDraft) payloadPages[draftSourcesField] = oldDraft;
    else {
      const draft = projectDraftSources(record.sources);
      if (draft !== record.sources) payloadPages[draftSourcesField] = await writeField(store, record, draftSourcesField, draft);
    }
    delete recordToSave.sources;
  }
  if (Object.keys(payloadPages).length) {
    Object.assign(recordToSave, { storageFormat: FORMAT, payloadPages, linkedEvidence,
      payloadSourceIdentity: record.sources && { hash: record.sources.hash, baseHash: record.sources.baseHash },
      sourceDependencies: record.sources && { dependencies: record.sources.dependencies, projectEvidenceVersion: record.sources.projectEvidenceVersion } });
  }
  await store[add ? 'add' : 'put'](recordToSave);
  savedHeaders.set(record, recordToSave);
  if (packSources && !reuseSources) savedFields.set(record.sources, payloadPages.sources);
  for (const [field, reference] of Object.entries(previous?.payloadPages || {})) {
    if (reference.prefix !== payloadPages[field]?.prefix) await store.delete(prefixRange(reference.prefix));
  }
}

export async function deleteStoredArtifact(store, id) {
  await store.delete(prefixRange(recordPrefix(id)));
  await store.delete(id);
}

export async function readStoredArtifactRevisions(store, id, current) {
  const keys = await store.index('artifactId').getAllKeys(id);
  const revisions = [];
  for (const key of keys) if (!String(key).startsWith(PAGE_PREFIX)) revisions.push(key === current?.id ? current : await readStoredArtifact(store, key));
  return revisions;
}
