import { decode, generateModular,graphIndex } from './moduleGraph';
import { scanPython } from './catalogFirst';
import { parse } from './catalog';
import { verify } from './live';

jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub', () => () => null);

const scan = async version => scanPython({
  listFiles:async()=>[{path:'sensor.py',sha:version}],
  readText:async()=>({content:'def scale(x):\n    return x*2\ndef read(x):\n    return scale(x)\n'}),
},undefined,undefined,true);

async function send(prompt,signal,{kind,route}) {
  const data=JSON.parse(prompt.split('\n').at(-1));
  if(kind==='module')return {roles:data.map(([id])=>[[id],'Sampling','Operation '+id,'Read sample'])};
  if(kind==='hierarchy')return {groups:[['Acquisition',[1]]],external:[]};
  if(kind==='critique')return {findings:[],fixes:[[98,'r2','data','Fake','Test']],explained:[]};
  expect(route).toBe('sonnet');
  return {edges:data.calls.map(([ref,,,,to])=>[ref,to,'service','Scale reading','Apply calibrated gain'])};
}

test('graph preserves anchors, verifies roles and defers eligibility',async()=>{
  const source=await scan('1');
  expect(graphIndex(source).sites[0].lexical).toBe(2);
  const result=await generateModular(source,{mixed:true,send});
  expect(result.changes).toEqual([]);
  expect(result.scorecard.after.brokenPaths).toEqual([]);
  expect(parse(result.candidate)[0][3]).toBe('Needs Review');
  verify(result.candidate);
});

test('exact cache replay, localized invalidation and untrusted model responses',async()=>{
  const store=new Map(),cache={get:key=>store.get(key),accept:(key,value)=>store.set(key,value)};
  const run=async version=>generateModular(await scan(version),{mixed:true,cache,send});
  const first=await run('a'),same=await run('a'),changed=await run('b');
  expect(same.requests).toEqual([]);
  expect(same.candidate).toBe(first.candidate);
  expect(changed.requests.map(r=>r.kind)).toEqual(['module','classify']);
  await expect(generateModular(await scan('a'),{send:async()=>({roles:[]})})).rejects.toThrow('Missing IDs');
});

test('isolates invalid exchanges and rechecks only the disputed call', async()=>{
  const source=await scan('1');
  const result=await generateModular(source,{mixed:true,send:async(p,sig,meta)=>{
    if(meta.kind==='classify') return {edges:[[1,'r1','data','Bad','Self edge'],[999,'x','data','Fake','Extra']]};
    if(meta.kind==='repair'){
      expect(meta.route).toBe('configured');
      return {edges:[[1,'r2','service','Scale reading','Apply calibrated gain']]};
    }
    return send(p,sig,meta);
  }});
  expect(result.scorecard.unknownRefs).toEqual([999]);
  expect(result.scorecard.rejected.map(x=>x.ref)).toEqual([1]);
  expect(result.scorecard.after.unresolved).toHaveLength(0);
  verify(result.candidate);
});

test('changing one file preserves unrelated module and interaction checkpoints',async()=>{
  const store=new Map(),cache={get:key=>store.get(key),accept:(key,value)=>store.set(key,value)};
  const simulate=async version=>{
    const source=await scanPython({
      listFiles:async()=>Array.from({length:50},(_,i)=>({path:'area'+i+'/observe.py',sha:i===0?version:'unchanged'})),
      readText:async({path})=>({ content:'def read(x):\n    return report(x, '+(path.startsWith('area0/')?version:1)+')\n' }),
    },undefined,undefined,true);
    return generateModular(source,{cache,send:async(p,signal,{kind})=>{
      const d=JSON.parse(p.split('\n').at(-1));
      if(kind==='module') return {roles:d.map(([id])=>[[id],'Sampler','Sample '+id,'Record observation'])};
      if(kind==='hierarchy')return {groups:[['Inputs',d.map(([id])=>id)]],external:[['Provider','Logger','Store reading','Save observation']]};
      if(kind==='critique')return {findings:[],fixes:[],explained:[]};
      return {edges:d.calls.map(([ref])=>[ref,'x1','service','Record','Report reading'])};
    }});
  };
  const before=await simulate(1),after=await simulate(2);
  expect(before.requests.filter(x=>x.kind==='module')).toHaveLength(3);
  expect(after.requests.map(x=>x.kind)).toEqual(['module','classify']);
  expect(after.edges).toEqual(before.edges);
  expect(after.ledger[0].trace).not.toBe(before.ledger[0].trace);
  expect(after.ledger[1].trace).toBe(before.ledger[1].trace);
});

test('a truncated batch splits without repeating the entire scan', async()=>{
  const source=await scanPython({
    listFiles:async()=>[{path:'sample.py',sha:'1'}],
    readText:async()=>({content:'def scale(x):\n    return x*2\ndef read(x):\n    return scale(x)\ndef convert(x):\n    return scale(x)\n'}),
  },undefined,undefined,true);
  const result=await generateModular(source,{mixed:true,send:async(p,s,meta)=>{
    if(meta.kind==='classify' && JSON.parse(p.split('\n').at(-1)).calls.length>1)
      throw Object.assign(Error('capacity'),{code:'FUNCTIONAL_RESPONSE_TRUNCATED'});
    return send(p,s,meta);
  }});
  expect(result.requests.filter(r=>r.kind==='classify')).toHaveLength(3);
  expect(result.counts.traces).toBe(2);
});

test('accept echoed source keys only when consistent with source ownership',()=>{
  const batch=[1,2,3,4,5].map(ref=>[ref,'r1']);
  const edge=['r2','service','Read','Get a reading'];
  const result=decode({
    edges:[[1,'r1',...edge],[2,'r3',...edge],[3,...edge,'unexpected']],
    review:[[4,'r1','Receiver depends on configuration'],[5,'r3','Incorrect owner']]
  },batch,new Set(['r1','r2','r3']));
  expect(result.decisions.get(1)).toEqual([1,'A',...edge]);
  expect(result.decisions.get(4)).toEqual([4,'R','Receiver depends on configuration']);
  expect(result.rejected.map(e=>e.ref)).toEqual([2,3,5]);
});

test('decision format preserves reasons, rejects unsupported duplicate codes and missing rows',()=>{
  const batch=[1,2,3,4,5,6].map(ref=>[ref,'r1']);
  const decisions=[[1,'A','r2','data','Send','Send result'],[2,'I','Local'],[3,'E','Library'],[4,'R','Unbound'],[5,'D',1]];
  const result=decode({decisions},batch,new Set(['r1','r2']));
  expect([...result.decisions.values()].slice(0,4)).toEqual(decisions.slice(0,4));
  expect(result.rejected.map(e=>e.ref)).toEqual([5,6]);
});
