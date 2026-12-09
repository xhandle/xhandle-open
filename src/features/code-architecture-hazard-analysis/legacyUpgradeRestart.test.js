// Synthetic records produced by shared revision c8eaa412; no customer data.
// Each phase runs in a fresh Jest process, importing only durable records.
import 'fake-indexeddb/auto';
import {webcrypto,createHash} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import fs from 'fs';
import path from 'path';
import {gunzipSync} from 'zlib';
import {getLatestCodeArchitectureHazardRun,getCodeArchitectureHazardRunById} from './codeArchitectureHazardStore';
import {runCodeArchitectureHazardAnalysis} from './codeArchitectureHazardRunner';
import {openBoundedHazardStore} from './boundedHazardStore';
import {fetchLLMResponse} from '../../components/aiAnalysisSTPA';
import {answer} from './fastHazardTestFixtures';
jest.mock('../../components/aiAnalysisSTPA',()=>({fetchLLMResponse:jest.fn()}));
const encode=v=>v instanceof ArrayBuffer?{$binary:Array.from(new Uint8Array(v))}:ArrayBuffer.isView(v)?{$typed:v.constructor.name,data:Array.from(new Uint8Array(v.buffer,v.byteOffset,v.byteLength))}:Array.isArray(v)?v.map(encode):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)])):v;
const decode=v=>v?.$binary?Uint8Array.from(v.$binary).buffer:v?.$typed?new globalThis[v.$typed](Uint8Array.from(v.data).buffer):Array.isArray(v)?v.map(decode):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,decode(x)])):v;
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
async function restore(databases){for(const spec of databases){const opening=indexedDB.open(spec.name,spec.version);opening.onupgradeneeded=()=>{for(const s of spec.stores){const st=opening.result.createObjectStore(s.name,{keyPath:s.keyPath,autoIncrement:s.autoIncrement});for(const i of s.indexes)st.createIndex(i.name,i.keyPath,{unique:i.unique,multiEntry:i.multiEntry});}};const db=await request(opening);for(const s of spec.stores){const tx=db.transaction(s.name,'readwrite'),done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});s.records.forEach((value,i)=>s.keyPath===null?tx.objectStore(s.name).put(decode(value),s.keys[i]):tx.objectStore(s.name).put(decode(value)));await done;}db.close();}}
async function snapshot(){const databases=[];for(const spec of await indexedDB.databases()){const db=await request(indexedDB.open(spec.name)),stores=[];for(const name of db.objectStoreNames){const st=db.transaction(name).objectStore(name);const [records,keys]=await Promise.all([request(st.getAll()),request(st.getAllKeys())]);stores.push({name,keyPath:st.keyPath,autoIncrement:st.autoIncrement,indexes:[...st.indexNames].map(n=>{const i=st.index(n);return {name:n,keyPath:i.keyPath,unique:i.unique,multiEntry:i.multiEntry};}),records:encode(records),keys});}databases.push({name:db.name,version:db.version,stores});db.close();}return databases;}
const hashes=databases=>Object.fromEntries(databases.flatMap(db=>db.stores.flatMap(s=>s.records.map((value,i)=>[JSON.stringify([db.name,s.name,s.keys?.[i]??value[s.keyPath]]),createHash('sha256').update(JSON.stringify(value)).digest('hex')]))));
const options={projectId:'upgrade-partial',repoMeta:{repoId:'synthetic-repo'},cbaRows:[{from:'Controller',action:'Apply torque',to:'Actuator',traceId:'synthetic-trace',fromNodeId:'synthetic-from',toNodeId:'synthetic-to',rowRef:1,hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual'}],operationalContexts:Array.from({length:20},(_,i)=>({id:`synthetic-context-${i}`,scenario:'Synthetic braking',mode:'Automatic',conditions:'Synthetic conditions'}))};
const phase=process.env.STPA_UPGRADE_PHASE;
(phase?test:test.skip)('durable legacy upgrade survives cold process restarts and skips completed assessments',async()=>{
 global.TextEncoder=TextEncoder;global.structuredClone=v=>deserialize(serialize(v));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});
 const folder=process.env.STPA_UPGRADE_OUTPUT;expect(folder).toBeTruthy();
 const fixture=JSON.parse(gunzipSync(fs.readFileSync(path.join(__dirname,'__fixtures__/legacy-partial.json.gz'))));
 const read=name=>JSON.parse(fs.readFileSync(path.join(folder,name+'.json')));
 const write=(name,value)=>fs.writeFileSync(path.join(folder,name+'.json'),JSON.stringify(value));
 await restore(phase==='baseline'?[fixture]:read(phase==='resume'?'baseline-db':'resume-db'));
 const original=hashes([fixture]);
 const unchanged=async()=>{const actual=hashes(await snapshot());for(const [key,value] of Object.entries(original))expect(actual[key]).toBe(value);};
 await unchanged();
 const saved=await getLatestCodeArchitectureHazardRun({projectId:options.projectId},{paged:true});
 expect(saved).toBeTruthy();
 await unchanged();
 if(phase==='baseline'){
  expect(saved.runState).toBe('incomplete');expect(saved.validatedAssessments).toBe(32);expect(saved.analysisScope).toBeUndefined();
  const full=await getCodeArchitectureHazardRunById(saved.id),sheet=full.generatedSheets.Summary;
  write('baseline',{runId:saved.id,completed:32,total:saved.totalAssessments,hashes:original,cells:sheet.slice(1).map(row=>Object.fromEntries(sheet[0].map((h,i)=>[h,row[i]])))});write('baseline-db',await snapshot());return;
 }
 const baseline=read('baseline');
 // A real architecture reload retains its persisted edge identity.
 options.cbaRows[0].edgeId=baseline.cells[0]['Control Edge ID'];
 const prior=phase==='resume'?baseline:read('resume');
 const calls=[];
 fetchLLMResponse.mockImplementation(async(prompt,_a,_b,_c,settings={})=>{
  if(settings.workflow==='hazard-semantic-review')return JSON.parse(prompt.split('\nAssessments: ')[1]).map(e=>({id:e.source.id,issues:[]}));
  const rows=JSON.parse(prompt.split('\nRows: ')[1]);calls.push({workflow:settings.workflow,ids:rows.map(r=>r.id)});
  if(settings.workflow==='hazard-applicability-screen')return rows.map(({id})=>({id,applicable:'Yes',rationale:'Synthetic action applicability.'}));
  return rows.map(({id})=>answer('STPA',id));
 });
 let before=[];
 if(phase==='finish'){const st=await openBoundedHazardStore();try{before=await st.readPage(prior.runId,0,prior.completed);}finally{st.close();}}
 const controller=new AbortController();let result,failure;
 try{result=await runCodeArchitectureHazardAnalysis({...options,previousRun:saved,signal:controller.signal,boundedPipeline:{batchSize:8},setProgress:p=>{if(phase==='resume'&&p.message?.startsWith('Saved ')&&p.completed>baseline.completed)controller.abort();}});}catch(error){failure=error;}
 if(phase==='resume')expect(failure?.name).toBe('AbortError');else{if(failure)throw failure;expect(result.runState).toBe('complete');}
 const current=await getLatestCodeArchitectureHazardRun({projectId:options.projectId},{paged:true});
 const st=await openBoundedHazardStore();let rows;try{rows=await st.readPage(current.id,0,current.validatedAssessments);}finally{st.close();}
 for(let i=0;i<baseline.cells.length;i++)expect(rows[i].cells).toMatchObject(baseline.cells[i]);
 const ids=calls.filter(c=>c.workflow==='hazard-row-generation').flatMap(c=>c.ids);
 expect(ids.length).toBeGreaterThan(0);for(const id of ids)expect(Number(id.slice(3))).toBeGreaterThan(prior.completed);
 expect(new Set(ids).size).toBe(ids.length);expect(new Set(rows.map(r=>r.id)).size).toBe(rows.length);
 if(phase==='finish'){expect(current.id).toBe(prior.runId);expect(rows.slice(0,before.length)).toEqual(before);expect(current.validatedAssessments).toBe(current.totalAssessments);}
 else expect(current.validatedAssessments).toBeGreaterThan(32);
 await unchanged();
 write(phase,{runId:current.id,originalRunId:baseline.runId,completed:current.validatedAssessments,total:current.totalAssessments,originalRecordsUnchanged:true,generatedIds:ids,previouslyCompletedReassessed:false,priorCompleted:prior.completed,stableRunIdAcrossSecondRestart:phase==='finish'});
 write(phase+'-db',await snapshot());
 console.log('COLD_RESTART_REUSE',JSON.stringify({phase,completed:current.validatedAssessments,total:current.totalAssessments,generated:ids.length,priorCompleted:prior.completed}));
},60000);
