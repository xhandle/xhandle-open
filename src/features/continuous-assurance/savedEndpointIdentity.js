import {architectureNodeIdentity} from '../code-architecture-context/architectureNodeIdentity';

export const endpointKey = (row, side) => JSON.stringify([row[side+'File'], row[side]]);

// A legacy allocator could give the two sides of one self-reference different
// IDs. Resolve only equivalences witnessed by those rows. Never rewrite saved
// IDs: hazard records, historical versions and exported traces still use them.
export async function indexSavedEndpoints(batches, needed) {
  const endpoints = new Map();
  for await (const batch of batches()) for (const row of batch) {
    for (const side of ['from', 'to']) {
      const key = endpointKey(row, side), id = row[side+'NodeId'];
      if (!needed.has(key) || !id) continue;
      if (!endpoints.has(key)) endpoints.set(key, {ids:new Set(), proofs:[], identities:new Set()});
      const entry = endpoints.get(key);
      if (row.lineage?.status !== 'historical') {
        entry.ids.add(id);
        entry.identities.add(architectureNodeIdentity(row, side));
      }
    }
    const key = endpointKey(row, 'from');
    if (needed.has(key) && row.traceId && row.fromFile && row.from &&
        key === endpointKey(row, 'to') && row.fromNodeId && row.toNodeId && row.fromNodeId !== row.toNodeId &&
        architectureNodeIdentity(row, 'from') === architectureNodeIdentity(row, 'to')) {
      endpoints.get(key).proofs.push({traceId:row.traceId, fromNodeId:row.fromNodeId, toNodeId:row.toNodeId,
        identity:architectureNodeIdentity(row, 'from')});
    }
  }
  const nodes = new Map(), candidates = new Map(), aliases = [];
  for (const [key, entry] of endpoints) {
    if (!entry.ids.size) continue;
    if (entry.ids.size === 1) { nodes.set(key, [...entry.ids][0]); continue; }
    nodes.set(key, null);
    if (entry.identities.size !== 1 || !entry.proofs.length) continue;
    const identity = [...entry.identities][0];
    const proofs = entry.proofs.filter(proof => proof.identity === identity);
    const linked = new Set([[...entry.ids][0]]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const {fromNodeId:from, toNodeId:to} of proofs) {
        if (linked.has(from) || linked.has(to)) for (const id of [from, to]) {
          if (!linked.has(id)) { linked.add(id); changed = true; }
        }
      }
    }
    if (![...entry.ids].every(id => linked.has(id))) continue;
    const candidate = {key, identity, ids:linked, proofs:proofs.filter(proof => linked.has(proof.fromNodeId)), valid:true};
    candidates.set(key, candidate);
  }
  // Validate ownership even outside the endpoints requested by this update.
  // A reused ID or conflicting semantic symbol invalidates the equivalence.
  const owners = new Map();
  for (const candidate of candidates.values()) for (const id of candidate.ids) {
    if (!owners.has(id)) owners.set(id, []);
    owners.get(id).push(candidate);
  }
  if (owners.size) for await (const batch of batches()) for (const row of batch) {
    for (const side of ['from', 'to']) for (const candidate of owners.get(row[side+'NodeId']) || []) {
      if (endpointKey(row, side) !== candidate.key || architectureNodeIdentity(row, side) !== candidate.identity) candidate.valid = false;
    }
  }
  for (const candidate of candidates.values()) if (candidate.valid) {
    const ids = [...candidate.ids].sort();
    // Stable representative of a proven equivalence class, not an arbitrary
    // resolution of competing identities. Original IDs are retained everywhere.
    nodes.set(candidate.key, ids[0]);
    aliases.push({version:1, endpoint:JSON.parse(candidate.key), canonicalNodeId:ids[0], nodeIds:ids,
      reason:'saved-self-reference', witnesses:candidate.proofs});
  }
  return {nodes, aliases};
}
