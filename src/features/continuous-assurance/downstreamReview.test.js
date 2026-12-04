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
