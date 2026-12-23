import 'fake-indexeddb/auto';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord,readRecord} from '../code-architecture-storage/chunkedRecord';
import {runAutomaticArchitectureUpdate} from './automaticArchitectureUpdate';
import {activeSourceRevision} from './sourceVersions';
import {readGitHubSnapshotFile} from '../code-architecture-context/codeSourceAcquisition';
import {requestFunctionalFileImpact,generateFunctionalDecompositionFromGitHub} from '../../components/generateFunctionalDecompositionFromGitHub';
jest.mock('../../components/generateFunctionalDecompositionFromGitHub',()=>({requestFunctionalFileImpact:jest.fn(),generateFunctionalDecompositionFromGitHub:jest.fn()}));
jest.mock('../code-architecture-context/codeSourceAcquisition',()=>({...jest.requireActual('../code-architecture-context/codeSourceAcquisition'),readGitHubSnapshotFile:jest.fn()}));
global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
global.TextEncoder=require('util').TextEncoder;
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
const repo={owner:'example',repo:'control',branch:'main'},targetSha='b'.repeat(40),baselineSha='a'.repeat(40);
const answer=JSON.stringify({classification:'plain_text',impact:'none',reason:'The complete file is a short non-executable note.'});
async function fixture(scope){
 const db=await openCbaIndexedDB();const rows=[{traceId:'synthetic-stable',from:'Dispatch',fromFile:'logic.py',to:'Publish',toFile:'logic.py',action:'Publish'}];
 await putRawRecord(db,STORE,scope+':run',{sourceFileTypes:['.py','(no extension)']});
 await putRawRecord(db,STORE,scope,rows);await putRawRecord(db,STORE,scope+':metadata',{commitSha:baselineSha});
 const observation={id:1,source:scope,generation:0,total:1,baselineSha,targetSha};
 return {db,rows,options:{scope,repo,observation,openObservations:async()=>({get:async()=>[{kind:'added',path:'UntypedNote'}],close(){}})}};
}
beforeEach(()=>{readGitHubSnapshotFile.mockResolvedValue({content:'Example note\n'});requestFunctionalFileImpact.mockResolvedValue(answer);});
test('real automatic staging and publication accept an extensionless prose addition without a Markdown table',async()=>{
 const {db,rows,options}=await fixture('cba:synthetic:unknown-success');
 try{
  const result=await runAutomaticArchitectureUpdate(options);
  expect(generateFunctionalDecompositionFromGitHub).not.toHaveBeenCalled();expect(requestFunctionalFileImpact).toHaveBeenCalledTimes(1);
  expect(result.counts).toMatchObject({new:0,modified:0,removed:0,unchangedFiles:1});
  expect(await readRecord(db,STORE,options.scope)).toEqual(rows);
  expect((await activeSourceRevision(options.scope)).commitSha).toBe(targetSha);
  expect((await readRecord(db,STORE,options.scope+':metadata')).assuranceUpdate.impactAssessment).toMatchObject({classification:'plain_text',targetSha});
 }finally{db.close();}
});
test('an invalid assessment keeps the baseline and rows intact, then a retry can complete',async()=>{
 const {db,rows,options}=await fixture('cba:synthetic:unknown-retry');
 try{
  requestFunctionalFileImpact.mockResolvedValueOnce('No table can be produced.');
  await expect(runAutomaticArchitectureUpdate(options)).rejects.toMatchObject({code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED'});
  expect((await activeSourceRevision(options.scope)).commitSha).toBe(baselineSha);expect(await readRecord(db,STORE,options.scope)).toEqual(rows);
  await runAutomaticArchitectureUpdate(options);expect((await activeSourceRevision(options.scope)).commitSha).toBe(targetSha);
 }finally{db.close();}
});

test('a failed scoped extraction resumes its saved checkpoint when retried',async()=>{
 const {analyzeWithProvider}=require('./incrementalSource');
 const scope='cba:synthetic:resume',path='logic.cpp',storageKey=scope+':assurance:analysis:'+JSON.stringify([targetSha,path]);
 const checkpointKey='functional-decomposition-checkpoint:'+storageKey+':synthetic';
 generateFunctionalDecompositionFromGitHub.mockImplementationOnce(async()=>{
  const db=await openCbaIndexedDB();try{await putRawRecord(db,STORE,checkpointKey,{scope:storageKey,phase:'extraction',rows:[],completedPaths:[],totalFiles:1,failedFiles:[{path,message:'Invalid table'}],updatedAt:new Date().toISOString()});}finally{db.close();}
  throw Object.assign(new Error('Retry incomplete analysis'),{code:'SOURCE_ANALYSIS_INCOMPLETE',checkpointKey});
 }).mockResolvedValueOnce({rows:[],metadata:{commitSha:targetSha,sourceAnalysis:{manifestKey:'synthetic-manifest'}}});
 const args={scope,repo,change:{path,kind:'added'},observation:{baselineSha,targetSha},baseRows:[]};
 await expect(analyzeWithProvider(args)).rejects.toThrow('Retry automatic update');
 await expect(analyzeWithProvider(args)).resolves.toMatchObject({rows:[],manifestKey:'synthetic-manifest'});
 expect(generateFunctionalDecompositionFromGitHub.mock.calls[1][3]).toMatchObject({resumeCheckpointKey:checkpointKey,repoConfig:{branch:targetSha}});
});

test('an approved note remains automatic after other files update and the model would return a cautious verdict',async()=>{
 const {db,rows,options}=await fixture('cba:synthetic:prose-continuation');
 try{
  await runAutomaticArchitectureUpdate(options);
  const approvedKey=options.scope+':assurance:approved-impact:'+JSON.stringify('UntypedNote');
  expect((await readRecord(db,STORE,approvedKey)).classification).toBe('plain_text');
  const readme={...options,observation:{...options.observation,id:2,generation:4,baselineSha:targetSha,targetSha:'c'.repeat(40)},openObservations:async()=>({get:async()=>[{kind:'modified',path:'README.md'}],close(){}})};
  const skipped=await runAutomaticArchitectureUpdate(readme);
  expect(skipped.plan.exclusions).toContainEqual({path:'README.md',reason:'markdown'});
  const notes={...options,observation:{...options.observation,id:3,generation:skipped.revision.sequence,baselineSha:'c'.repeat(40),targetSha:'d'.repeat(40)},openObservations:async()=>({get:async()=>[{kind:'modified',path:'UntypedNote',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'}],close(){}})};
  readGitHubSnapshotFile.mockImplementation(async({ref})=>({content:ref==='c'.repeat(40)?'Example note\n':'Example\nExample 2\nExample 3\n'}));
  requestFunctionalFileImpact.mockResolvedValue(JSON.stringify({classification:'unknown',impact:'possible',reason:'Unspecified possible runtime use'}));
  const result=await runAutomaticArchitectureUpdate(notes);
  expect(requestFunctionalFileImpact).toHaveBeenCalledTimes(2);expect(generateFunctionalDecompositionFromGitHub).not.toHaveBeenCalled();
  expect(result.counts.unchangedFiles).toBe(1);expect(await readRecord(db,STORE,options.scope)).toEqual(rows);
  expect((await activeSourceRevision(options.scope)).commitSha).toBe('d'.repeat(40));
  expect((await readRecord(db,STORE,approvedKey)).method).toBe('approved-prose-continuation-v1');
 }finally{db.close();}
});

test('a pre-index approved assessment in live metadata can be reused for a modified note',async()=>{
 const {db,options}=await fixture('cba:synthetic:legacy-prose');
 try{
  await runAutomaticArchitectureUpdate(options);
  await putRawRecord(db,STORE,options.scope+':assurance:approved-impact:'+JSON.stringify('UntypedNote'),null);
  readGitHubSnapshotFile.mockImplementation(async({ref})=>({content:ref===targetSha?'Example note\n':'Example 2\n'}));
  const next={...options,observation:{...options.observation,id:2,generation:4,baselineSha:targetSha,targetSha:'c'.repeat(40)},openObservations:async()=>({get:async()=>[{kind:'modified',path:'UntypedNote',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'}],close(){}})};
  await runAutomaticArchitectureUpdate(next);
  expect(requestFunctionalFileImpact).toHaveBeenCalledTimes(2);
  expect((await activeSourceRevision(options.scope)).commitSha).toBe('c'.repeat(40));
 }finally{db.close();}
});

test('deleting a note invalidates its reusable prose approval',async()=>{
 const {db,options}=await fixture('cba:synthetic:prose-deletion');
 try{
  await runAutomaticArchitectureUpdate(options);
  const deleted={...options,observation:{...options.observation,id:2,generation:4,baselineSha:targetSha,targetSha:'c'.repeat(40)},openObservations:async()=>({get:async()=>[{kind:'deleted',path:'UntypedNote'}],close(){}})};
  await runAutomaticArchitectureUpdate(deleted);
  expect(await readRecord(db,STORE,options.scope+':assurance:approved-impact:'+JSON.stringify('UntypedNote'))).toBeUndefined();
 }finally{db.close();}
});

test('a staged assessment becomes reusable only after its file update is published',async()=>{
 const {stageSourceChange}=require('./incrementalSource');
 const {db,options}=await fixture('cba:synthetic:prose-unapproved'),controller=new AbortController();
 try{
  await expect(runAutomaticArchitectureUpdate({...options,signal:controller.signal,stage:async args=>{
   const proposal=await stageSourceChange(args);controller.abort();return proposal;
  }})).rejects.toMatchObject({name:'AbortError'});
  expect(await readRecord(db,STORE,options.scope+':assurance:approved-impact:'+JSON.stringify('UntypedNote'))).toBeUndefined();
  expect((await activeSourceRevision(options.scope)).commitSha).toBe(baselineSha);
 }finally{db.close();}
});

test('all-rejected extraction cannot silently erase saved architecture',async()=>{
 const {analyzeWithProvider}=require('./incrementalSource');
 generateFunctionalDecompositionFromGitHub.mockResolvedValueOnce({rows:[],metadata:{commitSha:targetSha,grounding:{accepted:0,rejected:2},sourceAnalysis:{manifestKey:'synthetic-rejected'}}});
 await expect(analyzeWithProvider({scope:'cba:synthetic:rejected-grounding',repo,change:{path:'iterator.js',kind:'modified'},observation:{baselineSha,targetSha},baseRows:[]})).rejects.toMatchObject({code:'ARCHITECTURE_GROUNDING_REVIEW_REQUIRED'});
});

const diagnostic={path:'scripts/diagnostics/build-example-fixture.cjs',kind:'added',afterMode:'100644',afterEntryKind:'file'};
test('development diagnostic paths are excluded without AI screening or extraction',async()=>{
 const {db,rows,options}=await fixture('cba:synthetic:isolated-builders');
 const changes=[diagnostic,{...diagnostic,kind:'modified',path:'scripts/diagnostics/fixtures/example.js'}];
 try{
  const result=await runAutomaticArchitectureUpdate({...options,observation:{...options.observation,total:2},
    openObservations:async()=>({get:async()=>changes,close(){}})});
  expect(result).toMatchObject({files:0,plan:{excludedNonProduction:2},revision:{commitSha:targetSha}});
  expect(generateFunctionalDecompositionFromGitHub).not.toHaveBeenCalled();
  expect(requestFunctionalFileImpact).not.toHaveBeenCalled();
  expect(readGitHubSnapshotFile).not.toHaveBeenCalled();
  expect(await readRecord(db,STORE,options.scope)).toEqual(rows);
 }finally{db.close();}
});

test.each([{referenced:true},{impacted:true},{kind:'modified'},{afterEntryKind:'symlink'},{path:'src/diagnostics/example.js'}])('diagnostic screening excludes %p',override=>{
 const {diagnosticCandidate}=require('./diagnosticSourceImpact');
 expect(diagnosticCandidate({...diagnostic,referenced:false,...override})).toBe(false);
});

test('automatic update accounts for presentation CSS and preserves the existing architecture',async()=>{
 const {db,rows,options}=await fixture('cba:synthetic:presentation');
 readGitHubSnapshotFile.mockImplementation(async({ref})=>({content:ref===baselineSha?'.panel {display:block}':'.panel {display:grid; gap:12px}'}));
 const change={kind:'modified',path:'src/panel.css',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'};
 try{
  const result=await runAutomaticArchitectureUpdate({...options,openObservations:async()=>({get:async()=>[change],close(){}})});
  expect(result.counts).toMatchObject({new:0,removed:0,unchangedFiles:1});
  expect(await readRecord(db,STORE,options.scope)).toEqual(rows);
  expect((await activeSourceRevision(options.scope)).commitSha).toBe(targetSha);
  expect((await readRecord(db,STORE,options.scope+':metadata')).assuranceUpdate.impactAssessment).toMatchObject({classification:'presentation',method:'css-presentation-v1'});
  expect(generateFunctionalDecompositionFromGitHub).not.toHaveBeenCalled();expect(requestFunctionalFileImpact).not.toHaveBeenCalled();
 }finally{db.close();}
});
