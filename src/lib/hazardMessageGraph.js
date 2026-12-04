import {beginDiagnosticOperation} from './diagnosticOperations';
import {diagnosticResource,registerDiagnosticGuard} from './diagnosticResources';
const plain = value => Array.isArray(value) || (value && Object.getPrototypeOf(value) === Object.prototype) || (value && Object.getPrototypeOf(value) === null);
const pause = () => new Promise(resolve => setTimeout(resolve, 0));

// Small direct messages leave room for escaping and structured-clone metadata.
export function largeHazardMessage(value, budget = 16 * 1024) {
  return estimateHazardSnapshotBytes(value, budget) > budget;
}

// Snapshot strings by reference (they are immutable), instead of allocating a
// second copy of every workbook cell. Preserve aliases and synchronous isolation.
export function captureHazardSnapshot(value, seen = new WeakMap()) {
  if (typeof value === 'function' || typeof value === 'symbol') throw new DOMException('Unsupported checkpoint value.', 'DataCloneError');
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  if (!plain(value)) {
    const copy = structuredClone(value); seen.set(value, copy); return copy;
  }
  const copy = Array.isArray(value) ? new Array(value.length) : {};
  seen.set(value, copy);
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value,key)) continue;
    const entry = captureHazardSnapshot(value[key], seen);
    if (key === '__proto__') Object.defineProperty(copy, key, { value: entry, enumerable: true, configurable: true, writable: true });
    else copy[key] = entry;
  }
  return copy;
}

// Each part has a hard UTF-16 wire budget, including wide containers and cells.
export const HAZARD_GRAPH_PART_BYTES = 128 * 1024;
export const HAZARD_GRAPH_VALUE_BYTES = 128 * 1024 * 1024;
registerDiagnosticGuard('graphPartLimitBytes',HAZARD_GRAPH_PART_BYTES);
registerDiagnosticGuard('graphValueLimitBytes',HAZARD_GRAPH_VALUE_BYTES);
const STRING_SLICE = 4096;
const atomBytes = value => {
  if (value instanceof Date) return 32;
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return value.byteLength + 64;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return value.size + 64;
  // Non-plain values are rare in hazard workbooks. Bound their complete clone
  // rather than allowing a Map/Set to hide an unbounded atomic payload.
  return estimateHazardSnapshotBytes(value, HAZARD_GRAPH_PART_BYTES / 4);
};

export function createHazardGraphTransport(post, completed, started = () => {}, cancelled = () => {}) {
  const incoming = new Map(), acknowledgements = new Map();
  let closed;
  const decode = (state, value, assign) => {
    if (!value || typeof value !== 'object') { assign(value); return; }
    if ('atom' in value) { assign(value.atom); return; }
    if (value.kind === 'string') {
      if (state.strings.has(value.ref)) assign(state.strings.get(value.ref));
      else {
        if (!state.waiting.has(value.ref)) state.waiting.set(value.ref, []);
        state.waiting.get(value.ref).push(assign);
      }
      return;
    }
    if (!state.nodes.has(value.ref)) state.nodes.set(value.ref, value.kind === 'array' ? new Array(value.length) : {});
    assign(state.nodes.get(value.ref));
  };
  return {
    async send(id, value, meta) {
      if (closed) throw closed;
      // Bound whole responses too: paging the wire does not make an arbitrary
      // saved workbook safe to reconstruct in the receiving renderer.
      if (estimateHazardSnapshotBytes(value,HAZARD_GRAPH_VALUE_BYTES)>HAZARD_GRAPH_VALUE_BYTES) throw new Error('Hazard results exceed the interactive memory budget. Existing saved results are retained.');
      const seen = new WeakMap(), queue = [];
      const encode = value => {
        if (typeof value === 'string' && value.length > STRING_SLICE) {
          const ref = queue.length; queue.push(value); return {ref, kind:'string'};
        }
        if (!value || typeof value !== 'object') return value;
        if (!plain(value)) {
          if (atomBytes(value) > HAZARD_GRAPH_PART_BYTES / 4) throw new Error('Hazard checkpoint contains an oversized non-table value. Saved results were not changed.');
          return {atom:value};
        }
        if (!seen.has(value)) { seen.set(value, queue.length); queue.push(value); }
        return {ref:seen.get(value), kind:Array.isArray(value)?'array':'object', ...(Array.isArray(value)?{length:value.length}:{})};
      };
      const diagnostic=beginDiagnosticOperation('hazard.transfer');
      let transferBytes=0,transferFrames=0,maxTransferFrameBytes=0;
      const lease=diagnosticResource('hazard.transfer',{activeTransfers:1});
      let frames = [], bytes = 128, since = performance.now(), began = false;
      const flush = async () => {
        if (closed) throw closed;
        if (!frames.length) return;
        const acknowledged = new Promise((resolve, reject) => acknowledgements.set(id, {resolve,reject}));
        maxTransferFrameBytes=Math.max(maxTransferFrameBytes,bytes);
        transferBytes+=bytes;transferFrames++;
        lease.update({activeTransfers:1,maxTransferFrameBytes});
        diagnostic.progress({transferBytes,transferFrames,maxTransferFrameBytes});
        try { post({id,graph:'part',frames}); }
        catch (error) { acknowledgements.delete(id); throw error; }
        frames = []; bytes = 128;
        await acknowledged; await pause(); since = performance.now();
      };
      const append = async frame => {
        const size = JSON.stringify(frame, (_,entry)=>typeof entry==='bigint'?String(entry):entry).length * 2 + 64;
        if (size + 128 > HAZARD_GRAPH_PART_BYTES) throw new Error('Hazard checkpoint frame exceeds the transfer budget.');
        if (bytes + size > HAZARD_GRAPH_PART_BYTES) await flush();
        frames.push(frame); bytes += size;
        if (frames.length >= 128 || performance.now()-since >= 8) await flush();
      };
      try {
        // The root can itself be a large string; transfer its descriptor only.
        const root = encode(value);
        post({id,graph:'begin',root,meta}); began = true;
        for (let index=0; index<queue.length; index++) {
          const node=queue[index];
          if (typeof node === 'string') {
            for (let offset=0; offset<node.length; offset+=STRING_SLICE)
              await append(['text',index,node.slice(offset,offset+STRING_SLICE)]);
            await append(['text-end',index]);
          } else if (Array.isArray(node)) {
            for (let offset=0; offset<node.length; offset++) {
              if (Object.prototype.hasOwnProperty.call(node,offset)) await append(['entry',index,offset,encode(node[offset])]);
            }
          } else {
            // Enumerate one key at a time: Object.keys would allocate a second
            // large index before yielding on very wide objects.
            for (const key in node) if (Object.prototype.hasOwnProperty.call(node,key))
              await append(['entry',index,encode(key),encode(node[key])]);
          }
          queue[index] = null;
        }
        await flush();
        if (closed) throw closed;
        post({id,graph:'end'});
        diagnostic.finish('complete',{transferBytes,transferFrames,maxTransferFrameBytes});
      } catch (error) {
        diagnostic.finish(error?.name==='AbortError'?'canceled':'error',{transferBytes,transferFrames,maxTransferFrameBytes},error);
        acknowledgements.delete(id);
        if (began && !closed) { try { post({id,graph:'cancel'}); } catch {} }
        throw error;
      } finally {lease.release();}
    },
    receive(data) {
      if (!data.graph) return false;
      if (data.graph === 'ack') { acknowledgements.get(data.id)?.resolve(); acknowledgements.delete(data.id); return true; }
      if (data.graph === 'cancel') { incoming.delete(data.id); cancelled(data.id); return true; }
      if (data.graph === 'begin') {
        const state = {nodes:new Map(),strings:new Map(),parts:new Map(),waiting:new Map(),meta:data.meta};
        decode(state,data.root,value=>{state.root=value;});
        incoming.set(data.id,state); started(data.id); return true;
      }
      const state = incoming.get(data.id);
      if (!state) throw new Error('Hazard message graph is incomplete.');
      if (data.graph === 'part') {
        for (const [kind,ref,key,value] of data.frames) {
          if (kind === 'text') {
            if (!state.parts.has(ref)) state.parts.set(ref,[]);
            state.parts.get(ref).push(key);
          } else if (kind === 'text-end') {
            const text = (state.parts.get(ref)||[]).join('');
            state.parts.delete(ref); state.strings.set(ref,text);
            for (const assign of state.waiting.get(ref)||[]) assign(text);
            state.waiting.delete(ref);
          } else if (kind === 'entry') {
            const node=state.nodes.get(ref);
            if (!node) throw new Error('Hazard message node is missing.');
            decode(state,key,property=>decode(state,value,entry=>Object.defineProperty(node,property,{value:entry,enumerable:true,configurable:true,writable:true})));
          } else throw new Error('Unknown hazard message entry.');
        }
        post({id:data.id,graph:'ack'}); return true;
      }
      if (data.graph !== 'end') throw new Error('Unknown hazard message frame.');
      if (state.parts.size || state.waiting.size) throw new Error('Hazard message string is incomplete.');
      incoming.delete(data.id); completed(data.id,state.root,state.meta); return true;
    },
    close(error) {
      closed = error; incoming.clear();
      for (const request of acknowledgements.values()) request.reject(error);
      acknowledgements.clear();
    },
  };
}

// Conservative admission accounting before cloning. Aliases are counted once;
// traversal stops immediately at the limit and does not allocate a wide queue.
export function estimateHazardSnapshotBytes(value, limit = Infinity) {
  const seen=new WeakSet(); let bytes=0;
  const walk=value=>{
    if (typeof value==='string') bytes+=value.length*2+32;
    else if (!value || typeof value!=='object') bytes+=16;
    else {
      if (seen.has(value)) return;
      seen.add(value); bytes+=64;
      if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) bytes+=value.byteLength;
      else if (typeof Blob!=='undefined' && value instanceof Blob) bytes+=value.size;
      else if (value instanceof Map) { for (const [key,item] of value) { walk(key);walk(item);if(bytes>limit)break; } }
      else if (value instanceof Set) { for (const item of value) { walk(item);if(bytes>limit)break; } }
      else if (Array.isArray(value)) { bytes+=value.length*16;for(let i=0;i<value.length && bytes<=limit;i++)walk(value[i]); }
      else for (const key in value) if(Object.prototype.hasOwnProperty.call(value,key)) {bytes+=key.length*2+16;walk(value[key]);if(bytes>limit)break;}
    }
  };
  walk(value);return bytes;
}
