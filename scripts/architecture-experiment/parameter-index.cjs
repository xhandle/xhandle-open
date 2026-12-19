const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const root = fs.realpathSync(process.argv[2]);
const result = {};
for (const file of JSON.parse(fs.readFileSync(0, 'utf8'))) {
  const source = fs.realpathSync(path.join(root, file));
  if (!source.startsWith(root + path.sep)) throw Error('Outside source root');
  const keys = [], seen = new Set();
  function walk(node, prefix) {
    if (node && typeof node === 'object' && !Array.isArray(node)) {
      if (seen.has(node)) return;
      seen.add(node);
      for (const [k,v] of Object.entries(node)) walk(v,prefix.concat(k));
    } else keys.push(prefix.slice(-2).join('.'));
  }
  yaml.loadAll(fs.readFileSync(source,'utf8'),doc=>walk(doc,[]),{schema:yaml.JSON_SCHEMA});
  result[file]=keys;
}
process.stdout.write(JSON.stringify(result));
