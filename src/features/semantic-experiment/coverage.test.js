import { generateCoverage, inspectCoverage, decisionsFor } from './coverage';
import { scanPython } from './catalogFirst';
import { verify } from './live';

jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub', () => () => null);

const source = {
  listFiles: async () => [{path: 'unit.py'}],
  readText: async () => ({content: 'def store(x):\n    record(x)\n\ndef collect(x):\n    store(x)\n'}),
};
const plan = { components: [{path: ['System','Capture','Sampler'], callers:[1,2]}], external: [] };
const roles = [1,2].map(id => ({ name:'Responsibility '+id, details:'Process sample', callers:[id] }));
const exchange = (ref,target) => [ref,'A',target,'service','Store reading','Record sample'];
const mock = async prompt => {
  const data = JSON.parse(prompt.split('\n').at(-1));
  if (Array.isArray(data)) return Array.isArray(data[0]) ? plan : { roles };
  return { decisions: data.calls.map(([ref,,,,,,target]) =>
    target && prompt.includes('Recheck') ? exchange(ref,target) : [ref,'I','Local work']) };
};

test('recovers a missing static link and exports the original evidence', async () => {
  const scan = await scanPython(source);
  const result = await generateCoverage(scan, { send:mock });
  expect(result.scorecard.before.brokenPaths).toHaveLength(1);
  expect(result.scorecard.after.brokenPaths).toEqual([]);
  expect(result.scorecard.after.orphanRoles).toEqual([]);
  expect(result.scorecard.classified).toBe(2);
  expect(result.counts.traces).toBe(1);
  verify(result.candidate);
});

test('invalid decisions fail validation and provider failures propagate', async () => {
  const keys = new Set(['a','b','c']);
  const batch = [[1,'a','','','','','b'],[2,'c']];
  for (const rows of [[],[exchange(1,'c'),[2,'E','External']], [exchange(1,'b'),[2,'D',1,'Same']],
    [[1,'I','local'],[1,'E','library']],[[1,'R','uncertain'],[2,'X','unknown']]]) {
    expect(() => decisionsFor(batch,rows,keys)).toThrow();
  }
  const scan = await scanPython(source);
  await expect(generateCoverage(scan, { send: async prompt => {
    if (prompt.includes('Classify EVERY')) throw Error('Transport error');
    return mock(prompt);
  }})).rejects.toThrow('Transport error');
});

test('detects unreachable downstream responsibilities, not only missing direct calls', () => {
  const sites = [[1,'a','','','','','b'],[2,'b','','','','','c']];
  const report = inspectCoverage(sites,new Map([[1,exchange(1,'b')],[2,[2,'R','Uncertain']]]),[]);
  expect(report.brokenPaths).toEqual([['a','c'],['b','c']]);
  expect(report.gaps).toEqual([2]);
});
