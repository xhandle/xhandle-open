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
beforeEach(()=>{global.indexedDB=new IDBFactory();passes=0;fault=false;localStorage.clear();global.fetch=jest.fn(async (_url, options) => {
  const payload = JSON.parse(JSON.parse(options.body).messages[1].content);
  return {ok: true, json: async () => ({answer: JSON.stringify({obligations: payload.sources.map(source => ({
    actor: 'Controller', text: 'The controller shall reject a command with an expired validity interval.',
    trigger: '', applicability: '', verificationObjectives: ['Submit an expired command.'], sourceIds: [source.id],
    contextualArchitectureIds: [], rationale: 'The command interface supports this requirement.', reviewIssues: [],
  }))})})};
});});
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

test('paged replacement protects system parent IDs through an interrupted save and retry',async()=>{
 const args={projectId:'synthetic-parent-project',repoId:'synthetic-parent-repo',cbaRows:[
  {traceId:'synthetic-functional',from:'Controller',action:'Command',to:'Consumer'},
 ]};
 const original=await deriveBoundedSoftwareRequirements({...args,hazardAnalysis:source('prior')});
 const protectedParentIds=['SWR-SAFE-386','SWR-001','SWR-SAFE-001'];
 const replacement={...args,hazardAnalysis:source('replacement'),protectedParentIds};
 passes=0;fault=true;
 await expect(deriveBoundedSoftwareRequirements(replacement)).rejects.toThrow('Synthetic interrupted source read');
 expect((await latestBoundedArtifact(ARTIFACT_KINDS.SOFTWARE,args.projectId,args.repoId)).id).toBe(original.id);
 fault=false;
 const resumed=await deriveBoundedSoftwareRequirements(replacement);
 const store=await openBoundedArtifactStore();
 try{
  const rows=[];
  for await(const page of store.pages(resumed.id)) rows.push(...page.rows.map(row=>row.cells));
  expect(rows).toHaveLength(original.committed);
  expect(new Set(rows.map(row=>row.id)).size).toBe(rows.length);
  expect(rows.some(row=>protectedParentIds.includes(row.id))).toBe(false);
  expect(rows.find(row=>row.hazardRowIndex===385)).toMatchObject({hazardSummaryRef:'HZ-386'});
 }finally{store.close();}
 const reused=await deriveBoundedSoftwareRequirements({...replacement,protectedParentIds:['SWR-003']});
 expect(reused.id).toBe(resumed.id);
});

test('paged derivation uses multiple STPA traces and retains unmatched constraints once', async () => {
  const args = {
    projectId: 'synthetic-joint-project',
    repoId: 'synthetic-joint-repo',
    cbaRows: [
      { traceId: 'FD-1', from: 'Controller', action: 'Check sample', to: 'Monitor' },
      { traceId: 'FD-2', from: 'Monitor', action: 'Report rejection', to: 'Recorder' },
    ],
  };
  const hazardAnalysis = {
    ...source('joint'),
    async *readSummaryBatches() {
      yield {
        offset: 0,
        headers: [...headers, 'Derived Safety Constraint ID', 'Verification ID', 'Verification', 'Source Trace IDs'],
        rows: [
          ['', 'HA-1', 'Yes', 'Yes', 'The controller shall reject an expired sample.', 'Controller; Monitor', 'Check sample; Report rejection', 'Monitor; Recorder', 'normal', 'DSC-1', 'V-1', 'Submit an expired sample.', 'FD-1; FD-2'],
          ['another-trace', 'HA-2', 'Yes', 'Yes', 'The recorder shall retain valid samples.', 'Recorder', 'Retain', 'Archive', 'normal', 'DSC-2', 'V-2', 'Check the saved sample.', ''],
        ],
      };
    },
  };
  const reply = global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async (url, options) => {
    const payload = JSON.parse(JSON.parse(options.body).messages[1].content);
    if (payload.proposals) {
      return { ok: true, json: async () => ({ answer: JSON.stringify({
        reviews: payload.proposals.map(({ id }) => ({ id, accepted: true, reason: 'The same expiry check is preserved.' })),
      }) }) };
    }
    return reply(url, options);
  });

  const complete = await deriveBoundedSoftwareRequirements({ ...args, hazardAnalysis });
  const payload = JSON.parse(JSON.parse(global.fetch.mock.calls[0][1].body).messages[1].content);
  expect(payload.sources).toEqual([
    expect.objectContaining({ id: 'A-1', sourceId: 'FD-1' }),
    expect.objectContaining({ sourceId: 'DSC-1', architectureId: 'A-1', verification: 'Submit an expired sample.' }),
    expect.objectContaining({ id: 'A-2', sourceId: 'FD-2' }),
  ]);
  expect(complete.committed).toBe(2);
  expect(complete.metadata.jointSafety).toEqual({ through: 0, count: 1 });
  const store = await openBoundedArtifactStore();
  try {
    const rows = (await store.readPage(complete.id)).map(({ cells }) => cells);
    expect(rows[0]).toMatchObject({ hazardAnalysisRunId: hazardAnalysis.id, hazardSummaryRef: 'HZ-001' });
    expect(rows[0].obligationEvidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: 'FD-1' }),
      expect.objectContaining({ sourceId: 'FD-2' }),
      expect.objectContaining({ sourceId: 'DSC-1', originalText: 'The controller shall reject an expired sample.', verificationId: 'V-1', mappingBasis:'source-traces' }),
    ]));
    expect(rows[1].obligationHazardSource).toMatchObject({ constraintId: 'DSC-2', verificationId: 'V-2' });
  } finally {
    store.close();
  }
});
