import {getCodeArchitectureHazardRunById} from '../code-architecture-hazard-analysis/codeArchitectureHazardStore';
import requestHazardRows from '../code-architecture-hazard-analysis/requestHazardRows';

export async function resolveHazardArtifactTrace({value,row,current,projectId,signal}) {
 const match=/^(?:HZ-?|HA-)?([1-9]\d*|0+[1-9]\d*)$/i.exec(String(value || '').trim());
 if(!match)return null;
 const ordinal=Number(match[1])-1;
 if(!Number.isSafeInteger(ordinal)||ordinal<0)return null;
 const sourceId=row?.hazardAnalysisRunId || current?.id;
 const run=sourceId===current?.id?current:await getCodeArchitectureHazardRunById(sourceId,{paged:true});
 if(!run || String(run.projectId)!==String(projectId))throw Error('The saved hazard source for this requirement is unavailable in the active project.');
 const page=await requestHazardRows(run,{offset:ordinal,limit:1,raw:true,signal});
 if(!page.rows.length)throw Error('The linked assessment is missing from its saved source run.');
 return {run,ordinal};
}
