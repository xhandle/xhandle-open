const normalizeAssociationText=value=>String(value || '').trim().toLowerCase().replace(/\s+/g,' ');
const splitTraceCell=value=>String(value || '').split(/[,;|\n]+/).map(item=>item.trim()).filter(Boolean);
const associationHeaders = new Set([
  'trace id', 'source trace ids', 'uca / sd id', 'architecture row ref', 'architecture element id',
  'function (from)', 'control action', 'function (to)', 'source symbols', 'csu', 'csc', 'csci',
  'subsystem', 'safety significance', 'safety classification',
]);

export function isHazardAssociationHeader(header) {
  return associationHeaders.has(normalizeAssociationText(header));
}

export function createHazardAnalysisGroupReader(headers) {
  const find = name => headers.findIndex(header => normalizeAssociationText(header) === name);
  const significance = find('safety significance');
  const classification = find('safety classification');
  const scenario = find('uca / sd id');
  return cells => {
    const category = (String(cells[significance] ?? '').trim() || String(cells[classification] ?? '').trim())
      .toLowerCase().replace(/\s+/g, '');
    if (category === 'mission/reliability') return 'mission-reliability';
    if (String(cells[scenario] ?? '').trim() || /^safety[—–-](direct|related)$/.test(category)) return 'hazards';
    return null;
  };
}

const associationKey = (kind, ...values) => JSON.stringify([kind, ...values]);
const architectureFields = ['CSU', 'CSC', 'CSCI', 'Subsystem'];

export function hazardTargetAssociationKeys(target) {
  if (!target) return [];
  const keys = new Set();
  for (const id of target.traceIds || []) {
    keys.add(associationKey('trace', id));
    if (target.hazardSourceId) keys.add(associationKey('trace', JSON.stringify([target.hazardSourceId, String(id)])));
  }
  for (const ref of [...(target.codeEvidence?.rowRefs || []), ...(target.rowRefs || []), target.rowRef]) {
    if (ref === undefined || ref === null || ref === '') continue;
    const value = String(ref).trim();
    keys.add(associationKey('row', value));
    keys.add(associationKey('element', `cba-row-${value}`));
  }
  if (target.id) keys.add(associationKey('element', String(target.id)));

  const label = normalizeAssociationText(target.label);
  if (target.type === 'node' && label) {
    keys.add(associationKey('endpoint', label));
    keys.add(associationKey('symbol', label));
    for (const fn of target.codeEvidence?.sourceFunctions || []) {
      const name = normalizeAssociationText(fn?.functionName);
      if (name) keys.add(associationKey('symbol', name));
    }
  }
  if (target.type === 'edge') {
    const from = normalizeAssociationText(target.fromFunction);
    const to = normalizeAssociationText(target.toFunction);
    const action = normalizeAssociationText(target.controlAction || target.label);
    if (from && to) keys.add(action ? associationKey('action', from, to, action) : associationKey('edge', from, to));
  }
  if (target.type === 'architectureBox') {
    const field = architectureFields.find(name => normalizeAssociationText(target.architecture?.[name.toLowerCase()]));
    if (field) keys.add(associationKey(field, normalizeAssociationText(target.architecture[field.toLowerCase()])));
  }
  return [...keys];
}

export function createHazardRowAssociationKeys(headers) {
  const columns = new Map(headers.map((header, index) => [String(header).trim().toLowerCase(), index]));
  const read = (cells, name) => String(cells[columns.get(name)] ?? '').trim();
  return cells => {
    const trace = read(cells, 'trace id');
    const keys = trace ? [associationKey('trace', trace)] : [];
    if (read(cells, 'uca / sd id')) {
      // Scenario findings link through saved citations, including multi-source rows.
      for (const citation of read(cells, 'source trace ids').split(/;\s*/)) {
        if (citation) keys.push(associationKey('trace', citation));
      }
      return keys;
    }
    for (const ref of splitTraceCell(read(cells, 'architecture row ref'))) keys.push(associationKey('row', ref));
    for (const id of splitTraceCell(read(cells, 'architecture element id'))) keys.push(associationKey('element', id));
    for (const name of splitTraceCell(read(cells, 'source symbols'))) keys.push(associationKey('symbol', normalizeAssociationText(name)));
    const from = normalizeAssociationText(read(cells, 'function (from)'));
    const to = normalizeAssociationText(read(cells, 'function (to)'));
    if (from) keys.push(associationKey('endpoint', from));
    if (to) keys.push(associationKey('endpoint', to));
    if (from && to) {
      keys.push(associationKey('edge', from, to));
      keys.push(associationKey('action', from, to, normalizeAssociationText(read(cells, 'control action'))));
    }
    for (const field of architectureFields) {
      const value = normalizeAssociationText(read(cells, field.toLowerCase()));
      if (value) keys.push(associationKey(field, value));
    }
    return keys;
  };
}

export function createHazardAssociationMatcher(headers, target) {
  if (!target) return () => false;
  const wanted = new Set(hazardTargetAssociationKeys(target));
  const readKeys = createHazardRowAssociationKeys(headers);
  return cells => readKeys(cells).some(key => wanted.has(key));
}
