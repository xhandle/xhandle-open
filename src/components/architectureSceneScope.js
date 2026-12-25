// Limit graph construction, not just the nodes passed to React Flow afterward.
export const ARCHITECTURE_PAGE_ROWS = 200;
const text = value => String(value || '').trim();

// Legacy rows allocate the caller only. Resolve a callee from its own saved
// identity instead of silently assigning it to the caller's CSCI.
export function architectureEndpointResolver(rows) {
  const fallback = (row, side) => side === 'from' ? row.architecture || {} : row.fromArchitecture || row.architecture || {};
  const saved = (row, side) => row[`${side}Architecture`] || fallback(row, side);
  // Explicit endpoint allocations are already authoritative. Legacy endpoints
  // without a file cannot look up an owner by identity.
  if (!rows.some(row => (!row.fromArchitecture && text(row.fromFile)) || (!row.toArchitecture && text(row.toFile)))) return saved;
  const owners = new Map();
  const identity = (row, side) => JSON.stringify([text(row[`${side}File`]).replace(/\\/g, '/'), text(row[side] || row[`${side}Function`])]);
  const add = (row, side, allocation, priority) => {
    if (!allocation || (!text(allocation.csci) && !text(allocation.subsystem))) return;
    const key = identity(row, side), prior = owners.get(key);
    if (prior && prior.priority > priority) return;
    const entry = prior?.priority === priority ? prior : {priority, values: new Map()};
    entry.values.set(JSON.stringify([text(allocation.subsystem), text(allocation.csci)]), allocation);
    owners.set(key, entry);
  };
  for (const row of rows) {
    if (row.lineage?.status === 'historical') continue;
    add(row, 'from', row.architecture, 1);
    add(row, 'from', row.fromArchitecture, 2);
    add(row, 'to', row.toArchitecture, 2);
  }
  return (row, side) => {
    if (row[`${side}Architecture`]) return row[`${side}Architecture`];
    const entry = text(row[`${side}File`]) ? owners.get(identity(row, side)) : null;
    if (entry?.values.size === 1) return entry.values.values().next().value;
    if (side === 'from') return fallback(row, side);
    // Retain legacy scope membership when ownership is unavailable; this
    // does not establish a cross-CSCI interface.
    return fallback(row, side);
  };
}

export function architectureScopeKey(allocation) {
  return JSON.stringify([text(allocation.subsystem) || 'Unassigned subsystem', text(allocation.csci) || 'Unassigned CSCI']);
}

export function architectureRowScopes(row, resolve) {
  const scopes = new Map();
  for (const side of ['from', 'to']) {
    if (!row[`${side}Function`] && !row[side]) continue;
    const allocation = resolve ? resolve(row, side) : row[`${side}Architecture`] || row.architecture || {};
    const subsystem = text(allocation.subsystem) || 'Unassigned subsystem';
    const csci = text(allocation.csci) || 'Unassigned CSCI';
    const key = JSON.stringify([subsystem, csci]);
    scopes.set(key, {key, label: `${subsystem} / ${csci}`});
  }
  if (!scopes.size) {
    const key = JSON.stringify(['Unassigned subsystem', 'Unassigned CSCI']);
    scopes.set(key, {key, label: 'Unassigned subsystem / Unassigned CSCI'});
  }
  return [...scopes.values()];
}

// Yield during source scans. No graph objects, evidence copies or descendant
// layouts are created here. Cross-CSCI relationships appear in both scopes.
export async function scanArchitectureScopes(rows, {signal, scope = null} = {}) {
  const groups = new Map(), indices = [];
  const resolve = architectureEndpointResolver(rows);
  for (let index = 0; index < rows.length; index++) {
    if (signal?.aborted) return null;
    const scopes = architectureRowScopes(rows[index], resolve);
    if (scope !== null) {
      if (scope === '' || scopes.some(item => item.key === scope)) indices.push(index);
    } else for (const item of scopes) {
      const group = groups.get(item.key);
      if (group) group.count++;
      else groups.set(item.key, {...item, count: 1});
    }
    if ((index + 1) % 2048 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (signal?.aborted) return null;
  return scope === null ? [...groups.values()] : indices;
}

export function architectureScenePage(rows, indices, requestedPage) {
  const pages = Math.max(1, Math.ceil(indices.length / ARCHITECTURE_PAGE_ROWS));
  const page = Math.min(Math.max(0, requestedPage), pages - 1);
  const selected = indices.slice(page * ARCHITECTURE_PAGE_ROWS, (page + 1) * ARCHITECTURE_PAGE_ROWS);
  return {page, pages, indices: selected, rows: selected.map(index => {
    const row = rows[index];
    const fromId = row.fromNodeId || `n:${row.fromFunction}`;
    const toId = row.toNodeId || `n:${row.toFunction}`;
    // Fallback identities must use source indices, never page-relative indices.
    return {...row, rowRef: row.rowRef ?? index + 1, edgeId: row.edgeId || `e:${fromId}->${toId}-${index}`};
  })};
}

export function architectureTargetIndex(rows, target = {}) {
  const matches = row => target.traceId ? row.traceId === target.traceId
    : target.type === 'edge' ? row.edgeId === target.edgeId
    : target.nodeId && [row.fromNodeId || `n:${row.fromFunction}`, row.toNodeId || `n:${row.toFunction}`].includes(target.nodeId);
  if (Number.isInteger(target.rowIndex) && rows[target.rowIndex] && matches(rows[target.rowIndex])) return target.rowIndex;
  return rows.findIndex(matches);
}
