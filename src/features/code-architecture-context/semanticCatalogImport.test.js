import { readFileSync } from 'fs';
import { parseCodeArchitectureCsv } from './codeArchitectureCsvImport';
import { restoreFunctionalCsvSnapshot, buildFunctionalModelRows } from './functionalModel';
import { toCsvText } from '../../lib/csv';

function verifyProjection(csv) {
  const rows = parseCodeArchitectureCsv(csv).map(row => ({
    ...row, from: row.fromFunction, to: row.toFunction, action: row.controlAction,
  }));
  const expected = new Map(rows.map(row => [row.traceId, row]));
  const projected = buildFunctionalModelRows(restoreFunctionalCsvSnapshot(rows));
  expect(projected.length).toBe(rows.length);
  const mismatches = [];
  for (const row of projected) {
    const original = expected.get(row.traceId);
    const fields = ['fromNodeId', 'toNodeId', 'from', 'to', 'action', 'fromDetails', 'toDetails',
      'hazardAnalysisEligibility', 'hazardAnalysisEligibilityRationale', 'hazardAnalysisEligibilitySource'];
    if (!original || fields.some(field => row[field] !== original[field]) ||
      ['fromArchitecture', 'toArchitecture'].some(side =>
        ['subsystem','csci','csc'].some(level => row[side][level] !== original[side][level])) ||
      ['sourceTraceIds','sourceRowRefs','kind'].some(field =>
        JSON.stringify(row.functionalModel[field]) !== JSON.stringify(original.functionalCsvSnapshot[field]))) {
      mismatches.push(row.traceId);
    }
    expected.delete(row.traceId);
  }
  expect(mismatches).toHaveLength(0);
  expect(expected.size).toBe(0);
}

test('review copy retains an unresolved cross-component interaction', () => {
  verifyProjection(toCsvText([
    ['Interaction ID','Function (From) ID','Function (To) ID','Function (From)','Control Action','Function (To)',
      'Interaction Type','Supporting Source Trace IDs','Supporting Source Rows','Hazard Analysis Eligibility',
      'Eligibility Source','Eligibility Rationale','Function (From) Details','Function (To) Details','CSC (From)','CSC (To)'],
    ['edge','a','b','Measure','Send sample','Display','unknown','t1, t2','1, 2','Needs Review',
      'assessment','Unconfirmed transport','Read sample','Show sample','Reader','Screen'],
  ]));
});

for (const file of JSON.parse(process.env.ARCHITECTURE_REVIEW_CSVS || '[]')) {
  test('local candidate preserves identities, hierarchy, evidence and eligibility ' + file,
    () => verifyProjection(readFileSync(file, 'utf8')));
}
