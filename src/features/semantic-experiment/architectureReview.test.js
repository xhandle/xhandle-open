import { generateCoverage } from './coverage';
import { scanPython } from './catalogFirst';
import { validateAssessments } from './architectureReview';
import { parse } from './catalog';
import { verify } from './live';
import { indexDefinitions } from './symbolIndex';

jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub', () => () => null);

test('keeps independent symbols and callback and configuration evidence', () => {
  const result = indexDefinitions('unit.py','import io\nclass Sensor(Base):\n    def __init__(self):\n        self.reader = factory(config)\n        register(self.on_data)\n    def on_data(self, value):\n        return value\n');
  expect(result.definitions.map(d => d.symbol)).toEqual(['Sensor','Sensor.__init__','Sensor.on_data']);
  expect(result.bindings.map(b => b.kind)).toEqual(expect.arrayContaining(['assignment','argument','import']));
});

test('leaf ownership, protected citations and assessment survive real import', async () => {
  const source = {listFiles: async () => [{path:'sample.py'}],
    readText: async () => ({content:'def scale(x):\n    return x * 2\ndef read(x):\n    return scale(x)\n'})};
  const scan = await scanPython(source,undefined,undefined,true);
  const result = await generateCoverage(scan, { reviewed:true, send: async prompt => {
    if (prompt.includes('Design an engineering')) return {components:[{path:['System','Input','Signal'],callers:[1,2]}],external:[]};
    if (prompt.includes('Define engineering')) return {roles:[1,2].map(id=>({name:'Task '+id,details:'Transform data',callers:[id]}))};
    if (prompt.includes('Classify EVERY')) return {decisions:[[1,'A','r2','unknown','Scale','Double the signal']]};
    if (prompt.includes('Independently review')) return {findings:[],proposals:[[1,'r1','Fake','Unsupported'],[99,'r2','Fake','Unsupported']]};
    if (prompt.includes('Assess EACH')) return {assessments:[[1,'service','Include','Incorrect gain could corrupt the result']]};
    throw Error('Unexpected request');
  }});
  expect(result.review.rejected).toHaveLength(2);
  expect(result.definitions).toHaveLength(2);
  expect(result.scorecard.after.orphanRoles).toEqual([]);
  expect(parse(result.candidate)[0][3]).toBe('Include');
  verify(result.candidate);
});

test('screening rejects unknown references, duplicates and missing decisions', () => {
  const valid = [1,'data','Needs Review','Ambiguous'];
  for (const assessments of [[],[valid,valid],[[3,...valid.slice(1)]],[[1,'data','Auto','Test']]]) {
    expect(()=>validateAssessments({assessments},[{ref:1}])).toThrow();
  }
});

test('resume reuses accepted work after an interrupted global review', async () => {
  const scan = await scanPython({listFiles:async()=>[{path:'unit.py'}],readText:async()=>({
    content:'def send(x):\n    return x\ndef run(x):\n    return send(x)\n'})},undefined,undefined,true);
  const saved = new Map();
  const cache = { get:key=>saved.get(key), accept:(key,value)=>saved.set(key,value) };
  let fail = true;
  const send = async prompt => {
    if (prompt.includes('Independently review')) {
      if (fail) throw Error('interrupted');
      return {findings:[],proposals:[]};
    }
    if (prompt.includes('Assess EACH')) return {assessments:[[1,'service','Needs Review','Check caller assumptions']]};
    if (!fail) throw Error('Replayed accepted work');
    if (prompt.includes('Design an engineering')) return {components:[{path:['System','Interface','Adapter'],callers:[1,2]}],external:[]};
    if (prompt.includes('Define engineering')) return {roles:[1,2].map(id=>({name:'Role '+id,details:'Supply sample',callers:[id]}))};
    return {decisions:[[1,'A','r2','data','Supply','Deliver sample']]};
  };
  await expect(generateCoverage(scan,{reviewed:true,send,cache})).rejects.toThrow('interrupted');
  fail = false;
  const retry = await generateCoverage(scan,{reviewed:true,send,cache});
  expect(retry.requests.map(item=>item.kind)).toEqual(['global-review','screening']);
});
