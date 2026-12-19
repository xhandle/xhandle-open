const fs = require('node:fs');
const path = require('node:path');
const { parse, serialize, index, project } = require('./catalog.cjs');

const { account } = require('./evidence.cjs');
const Papa = require('papaparse');
function readRecords(file) {
  const parsed = Papa.parse(fs.readFileSync(file, 'utf8'), { header: true, skipEmptyLines: true, delimiter: ',' });
  if (parsed.errors.length || !parsed.data.length) throw Error('Invalid evidence CSV');
  return parsed.data;
}
const [source, destination, proposal, inventory, responsibilities] = process.argv.slice(2);
if (!destination) throw Error('Expected input.csv new-output-directory [proposal.json]');
const rows = parse(fs.readFileSync(source, 'utf8'));
const base = index(rows);
const dump = (name, value) => fs.writeFileSync(path.join(destination, name),
  typeof value === 'string' ? value : JSON.stringify(value, null, 2), { flag: 'wx' });
const allocations = [...base.components].map(([component, path]) => ({
  component, path, rationale: 'Retain original allocation.'
}));
const evidence = inventory && account(base, readRecords(inventory), responsibilities ? readRecords(responsibilities) : []);
const plan = proposal && proposal !== '-' ? JSON.parse(fs.readFileSync(proposal, 'utf8')) :
  { revision: base.revision, allocations, groups: [] };
const hierarchy = project(rows, base, { ...plan, groups: [] });
const result = project(rows, base, plan);
const summary = { revision: base.revision, baseline: base.counts, hierarchy: hierarchy.counts,
  candidate: result.counts, groups: plan.groups.length, review: result.review.length,
  evidence: evidence && { ...evidence.counts, crossFileResponsibilities: evidence.crossFile },
  scope: evidence ? 'Selected inventory only. Source discovery coverage unknown.' : 'Only evidence references supplied by the functional view. Source discovery coverage unknown.' };
fs.mkdirSync(destination);
dump('summary.json', summary);
dump('proposal.json', plan);
dump('catalog.json', { revision: base.revision, components: Object.fromEntries(base.components),
  units: [...base.units.values()], links: [...base.links.values()] });
dump('membership.json', result.membership);
dump('review.json', result.review);
dump('ledger.json', evidence?.ledger || [...base.evidence.values()].map(item => ({ ...item, disposition: 'interaction evidence' })));
dump('hierarchy.csv', serialize(hierarchy.projected));
dump('candidate.csv', serialize(result.projected));
console.log(summary);
