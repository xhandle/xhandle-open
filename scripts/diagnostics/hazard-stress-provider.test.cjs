const test=require('node:test'),assert=require('node:assert/strict');
const {respond}=require('./hazard-stress-provider.cjs');
test('controlled evidence extraction preserves references, conditions and executable source while summarizing synthetic comment padding',()=>{
 const pieces=[{ref:'/context',value:{conditions:'No human driver. Maintain standstill until release.'}},{ref:'/source',value:{filePath:'synthetic.js',content:'function command(enabled, now, deadline) {\n  if (!enabled || now > deadline) return 0;\n  // Complete extended synthetic evidence 0:3\n  return pressure;\n}'}}];
 const result=respond('Extract hazard-analysis evidence, not hazard decisions.\nEvidence pieces: '+JSON.stringify(pieces));
 assert.deepEqual(result.coveredRefs,['/context','/source']);assert.deepEqual(result.facts.map(item=>item.refs),[['/context'],['/source']]);
 assert(result.facts[0].text.includes('No human driver'));assert(result.facts[1].text.includes('!enabled || now > deadline'));assert(result.facts[1].text.includes('return pressure'));assert(result.facts[1].text.includes('1 non-executable synthetic comment lines'));
});
