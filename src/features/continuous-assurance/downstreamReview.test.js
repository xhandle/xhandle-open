import 'fake-indexeddb/auto';
import {affectedArtifacts} from './DownstreamReview';
import {openHazardSchema} from '../code-architecture-hazard-analysis/hazardSchema';
import {readArtifactStorage} from '../design-management/artifacts/artifactRepository';

global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
test('review identifies direct and project-scoped analyses and documents that selected the repository',async()=>{
 const projectId='example-project',repoId='source-one',other='source-two';
 const db=await openHazardSchema();
 try{
   for(const run of [
     {id:'legacy',repoId},{id:'combined',repoId:'entire',analysisScope:{sources:[{id:repoId}]}},
     {id:'unrelated',repoId:other}])await db.put('runMetadata',{projectId,hazardMethod:'STPA',updatedAt:'fixture',...run});
 }finally{db.close();}
 await readArtifactStorage(async db=>{
   for(const source of [repoId,other])await db.put('metadata',{id:source,title:source,revision:2,config:{
     architectureSources:[{workspaceType:'code-architecture',projectId,repoId:source}]}});
 });
 const rows=await affectedArtifacts(projectId,repoId);
 expect(rows.map(row=>row.key).sort()).toEqual(['artifact:source-one:2','hazard:combined:fixture','hazard:legacy:fixture']);
});

test('safety follows linked STPA only and design review follows STPA revisions without changing its storage key',async()=>{
  const projectId='linked',repoId='repo';
  const db=await openHazardSchema();
  const run={projectId,repoId,id:'analysis',hazardMethod:'STPA-Scenario',updatedAt:'today',storageRevision:1};
  try{
    await db.put('runMetadata',run);
    await db.put('runMetadata',{...run,id:'different-method',hazardMethod:'HARA'});
    await db.put('runMetadata',{...run,id:'different-source',repoId:'unrelated'});
    await readArtifactStorage(async store=>{
      const config={architectureSources:[{workspaceType:'code-architecture',projectId,repoId}]};
      await store.put('metadata',{id:'doc',revision:1,config});
      await store.put('metadata',{id:'gone',deleted:true,revision:1,config});
    });
    expect((await affectedArtifacts(projectId,repoId,'safety')).map(row=>row.id)).toEqual(['analysis']);
    const before=await affectedArtifacts(projectId,repoId,'design');
    expect(before.map(row=>row.id)).toEqual(['doc']);
    await db.put('runMetadata',{...run,storageRevision:2});
    const after=await affectedArtifacts(projectId,repoId,'design');
    expect(after[0].key).toEqual(before[0].key);
    expect(after[0].inputRevision).not.toEqual(before[0].inputRevision);
  }finally{db.close();}
});
