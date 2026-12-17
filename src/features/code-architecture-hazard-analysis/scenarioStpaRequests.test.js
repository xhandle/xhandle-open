import {scenarioRequests} from './scenarioStpaRequests';
import {profileSources,inspectSources} from './scenarioStpaEvidence';

function inputs(count,budget=120000) {
  const records=new Map(Array.from({length:count},(_,i)=>[i+2,{
    repoId:'synthetic',fromFile:'reader.js',fromFunction:'read',
    controlAction:'Refresh '+i+' for the selected period',toFunction:'Report'+i,toFile:'reports.js',
    controlDetails:'Details',interfaceType:'Service',lifecyclePhase:'Runtime',
  }]));
  const index=profileSources({excludedArchitectureRows:[],needsReviewArchitectureRows:[]},records);
  return {data:{context:{id:'example'},profile:index.profile},groups:index.groups,records,
    selection:inspectSources(index,records),version:6,instructions:'Check the report.\n',budget};
}

it('keeps a single huge caller intact across as many requests as needed, with global IDs',async()=>{
  const input=inputs(12000);
  const jobs=await scenarioRequests(input);
  expect(jobs.length).toBeGreaterThan(1);
  expect(jobs.flatMap(job=>job.selection.ids)).toEqual(input.selection.ids);
  jobs.forEach((job,i)=>{
    const prompt=job.prompt();
    expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(input.budget);
    const data=JSON.parse(prompt.split('\n').at(-1));
    expect(data.part).toBe(i+1);
    expect(data.parts).toBe(jobs.length);
    expect(data.evidence[0][3].map(row=>row[0])).toEqual(job.selection.ids);
  });
});
it('uses compact samples when optional detail alone would overflow a request',async()=>{
  const input=inputs(10);
  input.records.get(2).controlDetails='界'.repeat(50000);
  const jobs=await scenarioRequests(input);
  expect(jobs).toHaveLength(1);
  expect(jobs[0].selection.details).toBe(false);
  expect(jobs[0].selection.ids).toEqual(input.selection.ids);
  expect(Buffer.byteLength(jobs[0].prompt())).toBeLessThanOrEqual(input.budget);
});
it('reports an indivisible record before dispatch and never silently removes it',async()=>{
  const input=inputs(10);
  input.records.get(9).controlAction='界'.repeat(50000);
  await expect(scenarioRequests(input)).rejects.toThrow('relationship 9');
});

it('supplies only whole in-scope safeguard details within the remaining byte allowance',()=>{
  const {safeguardDetails}=require('./scenarioStpaEvidence');
  const rows=new Map([[4,{controlDetails:'Checks data'}],[7,{controlDetails:'Gated on status ✓'}],
    [8,{controlDetails:'Rejects '+ '界'.repeat(8000)}],[9,{controlDetails:'Ordinary data'}]]);
  const {ids,prefix}=safeguardDetails(rows,10000);
  expect(ids).toEqual([7,4]);
  expect(JSON.parse(prefix.split('=')[1])).toEqual([[7,'Gated on status ✓'],[4,'Checks data']]);
  expect(safeguardDetails(rows,Buffer.byteLength(prefix)-1).ids).toEqual([7]);
  expect(safeguardDetails(rows,0)).toEqual({ids:[],prefix:''});
});

it.each([true,false])('requires seven independent boolean decisions on every generation schema (profile %s)',async governed=>{
  const {scenarioGuides}=require('./scenarioStpaGuides');
  const input=inputs(10);
  const [job]=await scenarioRequests({...input,concise:true,governed,namedLosses:true,numberedHazards:true});
  const [,schemaText,dataText]=job.prompt().split('\n');
  const schema=JSON.parse(schemaText);
  const action=schema.properties.controlActions.items;
  const keys=Object.keys(scenarioGuides);
  expect(keys).toHaveLength(7);
  expect(action.required).toEqual(expect.arrayContaining(keys));
  expect(schema.$defs.decision.properties.applicable.type).toBe('boolean');
  expect(schema.$defs.decision.required).toEqual(['applicable','rationale','findings']);
  expect(JSON.parse(dataText).checklist.requiredDecisionKeysForEveryAction).toEqual(keys);
  if(governed) {
    expect(schema.$defs.finding.required).toEqual(expect.arrayContaining(['significance','significanceBasis','verificationType']));
    expect(schema.$defs.finding.properties.significance.enum).toEqual(['Direct','Related','Mission/Reliability']);
    expect(schema.$defs.finding.properties.verificationType.enum).not.toContain('Needs Review');
  }
});
