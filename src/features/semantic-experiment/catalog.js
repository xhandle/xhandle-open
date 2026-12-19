import hashLibrary from 'hash.js';
import Papa from 'papaparse';
const { sha256 } = hashLibrary;

const headers = [
  'Interaction ID', 'Function (From) ID', 'Function (To) ID', 'Hazard Analysis Eligibility',
  'Eligibility Source', 'Eligibility Rationale', 'Interaction Type', 'Function (From)',
  'Function (From) Details', 'Control Action', 'Control Action Details', 'Function (To)',
  'Function (To) Details', 'Subsystem (From)', 'CSCI (From)', 'CSC (From)',
  'Subsystem (To)', 'CSCI (To)', 'CSC (To)', 'Supporting Source Rows', 'Supporting Source Trace IDs'
];
const kinds = ['Internal operations', 'unknown', 'service', 'feedback', 'control', 'data'];
const key = JSON.stringify;
const hash = value => sha256().update(key(value)).digest('hex');
const check = (condition, message) => { if (!condition) throw Error(message); };
const filled = value => typeof value === 'string' && value.trim().length > 0;
const list = value => value.split(',').map(s => s.trim());
const columns = [
  { id: 1, name: 7, path: 13 },
  { id: 2, name: 11, path: 16 }
];

function parse(text) {
  const { data, errors } = Papa.parse(text, { delimiter: ',', skipEmptyLines: true });
  check(!errors.length && key(data.shift()) === key(headers) && data.length, 'Invalid functional view');
  return data;
}
function serialize(rows) {
  return '\uFEFF' + Papa.unparse([headers, ...rows], { quotes: true, newline: '\r\n' });
}

function index(rows) {
  const units = new Map(), links = new Map(), evidence = new Map(), traces = new Map();
  const components = new Map();
  for (const row of rows) {
    check(row.length === headers.length && row.every(filled), 'Incomplete row');
    check(!links.has(row[0]) && kinds.includes(row[6]) &&
      ['Include', 'Exclude', 'Needs Review'].includes(row[3]), 'Invalid or duplicate interaction');
    links.set(row[0], { id: row[0], from: row[1], to: row[2], action: row[9], kind: row[6] });
    for (const { id, name, path } of columns) {
      const hierarchy = row.slice(path, path + 3);
      const component = hash(hierarchy).slice(0, 16);
      const unit = { id: row[id], name: row[name], description: row[name + 1], component };
      check(!units.has(unit.id) || key(units.get(unit.id)) === key(unit), 'Inconsistent endpoint');
      units.set(unit.id, unit);
      components.set(component, hierarchy);
    }
    const refs = list(row[19]), ids = list(row[20]);
    check(refs.length === ids.length, 'Unpaired references');
    refs.forEach((ref, i) => {
      const trace = ids[i];
      check(/^[1-9]\d*$/.test(ref) && trace && (!traces.has(trace) || traces.get(trace) === ref) &&
        (!evidence.has(ref) || evidence.get(ref).trace === trace), 'Conflicting trace');
      traces.set(trace, ref);
      if (!evidence.has(ref)) evidence.set(ref, { ref, trace, interactions: [] });
      evidence.get(ref).interactions.push(row[0]);
    });
  }
  const paths = [...components.values()];
  return {
    revision: hash(rows), units, components, links, evidence,
    counts: { interactions: links.size, endpoints: units.size, traces: traces.size,
      subsystems: new Set(paths.map(p => p[0])).size,
      cscis: new Set(paths.map(p => key(p.slice(0, 2)))).size, components: paths.length }
  };
}

function validateAllocations(components, proposals) {
  const allocations = new Map();
  for (const { component, path, rationale } of proposals) {
    check(components.has(component) && !allocations.has(component) && Array.isArray(path) &&
      path.length === 3 && path.every(filled) && filled(rationale), 'Invalid allocation');
    allocations.set(component, path);
  }
  check(allocations.size === components.size, 'Missing component');
  return allocations;
}

function project(rows, base, plan) {
  check(plan.revision === base.revision && hash(rows) === base.revision, 'Stale proposal');
  const allocations = validateAllocations(base.components, plan.allocations);
  const replacements = new Map(), review = [];
  for (const group of plan.groups) {
    const { members, name, description, rationale } = group;
    check(Array.isArray(members) && members.length >= 2 && [name, description, rationale].every(filled),
      'Incomplete responsibility');
    const digest = hash([...members].sort());
    const id = 'functional-function:' + [0, 8, 16].map(i => parseInt(digest.slice(i, i + 8), 16)).join('-');
    check(!base.units.has(id), 'Identity collision');
    let path;
    for (const member of members) {
      const unit = base.units.get(member);
      check(unit && !replacements.has(member), 'Unknown or repeated member');
      const allocation = allocations.get(unit.component);
      check(!path || key(path) === key(allocation), 'Conflicting ownership');
      path = allocation;
      replacements.set(member, { id, name, description });
    }
  }
  const membership = [...base.units.values()].map(unit => ({
    original: unit.id, candidate: replacements.get(unit.id)?.id || unit.id,
    path: allocations.get(unit.component)
  }));
  const projected = rows.map(original => {
    const row = [...original];
    for (const { id, name, path } of columns) {
      const unit = base.units.get(row[id]);
      row.splice(path, 3, ...allocations.get(unit.component));
      const replacement = replacements.get(unit.id);
      if (replacement) {
        row[id] = replacement.id;
        row[name] = replacement.name;
        row[name + 1] = replacement.description;
      }
    }
    check(original[1] === original[2] || row[1] !== row[2], 'Merge hides interaction ' + row[0]);
    // xHandle projects internal operations as excluded self-references.
    if (row[6] === 'Internal operations' && (row[1] !== row[2] || row[3] !== 'Exclude')) {
      review.push({ interaction: row[0], original: row[6], proposed: 'unknown', eligibility: row[3] });
      row[6] = 'unknown';
    }
    return row;
  });
  const candidate = index(projected);
  check(key([...candidate.evidence]) === key([...base.evidence]), 'Evidence changed');
  return { projected, membership, review, counts: candidate.counts };
}

export { headers, parse, serialize, index, project, validateAllocations };
