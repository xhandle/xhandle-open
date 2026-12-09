const normalize = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export function architectureNodeIdentity(row = {}, side = 'from') {
  if ([1, 2, 3].includes(row.classificationPolicyVersion)) {
    return JSON.stringify([row.relationshipEvidence?.[side+'File'] || row[side+'File'], row.relationshipEvidence?.[side] || row[side]]);
  }
  return [normalize(row[side] ?? row[side+'Function']), normalize(row[side+'File'])].filter(Boolean).join('|');
}

// Both full-analysis paths use this allocator. Explicit saved IDs remain intact.
export function createArchitectureNodeAllocator(makeId) {
  const nodes = new Map();
  const keyFor = (row, side) => architectureNodeIdentity(row, side) || makeId('cba-node-key');
  return {
    register(row) {
      for (const side of ['from', 'to']) if (row[side+'NodeId']) nodes.set(keyFor(row, side), row[side+'NodeId']);
    },
    allocate(row) {
      const result = {};
      for (const side of ['from', 'to']) {
        const key = keyFor(row, side);
        const id = row[side+'NodeId'] || nodes.get(key) || makeId('cba-node');
        nodes.set(key, id);
        result[side+'NodeId'] = id;
      }
      return result;
    },
  };
}
