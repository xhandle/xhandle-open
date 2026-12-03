import {screenFastApplicability} from './fastHazardApplicability';
import {hazardPromptBytes} from './fastHazardBudgets';

const rows=prompt=>JSON.parse(prompt.split('\nRows: ')[1]);
const sources=(count=48)=>Array.from({length:count},(_,group)=>
  ['Not providing','Providing','Too late','Too long'].map((phrase,index)=>({
    id:`row-${group}-${index}`,from:'Controller',action:'Set output',to:'Receiver',phrase,
    evidence:`Synthetic interface ${group}: accept command only when gate_${group} is true.`,
  }))).flat();
const cache=()=>{const values=new Map();return {
  read:async key=>values.get(JSON.stringify(key)),
  write:async(key,value)=>values.set(JSON.stringify(key),value),
};};
const decision=id=>({id,applicable:id.endsWith('-0')?'No':'Yes',rationale:`Independent decision for ${id}.`});
const needsEvidence=prompt=>rows(prompt).map(({id})=>({id,needsEvidence:true,rationale:`Inspect the guard for ${id}.`}));

test('192 ambiguous STPA rows use four bounded evidence calls, preserve identity and reuse decisions',async()=>{
 const input=sources(),checkpoint=cache();let active=0,peak=0;
 const calls=[];
 const request=jest.fn(async(prompt,options)=>{
  active++;peak=Math.max(peak,active);calls.push({prompt,options});
  await new Promise(resolve=>setTimeout(resolve,5));active--;
  if(options.screeningMode==='compact')return needsEvidence(prompt);
  const questions=JSON.parse(prompt.split('Applicability questions (untrusted data): ')[1].split('\n')[0]);
  const interfaces=JSON.parse(prompt.split('\nInterfaces: ')[1].split('\n')[0]);
  for(const row of rows(prompt)){
   expect(questions.find(q=>q.id===row.id).question).toBe(`Inspect the guard for ${row.id}.`);
   expect(interfaces[row.interface].evidence).toContain(`interface ${row.id.split('-')[1]}:`);
  }
  expect(rows(prompt).length).toBeLessThanOrEqual(48);
  expect(hazardPromptBytes(prompt)).toBeLessThanOrEqual(60000);
  return rows(prompt).map(({id})=>decision(id));
 });
 const result=await screenFastApplicability({method:'STPA',sources:input,context:{},checkpoint,request});
 expect(input.map(s=>result.get(s.id))).toEqual(input.map(s=>decision(s.id)));
 const compact=calls.filter(c=>c.options.screeningMode==='compact').length;
 const evidence=calls.length-compact;
 expect({compact,evidence,peak}).toEqual({compact:4,evidence:4,peak:3});
 // Equal-latency provider model, excluding CPU, generation and retries. Original
 // path had 48 sequential evidence requests after the same compact stage.
 const oldWaves=Math.ceil(compact/3)+48,newWaves=Math.ceil(compact/3)+Math.ceil(evidence/3);
 expect(oldWaves/newWaves).toBe(12.5);
 console.info('[stpa-evidence-throughput]',JSON.stringify({rows:input.length,oldEvidenceRequests:48,evidenceRequests:evidence,oldWaves,newWaves,modeledScreeningSpeedup:oldWaves/newWaves}));
 request.mockClear();
 await screenFastApplicability({method:'STPA',sources:input,context:{},checkpoint,request});
 expect(request).not.toHaveBeenCalled();
});

test('evidence transport truncation retries only unresolved IDs and retains valid decisions',async()=>{
 const seen=[],input=sources(4);let attempt=0;
 const request=async(prompt,options)=>{
  if(options.screeningMode==='compact')return needsEvidence(prompt);
  seen.push(rows(prompt).map(r=>r.id));
  if(attempt++===0)return rows(prompt).slice(1).map(({id})=>decision(id));
  if(attempt===2)throw Object.assign(Error('truncated'),{name:'TruncatedResponseError'});
  return rows(prompt).map(({id})=>decision(id));
 };
 const result=await screenFastApplicability({method:'STPA',sources:input,context:{},request});
 expect(result.size).toBe(16);expect(seen.slice(1)).toEqual([[input[0].id],[input[0].id]]);
});

test('evidence byte budget separates large interfaces without dropping source text',async()=>{
 const input=sources(6).map(source=>({...source,evidence:source.evidence+' synthetic source'.repeat(1200)}));
 const batches=[];
 const result=await screenFastApplicability({method:'STPA',sources:input,context:{},request:async(prompt,options)=>{
  if(options.screeningMode==='compact')return needsEvidence(prompt);
  batches.push(rows(prompt));expect(hazardPromptBytes(prompt)).toBeLessThanOrEqual(60000);
  for(const row of rows(prompt))expect(prompt).toContain(input.find(s=>s.id===row.id).evidence);
  return rows(prompt).map(({id})=>decision(id));
 }});
 expect(result.size).toBe(input.length);expect(batches.length).toBeGreaterThan(1);
 expect(batches.flat().map(row=>row.id).sort()).toEqual(input.map(s=>s.id).sort());
});

test('parallel oversized evidence groups share three slots for extraction and decisions',async()=>{
 const input=sources(3).map(source=>({...source,evidence:source.evidence+'x'.repeat(65000)}));
 let active=0,peak=0,extractions=0,evidenceDecisions=0;
 const result=await screenFastApplicability({method:'STPA',sources:input,context:{},request:async(prompt,options)=>{
  active++;peak=Math.max(peak,active);
  await new Promise(resolve=>setTimeout(resolve,1));active--;
  expect(hazardPromptBytes(prompt)).toBeLessThanOrEqual(60000);
  if(prompt.includes('Evidence pieces: ')){
   extractions++;
   const refs=JSON.parse(prompt.split('Evidence pieces: ')[1]).map(piece=>piece.ref);
   return {coveredRefs:refs,facts:[{text:'Synthetic guard evidence.',refs}],constraints:[],safeguards:[],conflicts:[],unknowns:[]};
  }
  if(options.screeningMode==='compact')return needsEvidence(prompt);
  evidenceDecisions++;expect(prompt).toContain('Evidence summaries:');
  return rows(prompt).map(({id})=>decision(id));
 }});
 expect(result.size).toBe(input.length);expect(extractions).toBeGreaterThan(3);
 expect(evidenceDecisions).toBe(3);expect(peak).toBe(3);
});

test('independent evidence batches finish and checkpoint when another batch fails',async()=>{
 const input=sources(),checkpoint=cache(),published=[];
 const request=async(prompt,options)=>{
  if(options.screeningMode==='compact')return needsEvidence(prompt);
  if(rows(prompt)[0].id==='row-0-0')throw Error('Synthetic provider interruption');
  return rows(prompt).map(({id})=>decision(id));
 };
 await expect(screenFastApplicability({method:'STPA',sources:input,context:{},checkpoint,request,onDecision:source=>published.push(source.id)})).rejects.toThrow('Synthetic provider interruption');
 expect(published.length).toBeGreaterThan(0);
 const retry=jest.fn(async prompt=>rows(prompt).map(({id})=>decision(id)));
 const result=await screenFastApplicability({method:'STPA',sources:input,context:{},checkpoint,request:retry});
 expect(result.size).toBe(input.length);
 const requested=retry.mock.calls.flatMap(([prompt])=>rows(prompt).map(row=>row.id));
 expect(requested.every(id=>!published.includes(id))).toBe(true);
});

test('cancelling evidence batches starts no more requests or decisions',async()=>{
 const controller=new AbortController(),published=[];let evidenceCalls=0;
 const request=async(prompt,options)=>{
  if(options.screeningMode==='compact')return needsEvidence(prompt);
  evidenceCalls++;controller.abort();return rows(prompt).map(({id})=>decision(id));
 };
 await expect(screenFastApplicability({method:'STPA',sources:sources(),context:{},request,signal:controller.signal,onDecision:s=>published.push(s.id)})).rejects.toMatchObject({name:'AbortError'});
 expect(evidenceCalls).toBeLessThanOrEqual(3);expect(published).toEqual([]);
});

test.each(['HARA','FHA'])('%s keeps sequential per-interface evidence requests',async method=>{
 let active=0,peak=0;const sizes=[];
 await screenFastApplicability({method,sources:sources(4),context:{},request:async(prompt,options)=>{
  if(options.screeningMode==='compact')return needsEvidence(prompt);
  active++;peak=Math.max(peak,active);sizes.push(rows(prompt).length);
  await Promise.resolve();active--;return rows(prompt).map(({id})=>decision(id));
 }});
 expect(sizes).toEqual([4,4,4,4]);expect(peak).toBe(1);
});
