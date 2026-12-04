import {scenarioReferencesForContexts} from './scenarioCatalog';
import {listArtifacts} from '../design-management/artifacts/artifactRepository';
import {openHazardSchema} from '../code-architecture-hazard-analysis/hazardSchema';
export async function loadScenarioUsage() {
  const results = await Promise.allSettled([
    listArtifacts(),
    (async()=>{const db=await openHazardSchema();try{return await db.getAll('runMetadata');}finally{db.close();}})(),
  ]);
  const entries=[];
  if(results[0].status==='fulfilled') for(const artifact of results[0].value) for(const reference of artifact.config?.scenarioSources || []) entries.push({...reference,kind:'document',id:artifact.id,label:artifact.title,projectId:artifact.projectId});
  if(results[1].status==='fulfilled') for(const run of results[1].value) for(const reference of (run.scenarioReferences?.length ? run.scenarioReferences : scenarioReferencesForContexts(run.scenarioContexts || []))) entries.push({...reference,kind:'hazard-run',id:run.id,label:`${run.hazardMethod || 'Hazard'} analysis`,projectId:run.projectId,repoId:run.repoId,analysisScope:run.analysisScope,updatedAt:run.updatedAt});
  return {entries, errors:results.filter(result=>result.status==='rejected').map(result=>result.reason.message)};
}
