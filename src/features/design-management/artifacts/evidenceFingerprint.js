import Sha256 from 'sha.js/sha256';
import { digestBytes } from '../../code-architecture-context/codeSourceAcquisition';
import { semanticHash } from './artifactModel';

export const EVIDENCE_DIGEST_PREFIX = 'evidence-v3:';
export const usesCompactEvidence = hash => typeof hash === 'string' && hash.startsWith(EVIDENCE_DIGEST_PREFIX);
const BLOCK = 64 * 1024;
const PAGE = 32;
const DICTIONARY_LIMIT = 4 * 1024 * 1024;
const LARGE_STRING = 512;

async function digestBlock(text) {
  const subtle = typeof crypto !== 'undefined' && crypto.subtle;
  if (!subtle) return new Sha256().update(text).digest('hex');
  const encoder = new TextEncoder();
  const bytes = encoder.encode(text);
  return digestBytes(bytes);
}

// Canonical, paged DAG. Equivalent content has the same encoding after an IDB
// clone or JSON round trip. References are local to this stream. Once the
// dictionary is full, new records stream through without growing the cache.
function* evidenceRecords(value) {
  const dictionary = new Map(), objects = new WeakMap(), strings = new Map();
  let remaining = DICTIONARY_LIMIT, next = 0;
  function* intern(node, original) {
    const record = JSON.stringify(node) + '\n';
    const known = dictionary.get(record);
    if (known !== undefined) return known;
    const ref = next++;
    if (record.length + 64 <= remaining) {
      dictionary.set(record, ref);
      remaining -= record.length + 64;
      if (original) objects.set(original, ref);
    } else remaining = 0;
    yield record;
    return ref;
  }
  function* encode(item) {
    if (typeof item === 'string' && item.length >= LARGE_STRING) {
      if (strings.has(item)) return [strings.get(item)];
      let tail = null;
      // Encode each page as JSON to preserve all UTF-16 code units, including
      // isolated surrogates and pairs crossing a page boundary.
      for (let offset = 0; offset < item.length; offset += 8192) {
        tail = yield* intern(['text', tail, item.slice(offset, offset + 8192)]);
      }
      if (item.length + 64 <= remaining) {
        strings.set(item, tail);
        remaining -= item.length + 64;
      }
      return [tail];
    }
    if (item === null || typeof item !== 'object') return item === undefined ? [] : item;
    if (objects.has(item)) return [objects.get(item)];
    const array = Array.isArray(item);
    const keys = array ? null : Object.keys(item).filter(key => item[key] !== undefined).sort();
    const count = array ? item.length : keys.length;
    let tail = null;
    for (let offset = 0; offset < count; offset += PAGE) {
      const children = [];
      for (let index = offset; index < Math.min(count, offset + PAGE); index++) {
        if (array) children.push(yield* encode(item[index]));
        else children.push([yield* encode(keys[index]), yield* encode(item[keys[index]])]);
      }
      tail = yield* intern([array ? 'items' : 'fields', tail, children]);
    }
    return [yield* intern([array ? 'array' : 'object', tail], item)];
  }
  yield JSON.stringify(['root', yield* encode(value)]) + '\n';
}

// At most two native digests are in flight per evidence worker. Complete
// records stay within a block (or form their own bounded block).
export async function fingerprintEvidence(value, { signal, onProgress } = {}) {
  const hashes = [];
  let pending = [], block = '', characters = 0, reported = 0;
  const checkCancelled = () => {
    if (signal?.aborted) throw signal.reason || new DOMException('Evidence preparation cancelled.', 'AbortError');
  };
  const flush = async () => {
    hashes.push(...await Promise.all(pending));
    checkCancelled();
    pending = [];
    if (characters - reported >= 1024 * 1024) {
      onProgress?.(characters);
      reported = characters;
    }
  };
  const submit = text => {
    characters += text.length;
    pending.push(digestBlock(text));
  };
  checkCancelled();
  for (const record of evidenceRecords(value)) {
    if (block.length && block.length + record.length > BLOCK) {
      submit(block);
      if (pending.length === 2) await flush();
      block = '';
    }
    block += record;
  }
  if (block) submit(block);
  await flush();
  if (characters !== reported) onProgress?.(characters);
  return EVIDENCE_DIGEST_PREFIX + semanticHash(hashes);
}

// Only fresh captures produce diagram references. Their digest covers the
// whole snapshot and the saved presentation. Element records are deterministic
// projections of that snapshot and remain intact in persisted manifests.
export function compactDocumentEvidence(entries) {
  return entries.flatMap(entry => {
    if (!usesCompactEvidence(entry.diagramHash)) return [entry];
    if (entry.sourceType === 'architecture-element') return [];
    if (entry.sourceType !== 'architecture-diagram') return [entry];
    const { snapshot, ...reference } = entry;
    return [reference];
  });
}
export function architectureEvidenceIdentity(source) {
  if (!source?.sourceType?.startsWith('architecture-') || !usesCompactEvidence(source.diagramHash)) return source;
  const { snapshot, element, ...reference } = source;
  return reference;
}

export function hashProjectManifest(manifest, legacyHash = semanticHash) {
  if (!usesCompactEvidence(manifest.baseHash)) return legacyHash(manifest);
  const entries = compactDocumentEvidence(manifest.entries).map(entry => {
    if (!entry.architectureEvidence?.length) return entry;
    return { ...entry, architectureEvidence: entry.architectureEvidence.map(source => {
      if (!usesCompactEvidence(source.diagramHash)) return source;
      const { snapshot, element, ...reference } = source;
      return reference;
    }) };
  });
  return EVIDENCE_DIGEST_PREFIX + legacyHash({ ...manifest, entries });
}
