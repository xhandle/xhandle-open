import 'fake-indexeddb/auto';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import fs from 'fs';
import {gzipSync} from 'zlib';
import {restoreFunctionalCsvSnapshot,buildFunctionalModelRows} from '../code-architecture-context/functionalModel';
import {openCbaIndexedDB,writeCbaRowsToIndexedDB,readFirstArchitectureHazardSource,XHANDLE_IDB_CBA_STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {writeRecord,rawRecord} from '../code-architecture-storage/chunkedRecord';
import {prepareProjectHazardSources,projectHazardScopeId} from './projectHazardScope';
import {runCodeArchitectureHazardAnalysis} from './codeArchitectureHazardRunner';
import {getLatestCodeArchitectureHazardRun} from './codeArchitectureHazardStore';
import {codeSourceProvenance} from '../code-architecture-context/codeSourceIdentity';
import {fetchLLMResponse} from '../../components/aiAnalysisSTPA';
import {answer} from './fastHazardTestFixtures';
jest.mock('../../components/aiAnalysisSTPA',()=>({fetchLLMResponse:jest.fn()}));
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const encode=v=>v instanceof ArrayBuffer?{$binary:Array.from(new Uint8Array(v))}:ArrayBuffer.isView(v)?{$typed:v.constructor.name,data:Array.from(new Uint8Array(v.buffer,v.byteOffset,v.byteLength))}:Array.isArray(v)?v.map(encode):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)])):v;
test('export a synthetic v26 multi-CSCI run interrupted at 96 percent',async()=>{
 global.TextEncoder=TextEncoder;global.structuredClone=v=>deserialize(serialize(v));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});
 const allocation=i=>({subsystem:'Synthetic subsystem',csci:`Component ${i}`,csc:'Controller'}),components=[0,160,320,480];
 const source={id:'synthetic/source',repoId:'synthetic/source',owner:'synthetic',repo:'source',branch:'main'};
 const project={id:'synthetic-capacity',name:'Synthetic CSCI capacity',repos:[source],activeRepoId:source.id};
 const scope='cba:synthetic-capacity:synthetic/source';
 let rows=restoreFunctionalCsvSnapshot(Array.from({length:128000},(_,i)=>({traceId:`synthetic-${i}`,rowRef:i+1,from:`Producer ${i}`,to:`Consumer ${i}`,action:'Publish',fromArchitecture:allocation(i%640),toArchitecture:allocation((i+1)%640),hazardAnalysisEligibility:'Include',functionalCsvSnapshot:{version:1,kind:'interaction'}})));
 const db=await openCbaIndexedDB();const timer=setInterval(()=>{db._rawDatabase.transactions=db._rawDatabase.transactions.filter(tx=>tx._state!=='finished');},20);
 let record;try{expect(await writeCbaRowsToIndexedDB(scope,rows)).toBe(true);record=await rawRecord(db,XHANDLE_IDB_CBA_STORE,scope);}finally{clearInterval(timer);db.close();}
 console.log('V26 source persisted');
 const selectedKeys=components.map(i=>JSON.stringify(['synthetic/source',JSON.stringify(['Synthetic subsystem',`Component ${i}`])]));
 const repoMeta={...codeSourceProvenance(source),owner:source.owner,repo:source.repo,repoName:source.repoName,repoUrl:source.repoUrl,repoPath:source.repoPath,branch:source.branch,commitSha:source.commitSha,analysisContext:source.analysisContext,repoId:source.repoId,operationalContext:'',contextSources:null};
 rows=null;
 const selected=await readFirstArchitectureHazardSource([scope],{selectedKeys:new Set(components.map(i=>JSON.stringify(['Synthetic subsystem',`Component ${i}`])))});
 const model=await prepareProjectHazardSources([{...selected,id:source.id,label:source.repoId,repoMeta}],{selectedKeys:new Set(selectedKeys)});
 expect(model.rows).toHaveLength(1600);
 const contexts=[{id:'normal',scenario:'Synthetic normal operation',mode:'Automatic'},{id:'degraded',scenario:'Synthetic degraded operation',mode:'Manual'}];
 fetchLLMResponse.mockImplementation(async(prompt,_a,_b,_c,settings={})=>{
  if(settings.workflow==='hazard-semantic-review')return JSON.parse(prompt.split('\nAssessments: ')[1]).map(e=>({id:e.source.id,issues:[]}));
  const input=JSON.parse(prompt.split('\nRows: ')[1]);
  if(settings.workflow==='hazard-applicability-screen')return input.map(({id})=>({id,applicable:'Yes',rationale:'Synthetic action applicability.'}));
  return input.map(({id})=>answer('STPA',id,'Publish'));
 });
 const controller=new AbortController();let progress,error;
 try{await runCodeArchitectureHazardAnalysis({projectId:project.id,cbaRows:model.rows,method:'STPA-Textbook',operationalContexts:contexts,selectedOperationalContextId:'normal',repoMeta:{...model.context,repoId:projectHazardScopeId('selected',selectedKeys),repoName:project.name,analysisScope:{version:1,mode:'selected',csciKeys:[...selectedKeys].sort(),sources:model.sources,relationshipCount:model.rows.length}},signal:controller.signal,setProgress:p=>{if(p.message?.startsWith('Saved ')){progress=p;if(p.step>=96)controller.abort();}}});}catch(e){error=e;}
 expect(error?.name).toBe('AbortError');expect(progress.step).toBe(96);
 const run=await getLatestCodeArchitectureHazardRun({projectId:project.id},{paged:true});expect(run.analysisScope.csciKeys).toHaveLength(4);expect(run.selectedOperationalContextId).toBe('normal');expect(run.operationalContexts).toHaveLength(2);
 localStorage.setItem('xhandle.codeArchitectureProjects',JSON.stringify([project]));localStorage.setItem('xhandle.activeCodeArchitectureProjectId',project.id);localStorage.setItem('xhandle.sidebarCodeArchitectureProjectsOpen','true');localStorage.setItem('xhandle.sidebarLocked','true');localStorage.setItem('xhandle.lastNonCopilotSection','code-architecture');localStorage.setItem(scope+':architecture-abstraction','functional');
 // No new-version selection cache: recovery must use the old run metadata.
 const databases=[];
 for(const spec of await indexedDB.databases()){const database=await request(indexedDB.open(spec.name)),stores=[];for(const name of database.objectStoreNames){const st=database.transaction(name).objectStore(name);const [records,keys]=await Promise.all([request(st.getAll()),request(st.getAllKeys())]);stores.push({name,keyPath:st.keyPath,autoIncrement:st.autoIncrement,indexes:[...st.indexNames].map(n=>{const i=st.index(n);return {name:n,keyPath:i.keyPath,unique:i.unique,multiEntry:i.multiEntry};}),records:encode(records),keys});}databases.push({name:database.name,version:database.version,stores});database.close();}
 const fixture={provenance:{sharedCommit:'1bcae85f2736aad1c74bff7e3f8be0dce509b6c0',version:'0.2.26'},databases,localStorage:Object.fromEntries(Object.keys(localStorage).map(k=>[k,localStorage.getItem(k)])),expected:{root:record.root,runId:run.id,selectedKeys,contexts,contextId:'normal',committed:run.validatedAssessments,total:run.totalAssessments}};
 const output=process.env.CSCI_V26_OUTPUT || '/private/tmp/csci-v26-profile.json.gz';
 const header={...fixture,format:'csci-profile-batches-v1',databases:databases.map(db=>({...db,stores:db.stores.map(({records,keys,...schema})=>schema)}))};
 fs.writeFileSync(output,gzipSync(JSON.stringify(header)+'\n'));
 for(const database of databases)for(const store of database.stores)for(let offset=0;offset<store.records.length;offset+=128){
  const batch={name:database.name,store:store.name,keyPath:store.keyPath,records:store.records.slice(offset,offset+128),keys:store.keys?.slice(offset,offset+128)};
  fs.appendFileSync(output,gzipSync(JSON.stringify(batch)+'\n'));
 }
 console.log('V26_FIXTURE',JSON.stringify(fixture.expected));
},1800000);
