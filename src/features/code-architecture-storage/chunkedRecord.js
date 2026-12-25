// Versioned, content-addressed JSON tree. Public readers still receive the original
// objects. Chunks share the owning key prefix so backup and project deletion retain
// their existing scope rules. No total dataset byte/count admission limit.
const FORMAT = 'xhandle-json-tree-v1';
const PART = ':$part:';
const PAGE = 64;
const STRING_PAGE = 32768;
const verificationSessions = new WeakMap();
// One read/commit operation only. Never retain a session across writes or runs.
export function createRecordVerificationSession() {
  const session = {};
  verificationSessions.set(session, new WeakMap());
  return session;
}
export const isChunkedRecord = value => value?.format === FORMAT;
export const isRecordPart = key => String(key).includes(PART);
const pause = () => new Promise(resolve => setTimeout(resolve, 0));
const aborted = signal => { if (signal?.aborted) throw new DOMException('Analysis cancelled.', 'AbortError'); };
export function requestValue(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new DOMException('Storage transaction aborted.', 'AbortError'));
    tx.onerror = () => {}; // Wait for rollback before returning failure.
  });
}
export async function rawRecord(db, store, key, { signal } = {}) {
  aborted(signal);
  const tx = db.transaction(store, 'readonly');
  return new Promise((resolve, reject) => {
    const stop = () => { try { tx.abort(); } catch {} finish(signal.reason || new DOMException('Read cancelled.', 'AbortError')); };
    const finish = (error, value) => { signal?.removeEventListener('abort', stop); error ? reject(error) : resolve(value); };
    const request = tx.objectStore(store).get(key);
    request.onsuccess = () => finish(null, request.result?.value);
    request.onerror = () => finish(request.error);
    tx.onabort = () => finish(tx.error || new DOMException('Read aborted.', 'AbortError'));
    signal?.addEventListener('abort', stop, { once: true });
  });
}
export async function putRawRecord(db, store, key, value, { signal } = {}) {
  aborted(signal);
  const tx = db.transaction(store, 'readwrite');
  const done = transactionDone(tx);
  const stop = () => { try { tx.abort(); } catch {} };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    try { tx.objectStore(store).put({ key, value }); }
    catch (error) { stop(); await done.catch(() => {}); throw error; }
    await done;
  } finally { signal?.removeEventListener('abort', stop); }
}
async function digest(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

// Inline small JSON subtrees into existing value entries. Bound the inspection
// before serializing: a large dataset still uses the existing paged tree format.
function fitsInline(value, budget = 16384, depth = 0) {
  if (depth > 32) return -1;
  if (value === null || value === undefined) return budget - 4;
  if (typeof value === 'string') return budget - value.length * 6 - 2;
  if (typeof value !== 'object') return budget - 24;
  if (value instanceof Date) return budget - 32;
  budget -= 2;
  for (const name of Object.keys(value)) {
    budget -= name.length * 6 + 4;
    if (budget < 0) return -1;
    budget = fitsInline(value[name], budget, depth + 1);
    if (budget < 0) return -1;
  }
  return budget;
}

export async function stageRecord(db, store, key, value, { signal } = {}) {
  const pending = new Map(), seen = new WeakMap();
  let bytesWritten = 0, chunksWritten = 0, visits = 0;
  const flush = async () => {
    if (!pending.size) return;
    for(let attempt=0;;attempt++) {
      aborted(signal);
      const tx=db.transaction(store,'readwrite'), objectStore=tx.objectStore(store), done=transactionDone(tx);
      let failure, writtenBytes=0, writtenChunks=0;
      const stop=()=>{try{tx.abort();}catch{}};
      signal?.addEventListener('abort',stop,{once:true});
      const accept = (partKey,part,get) => {
        try {if(!get.result){objectStore.put({key:partKey,value:part});writtenBytes+=part.length*2;writtenChunks++;}}
        catch(error){failure=error;stop();}
      };
      for(const [partKey,part] of pending) {
        const get=objectStore.get(partKey);
        get.onsuccess=()=>accept(partKey,part,get);
      }
      try {await done;bytesWritten+=writtenBytes;chunksWritten+=writtenChunks;break;}
      catch(error) {
        const cause=failure || error;
        if(signal?.aborted || cause.name!=='AbortError' || attempt>=2)throw cause;
        await new Promise(resolve=>setTimeout(resolve,100*(attempt+1)));
      } finally {signal?.removeEventListener('abort',stop);}
    }
    pending.clear();
    await pause();
  };
  const save = async node => {
    const text = JSON.stringify(node);
    const partKey = `${key}${PART}${await digest(text)}`;
    pending.set(partKey, text);
    if (pending.size >= PAGE) await flush();
    return partKey;
  };
  const pages = async (type, values) => {
    let level = [];
    for (let i = 0; i < values.length; i += PAGE) level.push(await save([type, values.slice(i, i + PAGE)]));
    if (!level.length) return save([type, []]);
    // Page tree bounds individual records even for millions of children.
    while (level.length > 1) {
      const next = [];
      for (let i = 0; i < level.length; i += PAGE) next.push(await save(['pages', level.slice(i, i + PAGE)]));
      level = next;
    }
    return level[0];
  };
  const encode = async input => {
    aborted(signal);
    if (++visits % 256 === 0) await pause();
    if (input === null || typeof input !== 'object') {
      if (typeof input === 'string' && input.length > STRING_PAGE) {
        const refs = [];
        for (let i = 0; i < input.length; i += STRING_PAGE) refs.push(await save(['value', input.slice(i, i + STRING_PAGE)]));
        return save(['string', await pages('array', refs.map(ref => ({ ref })))]);
      }
      return save(['value', input === undefined ? null : input]);
    }
    if (seen.has(input)) return seen.get(input);
    if (input instanceof Date) return encode(input.toJSON());
    const entries = [];
    if (Array.isArray(input)) {
      for (const item of input) entries.push(await child(item));
    } else {
      for (const name of Object.keys(input)) if (input[name] !== undefined && typeof input[name] !== 'function') entries.push([name, await child(input[name])]);
    }
    const ref = await pages(Array.isArray(input) ? 'array' : 'object', entries);
    seen.set(input, ref);
    return ref;
  };
  const child = async input => {
    // Small row/evidence subtrees stay in the page. Larger compounds and strings
    // retain the original tree representation and independent hydration semantics.
    if (input && typeof input === 'object' && fitsInline(input) >= 0) return { value: input };
    // Scalars stay inline; large compound objects are deduplicated.
    if (input == null || (typeof input !== 'object' && (typeof input !== 'string' || input.length <= STRING_PAGE))) return { value: input ?? null };
    return { ref: await encode(input) };
  };
  const root = await encode(value);
  await flush();
  aborted(signal);
  return { format: FORMAT, root, bytesWritten, chunksWritten };
}

// Cache serialized chunks only. Caching decoded subtrees retained a second tree
// while mutable readers received copies of it. Ordinary reads still own every
// mutable value; immutable evidence sharing is an explicit UI-boundary option.
export function freezeEvidence(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) freezeEvidence(child);
  return Object.freeze(value);
}
const evidenceField = (parent, field) => (parent === 'codeEvidence' && (field === 'files' || field === 'sourceFunctions')) ||
  (parent === 'sourceEvidence' && (field === 'files' || field === 'functions'));
const evidencePath = path => evidenceField(path[path.length - 2], path[path.length - 1]) ||
  evidenceField(path[path.length - 3], path[path.length - 2]);

function recordReader(db, store, { signal, cacheBytes = 4 * 1024 * 1024, immutableEvidence = false, onMetrics, prefetchedParts, consumeParts = false, parallelRows = false, sharedEvidenceLimit = Infinity, sharedEvidenceBytes = Infinity } = {}) {
  const cache = new Map(), evidence = new Map();
  let bytes = 0, evidenceBytes = 0, peakCacheBytes = 0, chunksRead = 0, lastYield = Date.now();
  let yielding;
  const tick = async () => {
    aborted(signal);
    if (!yielding && Date.now() - lastYield >= 8) {
      yielding = pause().then(() => { lastYield = Date.now(); yielding = null; });
    }
    // Concurrent readers resume together so they can share the next IDB read.
    if (yielding) { await yielding; aborted(signal); }
  };
  // A page has at most PAGE active rows. Coalesce their next misses into
  // one read-only transaction, including misses below the row descriptors.
  let pending;
  function readPart(key) {
    if (!parallelRows) return rawRecord(db, store, key, {signal});
    if (!pending) {
      const batch = {refs:new Set(), values:new Map()};
      batch.ready = Promise.resolve().then(() => {
        pending = null;
        const records = Array.from(batch.refs, root => ({format:FORMAT, root}));
        return prefetchRowParts(db, store, records, {signal}, batch.values);
      });
      pending = batch;
    }
    const batch = pending;
    batch.refs.add(key);
    return batch.ready.then(() => batch.values.get(key));
  }
  const part = async key => {
    await tick();
    let text = cache.get(key);
    if (text !== undefined) { cache.delete(key); cache.set(key, text); }
    else {
      text = prefetchedParts?.has(key) ? prefetchedParts.get(key) : await readPart(key);
      if (consumeParts) prefetchedParts.delete(key);
      if (typeof text !== 'string') throw new Error('Saved analysis is missing a data chunk. Restore its complete backup.');
      // Several rows can request the same immutable chunk in one batch.
      if (cache.has(key)) return parsePart(text);
      chunksRead++;
      const size = text.length * 2;
      while (bytes + size > cacheBytes && cache.size) { const oldest = cache.keys().next().value; bytes -= cache.get(oldest).length * 2; cache.delete(oldest); }
      if (size <= cacheBytes) { cache.set(key, text); bytes += size; peakCacheBytes = Math.max(peakCacheBytes, bytes); }
      onMetrics?.({ cacheBytes: bytes, peakCacheBytes, chunksRead });
    }
    return parsePart(text);
  };
  function parsePart(text) {
    const node = JSON.parse(text);
    if (!Array.isArray(node) || node.length !== 2 || !['value', 'array', 'object', 'pages', 'string'].includes(node[0])) throw new Error('Unsupported analysis storage chunk.');
    if (['array', 'object', 'pages'].includes(node[0]) && !Array.isArray(node[1])) throw new Error('Invalid analysis storage page.');
    return node;
  }
  const decode = async (key, advance = () => {}, weight = 1, path = [], parents = new Set(), charge) => {
    if (parents.has(key)) throw new Error('Cyclic analysis storage chunk.');
    const shared = immutableEvidence && evidencePath(path);
    if (shared && evidence.has(key)) {
      const value = evidence.get(key);
      if (sharedEvidenceLimit !== Infinity || sharedEvidenceBytes !== Infinity) { evidence.delete(key); evidence.set(key, value); }
      charge?.(value.data);
      advance(weight);
      return value.data;
    }
    const next = new Set(parents); next.add(key);
    const [type, data] = await part(key);
    const partWeight = weight / Math.max(1, data?.length || 0);
    const child = async (entry, name) => {
      if (!entry || typeof entry !== 'object') throw new Error('Invalid analysis storage entry.');
      const childPath = [...path, name];
      if (Object.prototype.hasOwnProperty.call(entry, 'ref')) {
        if (typeof entry.ref !== 'string') throw new Error('Invalid analysis storage reference.');
        return decode(entry.ref, advance, partWeight, childPath, next, charge);
      }
      if (!Object.prototype.hasOwnProperty.call(entry, 'value')) throw new Error('Invalid analysis storage entry.');
      charge?.(entry.value);
      advance(partWeight); return immutableEvidence && evidencePath(childPath) ? freezeEvidence(entry.value) : entry.value;
    };
    let result;
    if (type === 'value') { charge?.(data); advance(weight); result = data; }
    else if (type === 'string') {
      result = (await decode(data, advance, weight, path, next, charge)).join('');
      charge?.(result);
    }
    else if (parallelRows && type === 'array' && path.length === 0) {
      // Parallelize only the outer row array. Nested fan-out stays sequential.
      result = [];
      if (!data.length) advance(weight);
      for (let i = 0; i < data.length; i += PAGE) {
        const batch = data.slice(i,i+PAGE).map((entry,j) => child(entry,i+j));
        const settled = await Promise.allSettled(batch);
        for (const item of settled) {
          if (item.status === 'rejected') throw item.reason;
          result.push(item.value);
        }
      }
    }
    else {
      if (!data.length) advance(weight);
      result = type === 'object' ? {} : [];
      charge?.(result);
      // Sequential decoding bounds pending work as well as cached bytes.
      for (let i = 0; i < data.length; i++) {
        if (type === 'array') result.push(await child(data[i], i));
        else if (type === 'object') {
          if (!Array.isArray(data[i]) || data[i].length !== 2 || typeof data[i][0] !== 'string') throw new Error('Invalid analysis storage property.');
          const [name, entry] = data[i];
          charge?.(name);
          Object.defineProperty(result, name, {value: await child(entry, name), enumerable: true, writable: true, configurable: true});
        } else {
          if (typeof data[i] !== 'string') throw new Error('Invalid analysis storage page reference.');
          const page = await decode(data[i], advance, partWeight, path, next, charge);
          if (Array.isArray(page)) { for (const entry of page) result.push(entry); }
          else { if (Array.isArray(result)) result = {}; for (const name of Object.keys(page)) Object.defineProperty(result, name, {value:page[name], enumerable:true, writable:true, configurable:true}); }
        }
      }
    }
    if (shared) {
      if (evidence.has(key)) return evidence.get(key).data;
      freezeEvidence(result);
      const size = sharedEvidenceBytes === Infinity ? 0 : estimateRecordBytes(result, sharedEvidenceBytes);
      if (size <= sharedEvidenceBytes) {
        while (evidence.size && (evidence.size >= sharedEvidenceLimit || evidenceBytes + size > sharedEvidenceBytes)) {
          const oldest = evidence.keys().next().value;
          evidenceBytes -= evidence.get(oldest).size;
          evidence.delete(oldest);
        }
        evidence.set(key, { data: result, size });
        evidenceBytes += size;
      }
    }
    return result;
  };
  return { part, decode, tick, decodeBounded: (ref, charge) => decode(ref, undefined, undefined, undefined, undefined, charge) };
}

// Large desktop snapshots contain many small, hash-addressed parts. Read
// disjoint key ranges in batches instead of waiting for each child lookup.
// Only one load may borrow the extra memory. The map lives for one read.
let prefetchBusy = false;
async function prefetchArchitectureParts(db, store, prefix, options, parts) {
  const {signal, canPrefetch, onProgress} = options;
  const range = IDBKeyRange.bound(prefix, prefix + '\uffff', true);
  const total = await requestValue(db.transaction(store, 'readonly').objectStore(store).count(range));
  if (total < 1024 || total > 350000) return;
  const maxBytes = 3 * 1024 ** 3;
  let bytes = 0, stopped = false, reported = 0;
  async function scan(digit) {
    const start = prefix + digit;
    let lower = start;
    while (!stopped) {
      aborted(signal);
      if (!canPrefetch()) { stopped = true; break; }
      const tx = db.transaction(store, 'readonly');
      const keys = IDBKeyRange.bound(lower, start + '\uffff', true);
      const rows = await requestValue(tx.objectStore(store).getAll(keys, 128));
      aborted(signal);
      if (stopped) break;
      for (const row of rows) {
        if (typeof row.value !== 'string') continue;
        bytes += 128 + 2 * (row.key.length + row.value.length);
        if (bytes > maxBytes) { stopped = true; break; }
        parts.set(row.key, row.value);
      }
      const percent = Math.floor(parts.size * 50 / total);
      if (percent > reported) { reported = percent; onProgress?.(percent); }
      if (rows.length < 128) break;
      lower = rows[rows.length - 1].key;
    }
  }
  const hex = '0123456789abcdef';
  for (let i = 0; i < hex.length && !stopped; i += 4) {
    const results = await Promise.allSettled(Array.from(hex.slice(i, i + 4), scan));
    aborted(signal);
    if (results.some(result => result.status === 'rejected')) stopped = true;
  }
  if (stopped) parts.clear();
}

export async function hydrateArchitectureRows(db, store, scope, record, options) {
  const prefix = scope + PART;
  if (prefetchBusy || !options.canPrefetch?.() || !isChunkedRecord(record) ||
      !record.root?.startsWith(prefix)) return hydrateRecord(db, store, record, options);
  prefetchBusy = true;
  const parts = new Map();
  try {
    try {
      await prefetchArchitectureParts(db, store, prefix, options, parts);
    } catch (error) {
      // Optional range reads must never prevent a normal keyed read.
      aborted(options.signal);
      parts.clear();
    }
    if (!parts.size) return await hydrateRecord(db, store, record, options);
    return await hydrateRecord(db, store, record, {
      ...options, prefetchedParts: parts, consumeParts:true,
      onProgress: percent => options.onProgress?.(50 + Math.floor(percent / 2)),
    });
  } finally {
    parts.clear();
    prefetchBusy = false;
  }
}

export async function hydrateRecord(db, store, value, options = {}) {
  aborted(options.signal);
  let completed = 0, reported = -1;
  const report = percent => { const next = Math.max(reported, Math.min(100, Math.floor(percent))); if (next !== reported) { reported = next; options.onProgress?.(next); } };
  report(0);
  if (!isChunkedRecord(value)) { report(100); return value; }
  const reader = recordReader(db, store, options);
  const result = await reader.decode(value.root, weight => { completed += weight; report(Math.min(99, completed * 100)); });
  aborted(options.signal); report(100); return result;
}

// Visit the stored array a page at a time. Consumers can stop after a preview;
// no complete result or decoded-tree cache is constructed along the way.
export async function* iterateRecordArray(db, store, value, options = {}) {
  const { signal, batchRows = 128, batchBytes = 2 * 1024 * 1024, offset = 0, limit = Infinity } = options;
  if (!(batchRows > 0) || !(batchBytes > 0)) throw new Error('Batch limits must be positive.');
  const reader = recordReader(db, store, options);
  let index = 0, emitted = 0, batch = [], bytes = 0;
  async function* entries(ref, parents = new Set()) {
    aborted(signal);
    if (parents.has(ref)) throw new Error('Cyclic analysis storage chunk.');
    const next = new Set(parents); next.add(ref);
    const [type, data] = await reader.part(ref);
    if (type === 'pages') { for (const child of data) yield* entries(child, next); }
    else if (type === 'array') { for (const entry of data) yield entry; }
    else throw new Error('Saved analysis record is not an array.');
  }
  const source = isChunkedRecord(value) ? entries(value.root) : (async function* () { if (!Array.isArray(value)) throw new Error('Saved analysis record is not an array.'); for (const row of value) yield {value:row}; })();
  for await (const entry of source) {
    if (emitted >= limit) break;
    if (index++ < offset) continue;
    const row = Object.prototype.hasOwnProperty.call(entry, 'ref') ? await reader.decode(entry.ref) : entry.value;
    const size = JSON.stringify(row)?.length * 2 || 4;
    if (batch.length && (bytes + size > batchBytes || batch.length >= batchRows)) { yield batch; batch = []; bytes = 0; }
    batch.push(row); bytes += size; emitted++;
    await reader.tick();
  }
  if (batch.length) yield batch;
}

export async function countRecordArray(db, store, value, options = {}) {
  if (!isChunkedRecord(value)) return Array.isArray(value) ? value.length : 0;
  const reader = recordReader(db, store, options);
  const count = async (ref, parents = new Set()) => {
    if (parents.has(ref)) throw new Error('Cyclic analysis storage chunk.');
    const next = new Set(parents); next.add(ref);
    const [type, data] = await reader.part(ref);
    if (type === 'array') return data.length;
    if (type !== 'pages') throw new Error('Saved analysis record is not an array.');
    let total = 0;
    for (const child of data) total += await count(child, next);
    return total;
  };
  return count(value.root);
}

// Validate the graph without hydrating its repeated evidence. Only compact
// visited keys survive a chunk visit. Hash verification is optional for legacy
// encodings; publication enables it for the content-addressed current format.
export async function inspectRecord(db, store, value, { prefix, verifyHashes = false, verificationSession, ...options } = {}) {
  const reader = recordReader(db, store, options), visited = new Map(), active = new Set();
  const sessions = verifyHashes && prefix && verificationSessions.get(verificationSession);
  let verified;
  if (sessions) {
    if (!sessions.has(db)) sessions.set(db, new Map());
    const records = sessions.get(db), namespace = JSON.stringify([store, prefix]);
    if (!records.has(namespace)) records.set(namespace, new Map());
    verified = records.get(namespace);
  }
  const validate = async ref => {
    aborted(options.signal);
    if (typeof ref !== 'string' || (prefix && !ref.startsWith(prefix + PART))) throw new Error('Analysis chunk belongs to another record.');
    if (active.has(ref)) throw new Error('Cyclic analysis storage chunk.');
    if (visited.has(ref)) return visited.get(ref);
    if (verified?.has(ref)) { const result=verified.get(ref);visited.set(ref,result);return result; }
    active.add(ref);
    const [type, data] = await reader.part(ref);
    if (verifyHashes && ref !== `${prefix}${PART}${await digest(JSON.stringify([type, data]))}`) throw new Error('Analysis chunk checksum does not match.');
    let count = 0, kind = type;
    const child = async entry => {
      if (!entry || typeof entry !== 'object') throw new Error('Invalid analysis storage entry.');
      if (Object.prototype.hasOwnProperty.call(entry, 'ref')) return validate(entry.ref);
      if (!Object.prototype.hasOwnProperty.call(entry, 'value')) throw new Error('Invalid analysis storage entry.');
      return {kind:typeof entry.value};
    };
    if (type === 'array') { for (const entry of data) await child(entry); count = data.length; }
    else if (type === 'object') {
      for (const property of data) { if (!Array.isArray(property) || property.length !== 2 || typeof property[0] !== 'string') throw new Error('Invalid analysis storage property.'); await child(property[1]); }
    } else if (type === 'pages') {
      for (const ref of data) { const page = await validate(ref); if (!['array', 'object'].includes(page.kind) || (kind !== 'pages' && kind !== page.kind)) throw new Error('Inconsistent analysis storage pages.'); kind = page.kind; count += page.count; }
      if (!data.length) kind = 'array';
    } else if (type === 'string') { const chars = await validate(data); if (chars.kind !== 'array') throw new Error('Invalid analysis storage string.'); }
    const result = {kind, count}; active.delete(ref); visited.set(ref, result); verified?.set(ref,result); return result;
  };
  if (!isChunkedRecord(value)) return {kind:Array.isArray(value) ? 'array' : typeof value, count:Array.isArray(value) ? value.length : 0};
  const result = await validate(value.root);
  return {...result, chunks:visited.size};
}

// Read a single manifest property without expanding its other fields.
export async function readRecordProperty(db, store, value, name, options = {}) {
  if (!isChunkedRecord(value)) return value?.[name];
  const reader = recordReader(db, store, options);
  const find = async (ref, parents = new Set()) => {
    if (parents.has(ref)) throw new Error('Cyclic analysis storage chunk.');
    const next = new Set(parents); next.add(ref);
    const [type, data] = await reader.part(ref);
    if (type === 'pages') { for (const child of data) { const found = await find(child, next); if (found.found) return found; } return {found:false}; }
    if (type !== 'object') throw new Error('Saved analysis manifest is not an object.');
    const entry = data.find(([key]) => key === name)?.[1];
    return entry ? {found:true, value:Object.prototype.hasOwnProperty.call(entry, 'ref')
      ? options.descriptorOnly ? {format:FORMAT, root:entry.ref} : await reader.decode(entry.ref)
      : entry.value} : {found:false};
  };
  return (await find(value.root)).value;
}
export async function readRecord(db, store, key, options) { return hydrateRecord(db, store, await rawRecord(db, store, key), options); }
export async function writeRecord(db, store, key, value, options) {
  const before=await rawRecord(db,store,key);
  const baseline=isChunkedRecord(before) ? before.root : JSON.stringify(before);
  if (options && Object.prototype.hasOwnProperty.call(options, 'expectedBaseline') && options.expectedBaseline !== baseline) {
    throw Object.assign(new Error('Saved analysis changed while the functional model was being generated.'), { code: 'SOURCE_PUBLICATION_CONFLICT' });
  }
  const staged = await stageRecord(db, store, key, value, options);
  aborted(options?.signal);
  const tx=db.transaction(store,'readwrite'), objectStore=tx.objectStore(store), done=transactionDone(tx);
  let failure;
  const current=objectStore.get(key);
  current.onsuccess=()=>{
    try {
      const data=current.result?.value;
      if((isChunkedRecord(data)?data.root:JSON.stringify(data))!==baseline) throw Object.assign(new Error('Saved analysis changed during this write. Current results were preserved.'),{code:'SOURCE_PUBLICATION_CONFLICT'});
      if (!isChunkedRecord(data) || data.root !== staged.root) objectStore.put({key,value:staged});
      for (const removeKey of options?.removeKeys || []) objectStore.delete(removeKey);
    } catch(error) {failure=error;tx.abort();}
  };
  try {await done;}catch(error){throw failure || error;}
  return staged;
}

// Build an array manifest from bounded batches using the same page format as stageRecord.
export async function stageArrayBatches(db, store, key, batches, {signal, reuseDescriptors = false} = {}) {
  let roots = [];
  for await (const rows of batches) {
    if (!reuseDescriptors) {
      if (rows.length) roots.push((await stageRecord(db,store,key,rows,{signal})).root);
      continue;
    }
    // Existing immutable rows retain their content-addressed references. Only
    // changed rows are encoded; the new manifest is still published atomically.
    for(let offset=0;offset<rows.length;offset+=PAGE) {
      const entries=[];
      for(const row of rows.slice(offset,offset+PAGE)) {
        aborted(signal);
        if(isChunkedRecord(row))entries.push({ref:row.root});
        else if(fitsInline(row)>=0)entries.push({value:row});
        else entries.push({ref:(await stageRecord(db,store,key,row,{signal})).root});
      }
      const text=JSON.stringify(['array',entries]),ref=key+PART+await digest(text);
      await putRawRecord(db,store,ref,text);roots.push(ref);
      await pause();
    }
  }
  if (!roots.length) return stageRecord(db,store,key,[],{signal});
  while (roots.length > 1) {
    const next = [];
    for (let i=0; i<roots.length; i+=PAGE) {
      aborted(signal);
      const node = JSON.stringify(['pages',roots.slice(i,i+PAGE)]);
      const ref = key+PART+await digest(node);
      await putRawRecord(db,store,ref,node);
      next.push(ref);
    }
    roots = next;
  }
  return {format:FORMAT,root:roots[0]};
}

// Descriptor-only iteration never follows a relationship's evidence references.
export async function* iterateRecordArrayDescriptors(db, store, value, options = {}) {
  const reader=recordReader(db,store,options);
  async function* visit(ref,parents=new Set()) {
    if(parents.has(ref))throw new Error('Cyclic analysis storage chunk.');
    const next=new Set(parents);next.add(ref);
    const [type,data]=await reader.part(ref);
    if(type==='pages'){for(const page of data)yield* visit(page,next);}
    else if(type==='array'){for(const entry of data){await reader.tick();yield Object.prototype.hasOwnProperty.call(entry,'ref')?{format:FORMAT,root:entry.ref}:entry.value;}}
    else throw new Error('Saved analysis record is not an array.');
  }
  if(isChunkedRecord(value))yield* visit(value.root);
  else if(Array.isArray(value)){for(const row of value){await reader.tick();yield row;}}
  else throw new Error('Saved analysis record is not an array.');
}

// Project metadata without decoding codeEvidence/sourceEvidence siblings.
function inlineFields(value, fields) {
  const result = {};
  for (const [name, nested] of fields) {
    if (value?.[name] !== undefined) result[name] = nested && value[name] && typeof value[name] === 'object'
      ? inlineFields(value[name], nested) : value[name];
  }
  return result;
}
const fieldMap = names => new Map(names.map(name => Array.isArray(name) ? [name[0], fieldMap(name[1])] : [name, null]));

async function projectRecordFields(reader, value, wanted) {
  const result = {};
  async function visit(ref, fields, target, parents = new Set()) {
    if(parents.has(ref))throw new Error('Cyclic analysis storage chunk.');
    const next=new Set(parents);next.add(ref);
    const [type,data]=await reader.part(ref);
    if(type==='pages'){for(const page of data)await visit(page,fields,target,next);}
    else if(type==='value')Object.assign(target,inlineFields(data,fields));
    else if(type==='object'){
      for(const [name,entry] of data){
        if(!fields.has(name))continue;
        const nested=fields.get(name);
        if(Object.prototype.hasOwnProperty.call(entry,'ref')){
          if(nested){target[name]={};await visit(entry.ref,nested,target[name],next);}
          else target[name]=await reader.decode(entry.ref,undefined,undefined,[name]);
        }else target[name]=nested && entry.value && typeof entry.value==='object' ? inlineFields(entry.value,nested) : entry.value;
      }
    }
    else throw new Error('Saved relationship is not an object.');
  }
  if(!isChunkedRecord(value))return inlineFields(value,wanted);
  await visit(value.root,wanted,result);
  return result;
}

export function readRecordFields(db, store, value, names, options = {}) {
  return projectRecordFields(recordReader(db,store,options),value,fieldMap(names));
}

// Bounded root prefetch amortizes IndexedDB transaction overhead. Only row
// descriptors are fetched; nested evidence is still excluded by field projection.
async function prefetchRowParts(db, store, values, options, prefetchedParts, reuse=false) {
  if(values.length>128)throw new Error('Metadata read batch exceeds 128 rows.');
  aborted(options.signal);
  if(!reuse)prefetchedParts.clear();
  const refs=[...new Set(values.filter(isChunkedRecord).map(value=>value.root))].filter(ref=>!prefetchedParts.has(ref));
  if(refs.length){
    const tx=db.transaction(store,'readonly'),done=transactionDone(tx);
    done.catch(()=>{});
    const stop=()=>{try{tx.abort();}catch{}};
    options.signal?.addEventListener('abort',stop,{once:true});
    try{
      const requests=refs.map(ref=>requestValue(tx.objectStore(store).get(ref)));
      const records=await Promise.all(requests);await done;
      records.forEach((record,index)=>prefetchedParts.set(refs[index],record?.value));
    }catch(error){stop();await done.catch(()=>{});throw error;}
    finally{options.signal?.removeEventListener('abort',stop);}
  }
  aborted(options.signal);
}

export async function readRecordFieldsBatch(db, store, values, names, options = {}) {
  // A caller projecting multiple sets of fields from one descriptor batch
  // can share its root records. Never carry the map across batches.
  const prefetchedParts=options.batchRoots || new Map();
  await prefetchRowParts(db,store,values,options,prefetchedParts,!!options.batchRoots);
  const wanted=fieldMap(names),reader=recordReader(db,store,{...options,prefetchedParts});
  return Promise.all(values.map(value=>projectRecordFields(reader,value,wanted)));
}

// Whole-source reads share immutable evidence across batches. Prefetch only
// the next row roots, then decode their child chunks with the bounded reader.
export async function hydrateRecordRows(db,store,record,options={}) {
  const prefetchedParts=new Map(),reader=recordReader(db,store,{...options,prefetchedParts});
  const rows=[],batch=[];
  const consume=async()=>{
    await prefetchRowParts(db,store,batch,options,prefetchedParts);
    for(const descriptor of batch){
      aborted(options.signal);
      rows.push(isChunkedRecord(descriptor)?await reader.decode(descriptor.root):descriptor);
    }
    options.onRows?.(rows.length);
    batch.length=0;
  };
  for await(const descriptor of iterateRecordArrayDescriptors(db,store,record,options)){
    batch.push(descriptor);
    if(batch.length===128)await consume();
  }
  if(batch.length)await consume();
  return rows;
}

// One reader per selection preserves shared immutable evidence across rows,
// without caching unrelated rows or mutable relationship objects.
export async function hydrateRecordSelection(db, store, values, options = {}) {
  if (options.parallelRows) {
    const result = [];
    for await (const batch of hydrateRecordBatches(db, store, values, options)) {
      result.push(...batch);
      options.onRows?.(result.length, values.length);
    }
    return result;
  }
  const reader=recordReader(db,store,options),result=[];
  for(const value of values){
    aborted(options.signal);
    result.push(isChunkedRecord(value)?await reader.decode(value.root):value);
    if(result.length%128===0 || result.length===values.length)options.onRows?.(result.length,values.length);
    await reader.tick();
  }
  return result;
}

// Estimate retained JSON memory without materializing a serialized row.
function estimateRecordBytes(value, limit) {
  let bytes = 0;
  function visit(item) {
    bytes += 64;
    if (typeof item === 'string') bytes += item.length * 2;
    else if (item && typeof item === 'object') {
      for (const [key, child] of Object.entries(item)) {
        bytes += key.length * 2;
        if (bytes > limit || !visit(child)) return false;
      }
    }
    return bytes <= limit;
  }
  return visit(value) ? bytes : Infinity;
}

// Row sizes are unknown until they are decoded. Process one row at a time,
// keeping only a bounded shared-evidence cache and prefetched row headers.
export function createRecordRowVisitor(db, store, options = {}) {
  const prefetchedParts = new Map();
  const reader = recordReader(db, store, { ...options, prefetchedParts });
  return async (descriptors, visit, onLargeRow) => {
    const maxRowBytes = options.maxRowBytes;
    await prefetchRowParts(db, store, descriptors, options, prefetchedParts);
    for (const descriptor of descriptors) {
      aborted(options.signal);
      if (maxRowBytes) {
        let remaining = maxRowBytes;
        const charge = value => {
          remaining -= estimateRecordBytes(value, remaining);
          if (remaining < 0) throw Object.assign(new Error('Saved row exceeds the concurrent hydration budget.'), { code: 'ROW_HYDRATION_BUDGET' });
        };
        try {
          if (isChunkedRecord(descriptor)) await visit(await reader.decodeBounded(descriptor.root, charge));
          else { charge(descriptor); await visit(descriptor); }
        } catch (error) {
          if (error.code !== 'ROW_HYDRATION_BUDGET') throw error;
          onLargeRow();
        }
      } else await visit(isChunkedRecord(descriptor) ? await reader.decode(descriptor.root) : descriptor);
      await reader.tick();
    }
  };
}

// Keep one reader across batches so repeated immutable evidence stays shared.
// Validation can release row bodies after each batch without retaining a
// complete hydrated repository.
export async function* hydrateRecordBatches(db, store, descriptors, options = {}) {
  const prefetchedParts = new Map(), reader = recordReader(db, store, { ...options, prefetchedParts });
  const width = options.batchSize || 32;
  for (let start = 0; start < descriptors.length; start += width) {
    const batch = descriptors.slice(start, start + width);
    await prefetchRowParts(db, store, batch, options, prefetchedParts);
    const results = await Promise.allSettled(batch.map(value => isChunkedRecord(value) ? reader.decode(value.root) : value));
    yield results.map(result => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
  }
}

// Scan metadata in bounded batches without decoding unrelated source evidence.
export async function* iterateRecordFields(db, store, value, names, options = {}) {
  let batch=[];
  for await(const descriptor of iterateRecordArrayDescriptors(db,store,value,options)) {
    batch.push(descriptor);
    if(batch.length===128){yield await readRecordFieldsBatch(db,store,batch,names,options);batch=[];}
  }
  if(batch.length)yield await readRecordFieldsBatch(db,store,batch,names,options);
}


export async function* iterateRecordDescriptorBatches(db, store, value, options = {}) {
  let batch=[];
  for await(const descriptor of iterateRecordArrayDescriptors(db,store,value,options)) {
    batch.push(descriptor);
    if(batch.length===128){yield batch;batch=[];}
  }
  if(batch.length)yield batch;
}
