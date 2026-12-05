import 'fake-indexeddb/auto';
import {IDBFactory} from 'fake-indexeddb';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {deriveBoundedSoftwareRequirements,openBoundedArtifactStore,latestBoundedArtifact} from './boundedSoftwareRequirements';
import {ARTIFACT_KINDS} from './artifactDefinitions';
const headers=['Trace ID','Raw Analysis Row ID','Guide Phrase Applicable','Safety Significant','Software Safety Requirement','Function (From)','Control Action','Function (To)','Operational Context ID'];
let passes,fault;
const source=revision=>({id:'synthetic-hazards',runState:'complete',hazardMethod:'STPA-Textbook',architectureSnapshotHash:'synthetic-source',functionalModelSnapshotHash:'synthetic-functional',__xhandlePagedHazard:{kind:'ordinal',revision},async *readSummaryBatches(){passes++;for(let offset=0;offset<600;offset+=256){if(fault&&passes===2&&offset===256)throw Error('Synthetic interrupted source read');yield {headers,offset,rows:Array.from({length:Math.min(256,600-offset)},(_,i)=>{const ordinal=offset+i;return ['synthetic-trace-'+Math.floor(ordinal/7),'HA-'+(ordinal+1),(ordinal+1)%3?'Yes':'No',(ordinal+1)%3?'Yes':'No','The software shall reject expired commands.','Synthetic controller','Command','Synthetic consumer','scenario'];})};}}});
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
beforeEach(()=>{global.indexedDB=new IDBFactory();passes=0;fault=false;localStorage.clear();global.fetch=jest.fn(async()=>({ok:true,json:async()=>({answer:JSON.stringify({requirements:[{requirementText:'The software shall reject a command with an expired validity interval.'}]})})}));});
test('actual software derivation streams safety rows, preserves stable references and edits, and resumes without replacing the completed head early',async()=>{
 const args={projectId:'synthetic-project',repoId:'synthetic-repo',cbaRows:[{traceId:'synthetic-functional',from:'Controller',action:'Command',to:'Consumer'}]};
 const complete=await deriveBoundedSoftwareRequirements({...args,hazardAnalysis:source('v1')});expect(complete.committed).toBe(401);expect(complete.metadata.derivationReport).toMatchObject({hazardRows:600,importedSafetyRows:400,excludedSafetyRows:200});
 let store=await openBoundedArtifactStore();const edited=(await store.readPage(complete.id,257,1))[0];await store.editCells(complete.id,257,{requirementText:'The software shall preserve the synthetic analyst requirement.'},{expectedRevision:0});store.close();
 passes=0;fault=true;await expect(deriveBoundedSoftwareRequirements({...args,hazardAnalysis:source('v2')})).rejects.toThrow('Synthetic interrupted');expect((await latestBoundedArtifact(ARTIFACT_KINDS.SOFTWARE,args.projectId,args.repoId)).id).toBe(complete.id);
 const calls=global.fetch.mock.calls.length;fault=false;const resumed=await deriveBoundedSoftwareRequirements({...args,hazardAnalysis:source('v2')});expect(global.fetch).toHaveBeenCalledTimes(calls);expect(resumed.committed).toBe(401);
 store=await openBoundedArtifactStore();let count=0,analyst=0;for await(const page of store.pages(resumed.id)){expect(page.rows.length).toBeLessThanOrEqual(256);for(const row of page.rows){expect(row.id).toBe('AR-'+(++count));if(row.cells.source==='hazard-derived'){expect(row.cells.id).toBe('SWR-SAFE-'+String(row.cells.hazardRowIndex+1).padStart(3,'0'));expect(row.cells.hazardSummaryRef).toBe('HZ-'+String(row.cells.hazardRowIndex+1).padStart(3,'0'));}if(row.cells.id===edited.cells.id){analyst++;expect(row.cells.requirementText).toBe('The software shall preserve the synthetic analyst requirement.');}}}store.close();expect(count).toBe(401);expect(analyst).toBe(1);
});

test('a later ordinary save becomes authoritative without deleting the paged STPA history',async()=>{
 const {saveArtifactRowsAsync,storageKeyFor,loadArtifactRowsAsync}=await import('./artifactUtils');
 const projectId='synthetic-format-project',repoId='synthetic-format-repo',kind=ARTIFACT_KINDS.SOFTWARE;
 const store=await openBoundedArtifactStore();
 try{
  const run=await store.begin({id:'synthetic-paged-software',identity:'synthetic-input',scope:storageKeyFor(kind,projectId,repoId),total:1,sourceCount:1,metadata:{kind,projectId,repoId}});
  await store.commitSources(run.id,0,[{}]);await store.commitPage(run.id,0,[{id:'AR-1',cells:{id:'SWR-SAFE-001',requirementText:'Saved STPA requirement'}}]);await store.publish(run.id);
  expect((await latestBoundedArtifact(kind,projectId,repoId)).id).toBe(run.id);
  await new Promise(resolve=>setTimeout(resolve,2));
  const ordinary=[{id:'SWR-001',hazardAnalysisMethod:'HARA',requirementText:'Saved ordinary requirement'}];
  await saveArtifactRowsAsync(kind,projectId,repoId,ordinary);
  expect(await latestBoundedArtifact(kind,projectId,repoId)).toBeNull();expect(await loadArtifactRowsAsync(kind,projectId,repoId)).toEqual(ordinary);
  expect((await store.readPage(run.id))[0].cells.requirementText).toBe('Saved STPA requirement');
 }finally{store.close();}
});
