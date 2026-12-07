import {openDB} from 'idb';
import {sha256} from 'hash.js';
import {streamValue,createValueAssembler} from '../code-architecture-transfer/archiveValueStream';
import {openHazardSchema} from './hazardSchema';
import {isChunkedHazardRun} from './hazardRunChunks';
import {sourceTokens} from './hazardCsvTokens';
import {PAGED_HAZARD} from './hazardRowIndex';
import {hazardJsonDigest} from './hazardJson';
import {FAST_HAZARD_VERSION,fastMethod} from './fastHazardSchema';
import {fastHazardSheets,SUMMARY_ASSESSMENT_FIELDS} from './fastHazardRunner';
import {stpaMinimumAssessmentIssues} from './stpaCompletionPolicy';

const containers=new Set(['object','array','string','map','set','binary']);
const metadata=new Set(['id','projectId','repoId','hazardMethod','pipelineVersion','runState','validatedAssessments','totalAssessments','architectureSnapshotHash','functionalModelSnapshotHash']);
const pools=new Set(['contexts','evidence','interfaces','assessments']);
const identityColumns=['Raw Analysis Row ID','Trace ID','Function (From)','Control Action','Function (To)','Guide Phrase','Operational Context ID','Operational Scenario','Operational Mode','Operating Conditions','Context Assumptions'];
const check=signal=>{if(signal?.aborted)throw new DOMException('Partial-result recovery cancelled.','AbortError');};
const fail=message=>{throw Object.assign(new Error(`${message} The original partial results remain saved; no replacement assessments were requested. Restore matching inputs or review the saved analysis before continuing.`),{code:'HAZARD_PARTIAL_RECOVERY_REQUIRED'});};
// Legacy compact records omit undefined properties. Compare JSON values without
// cloning or stringifying the source evidence, while ignoring object key order.
function sameSource(a,b){
  if(a===b)return true;
  if(!a || !b || typeof a!=='object' || typeof b!=='object' || Array.isArray(a)!==Array.isArray(b))return false;
  if(Array.isArray(a))return a.length===b.length && a.every((value,index)=>sameSource(value??null,b[index]??null));
  const keys=Object.keys(a).filter(key=>a[key]!==undefined),other=Object.keys(b).filter(key=>b[key]!==undefined);
  return keys.length===other.length && keys.every(key=>Object.prototype.hasOwnProperty.call(b,key) && sameSource(a[key],b[key]));
}
const fingerprint=root=>root?.payload?.digest || hazardJsonDigest(root);
async function tokenDigest(tokens,signal){const hash=sha256();let count=0;for await(const token of tokens){check(signal);hash.update(JSON.stringify(token)+'\n');if(++count%256===0)await new Promise(resolve=>setTimeout(resolve,0));}return hash.digest('hex');}

export async function legacyPartialRecoveryReference(run,{signal}={}) {
  if(!run || run[PAGED_HAZARD]?.kind==='ordinal')return null;
  const partial=run.pendingAttempt || (run[PAGED_HAZARD]?.pending?run[PAGED_HAZARD].partialMetadata:null);
  const attempt=partial || run;
  if(attempt[PAGED_HAZARD]?.kind==='ordinal' || attempt.runState!=='incomplete' || !(attempt.validatedAssessments>0))return null;
  const db=await openHazardSchema({signal});
  try {
    check(signal);const root=await db.get('hazardAnalysisRuns',run.id);
    if(!root)fail('The saved partial analysis is unavailable.');
    return {id:run.id,attemptId:attempt.id,partial:Boolean(partial),digest:await fingerprint(root)};
  } finally {db.close();}
}

// Assemble one selected entry at a time. Large shared context is hashed as a
// token stream; dictionaries and assessments are staged on disk, never pooled
// into an in-memory copy of the complete legacy artifact.
async function* recoveryValues(tokens,partial,signal) {
  const stack=[];let capture=null,ticks=0;
  const done=()=>{const parent=stack.at(-1);if(parent){if(parent.type==='object'){parent.key=null;parent.expectKey=true;}else parent.count++;}};
  for await(const token of tokens){
    check(signal);const type=token[0],parent=stack.at(-1),container=containers.has(type);
    const isKey=parent?.type==='object' && parent.expectKey;
    const path=parent?[...parent.path,parent.type==='object'?parent.key:parent.count]:[];
    const selected=partial?(path[0]==='pendingAttempt'?path.slice(1):null):path;
    if(!capture && !isKey && type!=='end' && selected){
      const meta=selected.length===1 && metadata.has(selected[0]);
      const context=selected.length===1 && selected[0]==='narrativeReviewContext';
      const pool=selected.length===3 && selected[0]==='narrativeReviewInput' && pools.has(selected[1]) && Number.isSafeInteger(selected[2]);
      const summary=selected.length===3 && selected[0]==='generatedSheets' && selected[1]==='Summary' && Number.isSafeInteger(selected[2]);
      if(meta||context||pool||summary)capture={category:meta?'metadata':context?'context':summary?'summary':selected[1],index:meta?selected[0]:context?0:selected[2],depth:0,bytes:0,assembler:context?null:createValueAssembler(),hash:context?sha256():null};
    }
    let completed;
    if(capture){
      if(capture.hash)capture.hash.update(JSON.stringify(token)+'\n');
      else {capture.bytes+=JSON.stringify(token).length*2;if(capture.bytes>8*1024*1024)fail('A saved recovery entry exceeds the bounded recovery limit.');capture.assembler.add(token);}
      if(container)capture.depth++;else if(type==='end')capture.depth--;
      if(capture.depth===0){completed={category:capture.category,index:capture.index,value:capture.hash?capture.hash.digest('hex'):capture.assembler.finish()};capture=null;}
    }
    if(container)stack.push({type,path:isKey?parent.path:path,isKey,text:'',expectKey:true,count:0});
    else if(type==='text' && parent?.isKey){parent.text+=token[1];if(parent.text.length>8192)fail('Invalid saved field name.');}
    else if(type==='end'){
      const frame=stack.pop();if(!frame)fail('Invalid saved recovery structure.');
      if(frame.isKey){const object=stack.at(-1);object.key=frame.text;object.expectKey=false;}else done();
    }else if(!['text','bytes'].includes(type))done();
    if(completed)yield completed;
    if(++ticks%256===0)await new Promise(resolve=>setTimeout(resolve,0));
  }
  if(stack.length || capture)fail('The saved recovery artifact is truncated.');
}

export async function prepareLegacyPartialRecovery({reference,input,context,sourceAt,signal,onProgress=()=>{}}) {
  if(!reference)return null;
  const sourceDb=await openHazardSchema({signal});let staging;
  const session=crypto.randomUUID();
  const key=(category,index)=>[session,category,index];
  const close=async()=>{
    try {if(staging){await staging.delete('entries',IDBKeyRange.bound([session],[session,[]]));await staging.delete('sessions',session);}}
    finally {staging?.close();sourceDb.close();}
  };
  const verify=async()=>{check(signal);const root=await sourceDb.get('hazardAnalysisRuns',reference.id);if(!root || await fingerprint(root)!==reference.digest)fail('The original partial analysis changed during recovery.');return root;};
  try {
    const root=await verify();
    staging=await openDB('xhandle-hazard-legacy-recovery-v1',2,{upgrade(db){
      if(!db.objectStoreNames.contains('entries'))db.createObjectStore('entries',{keyPath:'key'});
      if(!db.objectStoreNames.contains('sessions'))db.createObjectStore('sessions',{keyPath:'id'}).createIndex('touched','touched');
    }});
    // Interrupted staging is disposable, unlike the authoritative source.
    const expired=await staging.getAllFromIndex('sessions','touched',IDBKeyRange.upperBound(Date.now()-7*24*60*60*1000),32);
    for(const old of expired){await staging.delete('entries',IDBKeyRange.bound([old.id],[old.id,[]]));await staging.delete('sessions',old.id);}
    await staging.put('sessions',{id:session,touched:Date.now()});
    const read=async(category,index)=>(await staging.get('entries',key(category,index)))?.value;
    let summaries=0,assessments=0;
    for await(const entry of recoveryValues(isChunkedHazardRun(root)?sourceTokens(sourceDb,root,{signal}):streamValue(root),reference.partial,signal)){
      await staging.add('entries',{key:key(entry.category,entry.index),value:entry.value});
      if(entry.category==='summary')summaries++;
      if(entry.category==='assessments')assessments++;
      if((summaries+assessments)%100===0)await staging.put('sessions',{id:session,touched:Date.now()});
    }
    await verify();
    const meta={};for(const field of metadata)meta[field]=await read('metadata',field);
    if(meta.id!==reference.attemptId || meta.projectId!==input.projectId || meta.repoId!==input.repoId || fastMethod(meta.hazardMethod)!=='STPA' || meta.pipelineVersion!==FAST_HAZARD_VERSION || meta.runState!=='incomplete')fail('The partial analysis identity or pipeline does not match.');
    if(meta.architectureSnapshotHash!==input.architectureSnapshotHash || (meta.functionalModelSnapshotHash||'')!==(input.functionalModelSnapshotHash||'') || meta.totalAssessments!==input.assessmentPlan.total)fail('The analysis source or scope changed.');
    if(await read('context',0)!==await tokenDigest(streamValue(context),signal))fail('The saved analysis context does not match the current context.');
    if(!Number.isSafeInteger(meta.validatedAssessments) || meta.validatedAssessments<1 || assessments!==meta.validatedAssessments || summaries!==assessments+1)fail('The saved partial rows or their source evidence are incomplete.');
    const headers=await read('summary',0);
    if(!Array.isArray(headers) || new Set(headers).size!==headers.length || identityColumns.some(column=>!headers.includes(column)))fail('The saved partial table has invalid identity columns.');
    const fields=Object.entries(SUMMARY_ASSESSMENT_FIELDS('STPA'));
    for(let index=0;index<assessments;index++){
      check(signal);if(index%100===0)await staging.put('sessions',{id:session,touched:Date.now()});const entry=await read('assessments',index),savedRow=await read('summary',index+1);
      if(!entry?.source || !entry.assessment || !Array.isArray(savedRow) || savedRow.length!==headers.length)fail('A saved partial assessment is damaged.');
      const ordinal=Number(/^HA-([1-9]\d*)$/.exec(entry.source.id)?.[1])-1;
      if(!Number.isSafeInteger(ordinal) || ordinal<0 || ordinal>=input.assessmentPlan.total || entry.assessment.id!==entry.source.id)fail('A saved partial assessment has an invalid identity.');
      const definition=await read('interfaces',entry.source.interfaceRef);
      if(!definition)fail('A saved partial source definition is missing.');
      const {contextRef,evidenceRef,...definitionFields}=definition;
      const sourceFields={...entry.source};delete sourceFields.interfaceRef;
      const savedSource={...definitionFields,...sourceFields,context:await read('contexts',contextRef),evidence:await read('evidence',evidenceRef)};
      const {source,row}=await sourceAt(ordinal);
      if(!sameSource(savedSource,source))fail(`Saved assessment ${source.id} no longer matches its source or analyst inputs.`);
      const cells=Object.fromEntries(headers.map((header,column)=>[header,savedRow[column]]));
      const assessment={...entry.assessment,...Object.fromEntries(fields.filter(([,column])=>headers.includes(column)).map(([field,column])=>[field,cells[column]]))};
      if(assessment.applicable==='No')assessment.classification='Not applicable';
      const expected=fastHazardSheets('STPA',{...input,tableRows:[row]},[assessment]).Summary;
      for(const column of identityColumns)if(cells[column]!==expected[1][expected[0].indexOf(column)])fail(`Saved assessment ${source.id} has conflicting table identity.`);
      if(stpaMinimumAssessmentIssues(assessment,{...source,screenedApplicability:assessment.applicable,screenedRationale:assessment.applicabilityRationale}).length)fail(`Saved assessment ${source.id} is not valid for recovery.`);
      if(await staging.get('entries',key('recovered',ordinal)))fail('The partial analysis contains duplicate assessment identities.');
      await staging.add('entries',{key:key('recovered',ordinal),value:assessment});
      onProgress({message:`Verified ${index+1} of ${assessments} saved partial assessments`,completed:index+1,assessmentTotal:input.assessmentPlan.total});
    }
    await verify();
    return {count:assessments,close,async readBatch(offset,count){
      await verify();await staging.put('sessions',{id:session,touched:Date.now()});const result=new Map();
      for(let index=offset;index<offset+count;index++){check(signal);const value=await read('recovered',index);if(value)result.set(value.id,value);}
      return result;
    }};
  } catch(error) {await close();throw error;}
}
