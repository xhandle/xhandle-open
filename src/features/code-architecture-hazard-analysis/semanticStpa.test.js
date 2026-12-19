import {plannerPrompt,indexInteractions,scenarioFocus,validatePlan,expandSemantic,focusDetail} from './semanticStpa';

test('focus includes endpoint neighbors, preserves duplicates and isolates other repositories',()=>{
  const records=new Map([[2,{fromFunction:'read',toFunction:'queue',controlDetails:'Temperature'}],
    [3,{fromFunction:'queue',toFunction:'display'}],[4,{fromFunction:'queue',repoId:'other'}],
    [5,{fromFunction:'read',toFunction:'queue',controlDetails:'Temperature'}]]);
  const routes=scenarioFocus(indexInteractions(records,[2,3,4,5]),{scenario:'Temperature rise'});
  expect(routes.get(2)).toContain('temperature');
  expect(routes.get(3)).toBe('endpoint');
  expect(routes.get(4)).toBe('inventory');
  expect(routes.get(5)).toEqual(routes.get(2));
  expect(focusDetail(routes,records,100,new Set([2])).ids).toEqual([5]);
});

test('plan cannot refer to evidence outside the sampled index',()=>{
  const plan={groups:[['A','B','C','D','E','F',[3]]],losses:['Loss'],hazards:[['State',1,'Limit']],links:[]};
  expect(()=>validatePlan(plan,new Set([2]))).toThrow('group evidence');
  plan.hazards[0][1]=2;
  expect(()=>validatePlan(plan,new Set([3]))).toThrow('hazard');
});

test('compact aliases cannot silently overwrite an engineering judgment',()=>{
  expect(()=>expandSemantic({controlActions:[{NP:{findings:[{u:'One',unsafeAction:'Two'}]}}],links:[]})).toThrow('ambiguous');
});

test('large component catalogs leave room for samples without dropping inventory rows',()=>{
  const rows=new Map(Array.from({length:10201},(_,i)=>[i+2,{
    fromFunction:'Writer',toFunction:'Reader',controlAction:'Publish',
    architecture:{csci:'Sensors',csc:'Channel '+i},
  }]));
  const index=indexInteractions(rows,rows.keys());
  const {prompt,allowed}=plannerPrompt(index,rows,[],'','',12000);
  expect(prompt).toContain('["Sensors",null,10201]');
  expect(allowed.size).toBeGreaterThan(0);
  expect(allowed.size).toBeLessThan(10201);
  expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(12000);
  expect(scenarioFocus(index,{scenario:'reading'}).size).toBe(10201);
});

test('an evidence change invalidates both directions of a connected component only',async()=>{
  const {dependencyFingerprints}=require('./scenarioStpaIncremental');
  const records=new Map([['A','B'],['B','C'],['C','D'],['E','F']].map(([fromFunction,toFunction],i)=>
    [i+2,{fromFunction,toFunction,repoId:'synthetic',fromFile:'sample',toFile:'sample'}]));
  const snapshot=()=>dependencyFingerprints(indexInteractions(records,[...records.keys()]),records);
  const before=await snapshot();
  records.get(3).controlDetails='Changed acknowledgement';
  const after=await snapshot();
  for (const id of [2,3,4]) expect(before([id])).not.toBe(after([id]));
  expect(before([5])).toBe(after([5]));
});
