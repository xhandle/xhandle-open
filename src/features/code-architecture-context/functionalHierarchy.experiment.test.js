import { allocateFunctionalHierarchy } from './functionalHierarchy';

// Compare the actual prompt catalog with a candidate ranking offline.
// This measures which choices reach the model, not the quality of its answers.
function terms(text) {
  return new Set(text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z]{3,}/g) || []);
}

function rankByResponsibility(catalog, functions) {
  const query = terms(functions.map(f => [f.name, f.symbol, f.description].join(' ')).join(' '));
  const overlap = text => [...terms(text)].filter(word => query.has(word)).length;
  const scored = catalog.map(value => ({
    value,
    names: overlap([value.subsystem, value.csci, value.csc].join(' ')),
    explanation: overlap(value.rationale.slice(0, 600)),
  }));
  const rank = (first, second) => [...scored].sort((a, b) =>
    b[first] - a[first] || b[second] - a[second] || a.value.csc.localeCompare(b.value.csc)
  ).slice(0, 48).map(entry => entry.value);
  const namesFirst = rank('names', 'explanation');
  const explanationsFirst = rank('explanation', 'names');
  // Alternate the two lists so either kind of evidence can earn a slot.
  const combined = namesFirst.flatMap((value, i) => [value, explanationsFirst[i]]);
  return { namesFirst, blended: [...new Set(combined)].slice(0, 48) };
}

const topics = ['Telemetry', 'Routing', 'Storage', 'Timing'];
const relevant = topics.map(topic => ({
  subsystem: 'Operations', csci: 'Monitoring', csc: topic + ' Alerts',
  rationale: 'Detect abnormal conditions.',
}));

function source(id, label, description, fromArchitecture) {
  const file = 'src/' + id + '.js';
  return {
    from: id, fromFile: file, fromArchitecture,
    functionalAbstraction: { source: { id, label, description, symbol: id, file } },
  };
}

async function compareCatalogs(unrelated, expected) {
  const catalog = [...unrelated, ...expected];
  const rows = [
    ...catalog.map((group, i) => source('known' + i, group.csc, group.rationale, group)),
    ...topics.map(topic => source('check' + topic, 'Check ' + topic, 'Process event and publish alert.')),
  ];
  let input;
  await allocateFunctionalHierarchy(rows, { request: prompt => {
    input = JSON.parse(prompt.split('Functional hierarchy input: ')[1]);
    // Fixed response only completes the allocator. Scoring uses the input alone.
    return { allocations: input.functions.map(f => ({ id: f.id, ...expected[topics.indexOf(f.id.slice(5))] })) };
  } });
  const hits = choices => expected.filter(group => choices.some(c => c.csc === group.csc)).length;
  const { namesFirst, blended } = rankByResponsibility(catalog, input.functions);
  expect(input.functions).toHaveLength(topics.length);
  expect(blended).toHaveLength(input.catalog.length);
  return { current: hits(input.catalog), namesFirst: hits(namesFirst), blended: hits(blended) };
}

test.each([8, 48, 96])('catalog recall with %i unrelated components', async count => {
  const unrelated = Array.from({ length: count }, (_, i) => ({
    subsystem: 'Reporting', csci: 'Exports', csc: 'Report ' + i,
    rationale: 'Process event history, summarize event counts and publish event reports.',
  }));
  expect(await compareCatalogs(unrelated, relevant)).toEqual({ current: count < 48 ? 4 : 0, namesFirst: 4, blended: 4 });
});

test('generic name matches can displace groups whose purpose appears only in the rationale', async () => {
  const unrelated = Array.from({ length: 48 }, (_, i) => ({
    subsystem: 'Reporting', csci: 'Exports', csc: 'Event Report ' + i,
    rationale: 'Export historical records.',
  }));
  const expected = topics.map((topic, index) => ({
    subsystem: 'Operations', csci: 'Monitoring', csc: 'Channel ' + index,
    rationale: 'Check ' + topic + ' conditions for each event and publish an alert.',
  }));
  expect(await compareCatalogs(unrelated, expected)).toEqual({ current: 4, namesFirst: 0, blended: 4 });
});
