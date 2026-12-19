// Offline audit of two cold hybrid exports. Never print profile text or section names.
const assert = require('node:assert/strict');
const fs = require('node:fs');

function inspect(run, mode) {
  const {metrics, scorecard, requests} = run;
  assert.equal(metrics.outcome, 'Complete');
  assert(metrics.hybrid && metrics.modular && !metrics.routes.sonnet);
  assert.equal(metrics.profile.mode, mode);
  assert.equal(metrics.cacheHits, 0, 'Expected cold analysis');
  assert.equal(scorecard.classified, scorecard.eligible);
  assert(requests.length && metrics.requests >= requests.length);
  let context = 0;
  for (const r of requests) {
    const profile = r.profile;
    assert.deepEqual(profile, metrics.profile.stages[r.kind]);
    if (mode === 'on') {
      assert(profile.sections.length && profile.digest && profile.characters > 0 && profile.bytes <= 4096);
    } else {
      assert.deepEqual(profile, {sections:[], digest:null, characters:0, bytes:0});
    }
    context += profile.characters;
  }
  const classified = run.ledger.filter(x=>x.decision);
  assert.equal(classified.length, scorecard.eligible);
  const edges = new Map(run.edges.flatMap(e=>e.refs.map(ref=>[ref,e])));
  for (const x of classified) {
    assert.equal(x.decision[0], x.ref);
    assert.equal(edges.has(x.ref), x.decision[1] === 'A');
  }
  return {
    mode, elapsedMs:metrics.elapsed, attempts:metrics.requests, model:metrics.routes.configured,
    responsesRejected:requests.filter(r=>r.invalid).length,
    tasks:requests.length, promptCharacters:scorecard.promptCharacters, contextCharacters:context,
    ...run.counts, eligible:scorecard.eligible, unresolved:scorecard.after.unresolved.length,
    disconnected:scorecard.after.orphanRoles.length, unexplained:scorecard.unexplained.length,
    brokenPaths:scorecard.after.brokenPaths.length, duplicateRoles:scorecard.duplicates,
    invalidDecisions:scorecard.rejected.length, extraRefs:scorecard.unknownRefs.length,
  };
}

function compare(off,on) {
  const identity = r=>r.ledger.map(x=>[x.ref,x.trace,x.evidence.canonicalId,!!x.decision]);
  assert.deepEqual(off.files.map(f=>[f.path,f.sha]),on.files.map(f=>[f.path,f.sha]));
  assert.deepEqual(identity(off),identity(on));
  assert.deepEqual(off.metrics.routes.configured,on.metrics.routes.configured);
  const selected = r=>new Set(r.edges.flatMap(e=>e.refs));
  const a=selected(off),b=selected(on);
  const shared=[...a].filter(ref=>b.has(ref)).length;
  return {off:inspect(off,'off'),on:inspect(on,'on'),shared,onlyOff:a.size-shared,onlyOn:b.size-shared};
}
module.exports = {compare};
if (require.main === module) {
  const read = file=>JSON.parse(fs.readFileSync(file,'utf8'));
  console.log(JSON.stringify(compare(read(process.argv[2]),read(process.argv[3])),null,2));
}
