const {test}=require('node:test');
const assert=require('node:assert/strict');
const {processTree}=require('./hazard-process-telemetry.cjs');
test('OS samples retain only the launched process tree and convert KiB to bytes',()=>{
 const sample='13 12 30 80\n99 1 900 1000\n11 1 10 50\n12 11 20 60\n';
 assert.deepEqual(processTree(sample,11).map(row=>[row.pid,row.rssBytes]),[[13,30720],[11,10240],[12,20480]]);
 assert.deepEqual(processTree(sample,777),[]);
});
