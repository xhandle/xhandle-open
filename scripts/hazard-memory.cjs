// Run from the project root with node --max-old-space-size=192 scripts/hazard-memory.cjs
// Synthetic renderer primitives only. No network, database or local project input.
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const src = path.resolve('src');
const dir = path.join(src,'features/code-architecture-hazard-analysis');
const original = require.extensions['.js'];
require.extensions['.js'] = (module,file) => {
  if (!file.startsWith(src + path.sep)) return original(module,file);
  const {code} = require('@babel/core').transformSync(fs.readFileSync(file,'utf8'), {
    plugins:['@babel/plugin-transform-modules-commonjs'],babelrc:false,configFile:false
  });
  module._compile(code,file);
};
const {hazardJsonKey} = require(dir+'/hazardJson');
const {validateHazardTableIndex} = require(dir+'/hazardTableIndex');
const {validateHazardRowIndex,PAGED_HAZARD} = require(dir+'/hazardRowIndex');
const {sheetReadOptions} = require(dir+'/hazardSheetProjection');
const {streamValue} = require(dir+'/../code-architecture-transfer/archiveValueStream');
const {hazardCsvParts} = require(dir+'/hazardCsvStream');
require.extensions['.js'] = original;
const count = 100000;
const digest = '0'.repeat(64);
function checkIndexes() {
  const tableIndex = {version:1,payloadDigest:digest,paths:[],pages:Array.from({length:count},
    (_,sequence)=>({sequence,digest,ranges:[[0,10]]}))};
  const rowIndex = {version:2,sourceDigest:digest,headers:['Hazard'],partial:{spans:[]},
    spans:Array.from({length:count},(_,i)=>[i,0,i,10])};
  tableIndex.digest=hazardJsonKey(tableIndex);
  rowIndex.digest=hazardJsonKey(rowIndex);
  const payload={count,digest,tableIndex,rowIndex};
  assert.equal(validateHazardTableIndex(payload).pages.length,count);
  assert.equal(validateHazardRowIndex(payload).spans.length,count);
}
async function checkSheets() {
  const assembler=sheetReadOptions({[PAGED_HAZARD]:{}}).assemblerFactory();
  const evidence='x'.repeat(8192);
  const sheets={Summary:[['UCA / SD ID','Source Evidence']], 'Functional Decomposition':[['Control Action','Control Action Details']]};
  for(let i=0;i<count;i++) {
    sheets.Summary.push(['F'+i,evidence]);
    sheets['Functional Decomposition'].push(['A'+i,evidence]);
  }
  for await(const token of streamValue({generatedSheets:sheets})) assembler.add(token);
  const result=assembler.finish().generatedSheets;
  for (const [name,rows] of Object.entries(sheets)) {
    assert.equal(result[name].length,count+1);
    assert.deepEqual(result[name][count],[rows[count][0]]);
  }
  let bytes=0,lines=0;
  for(const part of hazardCsvParts(sheets.Summary)) {
    bytes+=Buffer.byteLength(part);
    lines++;
  }
  assert.equal(lines,count+1);
  assert.ok(bytes>count*8192);
  console.log({count,bytes,maxRSSKiB:process.resourceUsage().maxRSS});
}
checkIndexes();
checkSheets().catch(error=>{console.error(error);process.exitCode=1;});
