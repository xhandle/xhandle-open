import {getCodeArchitectureHazardRunById} from '../code-architecture-hazard-analysis/codeArchitectureHazardStore';
import requestHazardRows from '../code-architecture-hazard-analysis/requestHazardRows';
import { PAGED_HAZARD } from '../code-architecture-hazard-analysis/hazardRowIndex';

export async function resolveHazardArtifactTrace({value,row,current,projectId,signal}) {
 const match=/^(?:HZ-?|HA-)?([1-9]\d*|0+[1-9]\d*)$/i.exec(String(value || '').trim());
 if(!match)return null;
 const ordinal=Number(match[1])-1;
 if(!Number.isSafeInteger(ordinal)||ordinal<0)return null;
 const sourceId=row?.hazardAnalysisRunId || current?.id;
 const run=sourceId===current?.id?current:await getCodeArchitectureHazardRunById(sourceId,{paged:true});
 if(!run || String(run.projectId)!==String(projectId))throw Error('The saved hazard source for this requirement is unavailable in the active project.');
 const summary=run.generatedSheets?.Summary || run.analysisResult?.Summary;
 const found=run[PAGED_HAZARD]
  ? (await requestHazardRows(run,{offset:ordinal,limit:1,raw:true,signal})).rows.length > 0
  : Boolean(summary?.[ordinal+1] || (!summary?.length && run.summaryRows?.[ordinal]));
 if(!found)throw Error('The linked assessment is missing from its saved source run.');
 return {run,ordinal};
}
