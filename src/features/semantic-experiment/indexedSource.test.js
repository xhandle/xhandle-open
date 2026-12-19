import {generateModular} from './moduleGraph';
import {verify} from './live';

jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub',()=>()=>null);

test('indexed source retains unselected evidence and restricts local links to supplied candidates', async()=>{
  const scan={
    indexed:true, definitions:[], bindings:[],
    files:['input.cpp','output.cpp','other.cpp'].map(path=>({path,sha:path})),
    callers:[[1,'input.cpp','read',['process']],[2,'output.cpp','process',[]],[3,'other.cpp','process',[]]],
    ledger:[1,2].map(ref=>({ref,trace:'source-'+ref,disposition:'unselected',evidence:{
      kind:'call',fromFile:'input.cpp',from:'read',lines:[ref,ref],to:'process',
    }})),
    sites:[{ref:1,caller:1,expression:'process',symbol:'read',excerpt:'process(x);',targets:[2],hint:'read'}],
  };
  const result=await generateModular(scan,{hybrid:true,send:async (prompt,signal,{kind})=>{
    const data=JSON.parse(prompt.split('\n').at(-1));
    if(kind==='module') return {roles:data.map(([id])=>[[id],'Channel','Process '+id,'Process data'])};
    if(kind==='hierarchy') return {groups:[['Channels',[1]]],external:[]};
    if(kind==='critique') return {findings:[],fixes:[],explained:[]};
    expect(data.calls[0][5]).toEqual(['r2']);
    return {decisions:[[1,'A',kind==='repair'?'r2':'r3','service','Process','Candidate dispatch']]};
  }});
  expect(result.scorecard.rejected[0].reason).toBe('Unlisted local target');
  expect(result.edges[0].to).toBe('r2');
  expect(result.ledger[1].decision).toBeUndefined();
  verify(result.candidate);
});
