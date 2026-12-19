import {TextEncoder,TextDecoder} from 'util';
import {profileExperiment} from './profileExperiment';
import {generateModular} from './moduleGraph';
import {scanPython} from './catalogFirst';
const {withOrganizationPromptContext}=require('../../../server/organizationPromptContext');

beforeAll(()=>{global.TextEncoder=TextEncoder;global.TextDecoder=TextDecoder;});
beforeEach(()=>localStorage.clear());
const save=(text)=>localStorage.setItem('xhandle.organizationProfile',JSON.stringify({enabled:true,
  markdown:'---\norganization: Example\nprofile_version: 1.0\nstatus: approved\n---\n# Engineering Rules\n'+text+'\n# Glossary\nUse simple names.\n'}));

test('explicit context is fixed for the run and raw content is excluded from audit metadata',()=>{
  expect(()=>profileExperiment('on')).toThrow('enabled');
  save('Use units.');
  const on=profileExperiment('on');
  const off=profileExperiment('off');
  const messages=[{role:'user',content:'Classify'}];
  for(const kind of Object.keys(on.report.stages)){
    const sent=withOrganizationPromptContext(messages,on.header(kind));
    expect(sent).toHaveLength(2);
    expect(sent[0].content).toContain('Use units.');
    expect(on.report.stages[kind].sections).toContain('Engineering Rules');
    expect(off.header(kind)).toBe('');
    expect(withOrganizationPromptContext(messages,off.header(kind))).toEqual(messages);
  }
  expect(JSON.stringify(on.report)).not.toContain('Use units.');
  save('Include tolerances.');
  expect(profileExperiment('on').revision).not.toBe(on.revision);
  expect(profileExperiment('off').revision).toBe(off.revision);
  expect(()=>on.header('unsupported')).toThrow();
});

test('comparison arms use the same tasks with distinct cache entries and correct retry headers',async()=>{
  const scan=await scanPython({listFiles:async()=>[{path:'a.py',sha:'one'}],
    readText:async()=>({content:'def read(x):\n    return scale(x)\ndef scale(x):\n    return x*2\n'})},undefined,undefined,true);
  const map=new Map(),cache={get:k=>map.get(k),accept:(k,v)=>map.set(k,v)};
  async function run(mode){
    const profile=profileExperiment(mode),prompts=[];
    const out=await generateModular(scan,{hybrid:true,profile,cache,send:async(p,s,{kind,experimentProfileHeader})=>{
      expect(experimentProfileHeader).toBe(profile.header(kind));
      prompts.push(p);
      const data=JSON.parse(p.split('\n').at(-1));
      if(kind==='module')return prompts.length===1 ? {roles:[]} : {roles:data.map(([id])=>[[id],'Reading','Sample '+id,'Measure'])};
      if(kind==='hierarchy')return {groups:[['Inputs',[1]]],external:[]};
      if(kind==='critique')return {findings:[],fixes:[],explained:[]};
      return {decisions:data.calls.map(([ref,,,,to])=>[ref,'A',to,'service','Measure','Read input'])};
    }});
    expect(out.requests.every(r=>r.profile===profile.report.stages[r.kind])).toBe(true);
    return prompts;
  }
  save('Use units.');
  const control=await run('off');
  expect(control.length).toBeGreaterThan(4);
  expect(await run('on')).toEqual(control);
  expect(await run('on')).toEqual([]);
  save('Name inputs.');
  expect(await run('on')).toEqual(control);
  expect(await run('off')).toEqual([]);
});
