import { readFileSync } from 'fs';
import { verify } from './live';
import * as catalog from './catalog.js';

jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub', () => () => null);
const source = ['edge','a','b','Include','assessment','Unverified channel','unknown','Observe',
  'Receive readings','Forward sample','Communicate the reading','Filter','Remove outliers',
  'System','Acquisition','Receiver','System','Processing','Filter','1, 2','t1, t2'];

test('21-column projection retains external links and rejects destructive internal classification', () => {
  verify(catalog.serialize([source]));
  const bad = [...source];
  bad[6] = 'Internal operations';
  expect(() => verify(catalog.serialize([bad]))).toThrow('mismatch');
});

for (const file of JSON.parse(process.env.ARCHITECTURE_REVIEW_CSVS || '[]')) {
  test('verify full functional view ' + file, () => verify(readFileSync(file, 'utf8')));
}
