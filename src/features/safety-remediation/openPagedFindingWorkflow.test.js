import 'fake-indexeddb/auto';
import {IDBFactory} from 'fake-indexeddb';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openBoundedFindingStore,findingScope} from './boundedSafetyFindings';
import {openPagedFindingWorkflow} from './openPagedFindingWorkflow';
import {safetyRemediationStore} from './safetyRemediationStore';
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
beforeEach(()=>{global.indexedDB=new IDBFactory();localStorage.clear();});
async function seed(id='synthetic-findings'){
 const store=await openBoundedFindingStore();
 try{
  await store.begin({id,identity:id,scope:findingScope('synthetic-project','synthetic-repo',{id}),total:1,sourceCount:1,metadata:{kind:'safety-findings',projectId:'synthetic-project',repoId:'synthetic-repo',hazardRunId:'synthetic-hazards'}});
  await store.commitSources(id,0,[{}]);await store.commitPage(id,0,[{id:'AR-1',cells:{id:'FND-1',title:'Synthetic finding',hazardRowRef:'hazard-row-7',description:'Synthetic source evidence',reviewStatus:'unreviewed'}}]);
  return await store.publish(id);
 }finally{store.close();}
}
test('a paged finding opens the existing durable patch, decision, and verification workflow without losing evidence on reopen',async()=>{
 const run=await seed(),finding=await openPagedFindingWorkflow(run,0);
 expect(finding).toMatchObject({description:'Synthetic source evidence',hazardRowRef:'hazard-row-7',pagedFindingSource:{runId:run.id,ordinal:0,hazardRunId:'synthetic-hazards'}});
 await safetyRemediationStore.upsertPatchProposals({id:'synthetic-patch',safetyFindingId:finding.id,unifiedDiff:'synthetic diff'});
 await safetyRemediationStore.updateFinding(finding.id,{proposedPatchId:'synthetic-patch',implementationStatus:'applied_locally',verificationStatus:'passed'});
 await safetyRemediationStore.upsertVerificationRuns({id:'synthetic-verification',safetyFindingId:finding.id,status:'passed'});
 await safetyRemediationStore.upsertReviewDecisions({id:'synthetic-decision',targetId:finding.id,decision:'accept'});
 const reopened=await openPagedFindingWorkflow(run,0);
 expect(reopened).toMatchObject({proposedPatchId:'synthetic-patch',implementationStatus:'applied_locally',verificationStatus:'passed'});
 const saved=await safetyRemediationStore.loadAll();expect(saved.safetyFindings).toHaveLength(1);expect(saved.patchProposals[0].safetyFindingId).toBe(reopened.id);expect(saved.verificationRuns[0].status).toBe('passed');expect(saved.reviewDecisions[0].targetId).toBe(reopened.id);
 const other=await openPagedFindingWorkflow(await seed('synthetic-other'),0);expect(other.id).not.toBe(finding.id);expect(other.proposedPatchId).toBeUndefined();
});
test('concurrent opens create one workflow, and a stale source cannot create a misleading snapshot',async()=>{
 const run=await seed();const values=await Promise.all([openPagedFindingWorkflow(run,0),openPagedFindingWorkflow(run,0)]);expect(values[0].id).toBe(values[1].id);expect(await safetyRemediationStore.loadFindings()).toHaveLength(1);
 const store=await openBoundedFindingStore();try{await store.editCells(run.id,0,{description:'Updated analyst evidence'},{expectedRevision:run.revision||0});}finally{store.close();}
 await expect(openPagedFindingWorkflow(run,0)).rejects.toThrow('Saved findings changed');
});
