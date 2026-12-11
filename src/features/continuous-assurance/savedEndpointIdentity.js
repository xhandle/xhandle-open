import {architectureNodeIdentity} from '../code-architecture-context/architectureNodeIdentity';

export const endpointKey = (row, side) => JSON.stringify([row[side+'File'], row[side]]);

// A legacy allocator could give the two sides of one self-reference different
// IDs. Resolve only equivalences witnessed by those rows. Never rewrite saved
// IDs: hazard records, historical versions and exported traces still use them.
export async function indexSavedEndpoints(batches, needed) {
  if(!needed.size)return {nodes:new Map(),aliases:[]};
  const endpoints = new Map();
  for await (const batch of batches()) for (const row of batch) {
    for (const side of ['from', 'to']) {
      const key = endpointKey(row, side), id = row[side+'NodeId'];
      if (!needed.has(key) || !id) continue;
      if (!endpoints.has(key)) endpoints.set(key, {ids:new Set(), proofs:[], incremental:[], identities:new Set()});
      const entry = endpoints.get(key);
      if (row.lineage?.status !== 'historical') {
        entry.ids.add(id);
        entry.identities.add(architectureNodeIdentity(row, side));
        // Older per-file updates allocated fresh target IDs for calls into
        // other files. Exact semantic identity plus recorded update provenance
        // can establish those aliases without changing any saved identifiers.
        if (side === 'to' && row.classificationPolicyVersion === 3 && row.traceId &&
            row.fromFile && row.toFile && row.fromFile !== row.toFile && row.to &&
            /^[a-f0-9]{40}$/i.test(row.lineage?.observedAtCommit || '')) {
          entry.incremental.push({traceId:row.traceId, nodeId:id,
            observedAtCommit:row.lineage.observedAtCommit});
        }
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
    if (entry.identities.size !== 1 || (!entry.proofs.length && !entry.incremental.length)) continue;
    const identity = [...entry.identities][0];
    const proofs = entry.proofs.filter(proof => proof.identity === identity);
    const incrementalIds = new Set(entry.incremental.map(proof => proof.nodeId));
    const anchors = [...entry.ids].filter(id => !incrementalIds.has(id));
    const linked = new Set([anchors[0] || [...entry.ids].sort()[0]]);
    function expandSelfReferences() {
      let changed = true;
      while (changed) {
        changed = false;
        for (const {fromNodeId:from, toNodeId:to} of proofs) {
          if (linked.has(from) || linked.has(to)) for (const id of [from, to]) {
            if (!linked.has(id)) { linked.add(id); changed = true; }
          }
        }
      }
    }
    expandSelfReferences();
    // Unexplained competing anchors remain a conflict. Incremental witnesses
    // may join only one established identity class, never bridge two of them.
    const needsIncremental = ![...entry.ids].every(id => linked.has(id));
    if (needsIncremental) {
      if (!anchors.every(id => linked.has(id))) continue;
      for (const id of incrementalIds) linked.add(id);
      expandSelfReferences();
    }
    if (![...entry.ids].every(id => linked.has(id))) continue;
    const candidate = {key, identity, ids:linked,
      reason:needsIncremental ? 'saved-cross-file-update' : 'saved-self-reference',
      proofs:[...proofs.filter(proof => linked.has(proof.fromNodeId)),
        ...(needsIncremental ? entry.incremental : [])], valid:true};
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
      reason:candidate.reason, witnesses:candidate.proofs});
  }
  return {nodes, aliases};
}
