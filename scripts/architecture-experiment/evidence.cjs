// Inventory and responsibility records are independent of the functional projection.
// Never join different export families by row number alone.
function account(base, inventory, responsibilities = []) {
  const records = new Map(), traces = new Set(), files = new Map();
  for (const { row, trace, path } of inventory) {
    const ref = String(row);
    if (!/^[1-9]\d*$/.test(ref) || !trace?.trim() || !path?.trim() || records.has(ref) || traces.has(trace)) {
      throw Error('Invalid inventory identity');
    }
    traces.add(trace);
    records.set(ref, { ref, trace, path, interactions: [], responsibilities: [] });
  }
  function resolve(ref, trace) {
    const entry = records.get(String(ref));
    if (!entry || entry.trace !== trace) throw Error('Unresolved evidence ' + ref);
    return entry;
  }
  for (const { ref, trace, interactions } of base.evidence.values()) {
    resolve(ref, trace).interactions = interactions;
  }
  for (const row of responsibilities) {
    const id = row.function_id;
    const refs = JSON.parse(row.source_rows), ids = JSON.parse(row.traces);
    if (!base.units.has(id) || files.has(id) || !Array.isArray(refs) || !Array.isArray(ids) ||
        !refs.length || refs.length !== ids.length) throw Error('Invalid responsibility evidence');
    const paths = new Set();
    refs.forEach((ref, i) => {
      const item = resolve(ref, ids[i]);
      item.responsibilities.push(id);
      paths.add(item.path);
    });
    files.set(id, paths);
  }
  const counts = { interaction: 0, responsibilityOnly: 0, unresolved: 0 };
  for (const item of records.values()) {
    item.disposition = item.interactions.length ? 'interaction' :
      item.responsibilities.length ? 'responsibilityOnly' : 'unresolved';
    counts[item.disposition]++;
  }
  return { ledger: [...records.values()], counts, files,
    crossFile: [...files.values()].filter(paths => paths.size > 1).length };
}

module.exports = { account };
