import { generateModular } from './moduleGraph';
import { scanPython } from './catalogFirst';
import { verify } from './live';

jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub', () => () => null);

const source = `class Monitor:
    def __init__(self, config):
        self.filter = factory.instantiate(config.filter)
    def read(self, x):
        return self.filter(x)

class Other:
    def read(self, x):
        return self.filter(x)
`;

async function run(content, cache) {
  const scan = await scanPython({
    listFiles: async () => [{path:'monitor.py',sha:content}],
    readText: async () => ({content}),
  },undefined,undefined,true);
  return generateModular(scan,{hybrid:true,cache,send:async (prompt,signal,{kind})=>{
    const data=JSON.parse(prompt.split('\n').at(-1));
    if (kind==='module') return {roles:data.map(([id])=>[[id],'Monitoring','Read channel '+id,'Read a measurement'])};
    if (kind==='hierarchy') return {groups:[['Sampling',[1]]],external:[]};
    if (kind==='critique') return {findings:[],fixes:[],explained:[]};
    return {decisions:data.calls.map(([ref,,expr,,,candidates])=>{
      if (expr!=='self.filter') return [ref,'I','Construction'];
      if (kind==='classify') return [ref,'A','c1','service','Read','Configured receiver'];
      return candidates.includes('c1') ? [ref,'A','c1','service','Read','Configured receiver'] : [ref,'R','Unknown receiver'];
    })};
  }});
}

test('configured interfaces are scoped to the declaring class and cannot be borrowed',async()=>{
  const result=await run(source);
  expect(result.edges).toHaveLength(1);
  expect(result.roles.find(r=>r.key==='c1').contract.owner).toBe('Monitor.__init__');
  expect(result.scorecard.rejected).toHaveLength(1);
  expect(result.scorecard.after.unresolved).toHaveLength(1);
  verify(result.candidate);
});

test('unchanged hybrid input replays and changed factory input invalidates classification',async()=>{
  const store=new Map();
  const cache={get:key=>store.get(key),accept:(key,value)=>store.set(key,value)};
  const first=await run(source,cache);
  const same=await run(source,cache);
  expect(same.requests).toHaveLength(0);
  expect(same.candidate).toEqual(first.candidate);
  const changed=await run(source.replace('config.filter','config.backup'),cache);
  expect(changed.requests.map(r=>r.kind)).toContain('classify');
});
