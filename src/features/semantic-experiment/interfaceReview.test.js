import {matchInterfaces,consolidate,reviewInterfaces} from './interfaceReview';
import {parse} from './catalog';
import {verify} from './live';
jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub',()=>()=>null);
const pub={role:'a',channel:'/samples',type:'pkg::Sample',refs:[1,3],kind:'publisher',conditions:[]};
const sub={role:'b',channel:'/samples',type:'pkg::Sample',refs:[2,3],kind:'subscription',conditions:[]};

test('directed channel evidence requires matching type, name and direction',()=>{
  const out=matchInterfaces([pub,sub],[[0,1]]);
  expect(out.edges[0]).toMatchObject({from:'a',to:'b',refs:[1,2,3],basis:'static channel'});
  for(const patch of [{type:'other::Sample'},{channel:'/different'},{kind:'client'},{role:'a'},{refs:[]}]){
    expect(()=>matchInterfaces([pub,{...sub,...patch}],[[0,1]])).toThrow();
  }
  expect(matchInterfaces([pub,{...sub,type:'Sample'}],[[0,1]]).edges[0].basis).toBe('conditional channel');
  expect(matchInterfaces([pub,sub,{...pub,role:'c'}],[[0,1]]).edges[0].basis).toBe('conditional channel');
});

test('Cyber RT candidates require a common transport and compatible guards',()=>{
  const writer={...pub,transport:'cyber_rt',conditions:['FLAGS_active']};
  const reader={...sub,transport:'cyber_rt',conditions:['!FLAGS_active']};
  expect(()=>matchInterfaces([writer,sub],[[0,1]])).toThrow();
  expect(()=>matchInterfaces([writer,reader],[[0,1]])).toThrow();
  const result=matchInterfaces([writer,{...reader,conditions:[]}],[[0,1]]);
  expect(result.edges[0].details).toContain('FLAGS_active');
  expect(result.edges[0].basis).toBe('conditional channel');
});

test('consolidation retains source spans and separates caller contexts',()=>{
  const edge={from:'a',to:'b',action:'Read',kind:'data',details:'sample'};
  const ledger=['read','read','retry'].map(from=>({evidence:{from,to:'load'}}));
  const out=consolidate([1,2,3].map(ref=>({...edge,refs:[ref]})),ledger);
  expect(out.map(e=>e.refs)).toEqual([[1,2],[3]]);
});

test('refinement preserves shared citations, records deferrals and suppresses profile in classification',async()=>{
  const ledger=[1,2,3,4].map(ref=>({ref,trace:'t'+ref,evidence:{to:'sample'},decision:[ref,'A']}));
  const roles=['a','b','x'].map((key,i)=>({key,callers:i===2?[]:[i+1],name:'Read '+key,details:'Read data',path:[i===2?'External':'System',i===2?'ROS 2 middleware':'Samples','Reader']}));
  const scan={files:[],callers:[[1,'a.cpp','read'],[2,'b.cpp','load']],sites:[],baseline:{roles,ledger,edges:[{refs:[4],from:'a',to:'x'}]},
    interfaces:{ports:[pub,sub],links:[[0,1]],config:[],extra:[],hashes:{},gaps:[{ref:3,source:'a',targets:[],reason:'Prior unresolved',support:[]}]}};
  let attempts=0;
  const result=await reviewInterfaces(scan,{profile:{report:{stages:{}},header:()=> 'context'},send:async(p,s,{kind,experimentProfileHeader})=>{
    expect(experimentProfileHeader).toBe(kind==='classify'?'':'context');
    if(kind==='hierarchy')return {groups:[['Signal',[1]],['Service',[2]]]};
    if(kind==='classify'){
      attempts++;
      if(attempts===1)return {rows:[{ref:3,target:'NEW',kind:'service',action:'Read',reason:'No declaration'}]};
      return {rows:[{ref:3,target:'R',reason:'unconfirmed'}]};
    }
    return {findings:[],explained:[]};
  }});
  expect(attempts).toBe(2);
  expect(result.scorecard.after.unresolved).toEqual([3]);
  expect(result.scorecard.deferred).toBe(1);
  expect(result.ledger[0].interactions).toHaveLength(1);
  verify(result.candidate);
});

test('fresh refinement replaces only the owned portion of a generic external operation',async()=>{
  const ledger=[1,2,3,4].map(ref=>({ref,trace:'t'+ref,evidence:{kind:ref===3?'config':'interface',to:'sample'},decision:[ref,'A']}));
  const roles=['a','b','x'].map((key,i)=>({key,callers:i===2?[]:[i+1],name:'Read '+key,details:'Read data',
    path:i===2?['External','Transport','Provider']:['System','Samples','Reader']}));
  const edge={from:'a',to:'x',action:'Send sample',details:'Record sample',kind:'data'};
  const scan={fresh:true,files:[],callers:[[1,'a.cpp','read'],[2,'b.cpp','load']],sites:[],
    baseline:{roles,ledger,edges:[{...edge,refs:[1,2,3,4]},{...edge,from:'b',refs:[2]},{...edge,to:'b',refs:[1]}]},
    interfaces:{ports:[pub,sub],links:[[0,1]],config:[],extra:[],gaps:[]}};
  const result=await reviewInterfaces(scan,{profile:{report:{stages:{}},header:()=>''},send:async(p,s,{kind})=>
    kind==='hierarchy'?{groups:[['Signal',[1]],['Service',[2]]]}:{findings:[],explained:[]}});
  expect(result.scorecard.replaced.map(x=>x.ref)).toEqual([1,2]);
  expect(result.edges.find(e=>e.to==='x').refs).toEqual([2,3,4]);
  expect(result.edges.filter(e=>e.to==='b')).toHaveLength(2);
  expect(result.ledger[1].interactions).toHaveLength(2);
  verify(result.candidate);
});

test('actions pair only with the same qualified action contract and server direction',()=>{
  const client={...pub,kind:'action_client',type:'sample::action::Run',conditions:['deployment unknown']};
  const server={...sub,kind:'action_server',type:client.type};
  const pair=other=>matchInterfaces([client,other],[[0,1]]);
  expect(pair(server).edges[0]).toMatchObject({kind:'service',basis:'conditional channel',refs:[1,2,3]});
  for(const patch of [{kind:'service'},{kind:'action_client'},{type:'other::action::Run'},{type:'Run'}]){
    expect(()=>pair({...server,...patch})).toThrow();
  }
});

test('declaration-only actions stay paired and virtual operations preserve their support',async()=>{
  const roles=['a','b'].map((key,i)=>({key,callers:[i+1],name:'Read '+key,details:'Read data',path:['System','Samples','Reader']}));
  const ledger=[{ref:1,trace:'t1',evidence:{to:'unit->sample',kind:'call'}}];
  const extra=[2,3,4].map(ref=>({ref,trace:'t'+ref,evidence:{kind:'declaration or configuration'}}));
  const type='sample::action::Run';
  const ports=[{...pub,kind:'action_client',type,refs:[2]},{...sub,kind:'action_server',type,refs:[3]}];
  const contracts=[{source:'a',target:'b',ref:1,expr:'unit->sample',operation:'Reader::sample',support:[4]}];
  const scan={fresh:true,files:[],callers:[[1,'a.cpp','read'],[2,'b.hpp','load']],sites:[],
    baseline:{roles,ledger,edges:[]},interfaces:{ports,links:[[0,1]],config:[],extra,gaps:[],contracts}};
  const options={profile:{report:{stages:{}},header:()=>''},send:async(p,s,{kind})=>
    kind==='hierarchy'?{groups:[['Signal',[1]]]}:{findings:[],explained:[]}};
  const result=await reviewInterfaces(scan,options);
  expect(result.scorecard.unpaired).toBe(0);
  expect(result.edges.map(e=>e.refs)).toEqual([[2,3],[1,4]]);
  expect(result.edges[1].details).toContain('Runtime implementation unverified');
  verify(result.candidate);
  contracts[0].support=[99];
  await expect(reviewInterfaces(scan,options)).rejects.toThrow(/Invalid dispatch/);
});

test('regrouping capabilities keeps same-named endpoints distinct and preserves their evidence',async()=>{
  const roles=['Input','Output'].map((area,i)=>({
    key:String(i),callers:[i+1],name:'Check sample',details:'Validate '+area,path:['System',area,'Validation']
  }));
  const ledger=[1,2,3].map(ref=>({ref,trace:'t'+ref,evidence:{to:'sample'},decision:[ref,'A']}));
  const scan={fresh:true,files:[],callers:[[1,'input.cpp','check'],[2,'output.cpp','check']],sites:[],
    baseline:{roles,ledger,edges:[]},
    interfaces:{ports:[{...pub,role:'0'},{...sub,role:'1'}],links:[[0,1]],config:[],extra:[],gaps:[]}};
  const result=await reviewInterfaces(scan,{profile:{report:{stages:{}},header:()=>''},send:async(p,s,{kind})=>
    kind==='hierarchy'?{groups:[['Samples',[1,2]]]}:{findings:[],explained:[]}});
  expect(result.counts.endpoints).toBe(2);
  expect(result.roles[0].name).toBe('Check sample');
  expect(result.roles[1].name).toContain('output.cpp');
  const [[interaction,from,to]]=parse(result.candidate);
  expect(from).not.toBe(to);
  for(const item of result.ledger)expect(item.interactions).toEqual([interaction]);
  verify(result.candidate);
});
