// Measure which reviewed merges a bounded request could see. No inference or network.
const fs = require('node:fs');
const { synthesize } = require('./synthesize.cjs');
const { index, parse, project } = require('./catalog.cjs');

async function replay(rows, plan) {
  const base = index(rows);
  project(rows, base, plan);
  let requests = 0, largest = 0;
  const result = await synthesize(rows, base, async (prompt, signal, { kind }) => {
    requests++;
    largest = Math.max(largest, prompt.length);
    if (kind === 'capabilities') {
      const keys = new Set(JSON.parse(prompt.split('\n').at(-1)).map(item => item.component));
      return { allocations: plan.allocations.filter(item => keys.has(item.component)) };
    }
    const { units } = JSON.parse(prompt.split('\n').at(-1));
    const ids = new Set(units.map(unit => unit.id));
    return { groups: plan.groups.filter(group => group.members.every(id => ids.has(id))) };
  });
  return { requests, largest, proposed: plan.groups.length, visible: result.groups.length,
    missed: plan.groups.filter(g => !result.groups.includes(g)).map(g => g.name) };
}
if (require.main === module) {
  const [source, plan] = process.argv.slice(2).map(file => fs.readFileSync(file, 'utf8'));
  replay(parse(source), JSON.parse(plan)).then(console.log);
}
module.exports = { replay };
