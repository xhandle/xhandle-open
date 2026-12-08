import {hazardRecordBudget} from './hazardPageBudget';
import {isOrdinalHazard} from './boundedHazardRunAdapter';

const EAGER_VARIANTS = 4096;
const EAGER_BYTES = 16 * 1024 * 1024;
export async function needsBoundedStpa(options) {
  if(isOrdinalHazard(options.previousRun) || isOrdinalHazard(options.previousRun?.pendingAttempt))return true;
  const partial=options.previousRun?.pendingAttempt || (options.previousRun?.__xhandlePagedHazard?.pending?options.previousRun.__xhandlePagedHazard.partialMetadata:null) || options.previousRun;
  if(!options.regenerate && partial?.runState==='incomplete' && partial.validatedAssessments>0)return true;
  const contexts=options.selectedOperationalContextId==='all' || !options.selectedOperationalContextId
    ? options.operationalContexts || [] : (options.operationalContexts || []).filter(context=>context.id===options.selectedOperationalContextId);
  const variants=7*Math.max(1,contexts.length),rows=options.cbaRows || [];
  if(rows.length*variants>=EAGER_VARIANTS)return true;
  // Estimate expanded evidence and context before the eager runner constructs
  // its input/sheets. Shared evidence may make this conservative, intentionally.
  let remaining=EAGER_BYTES;
  for(const row of rows){
    remaining-=variants*await hazardRecordBudget(row,{signal:options.signal,limit:remaining/variants});
    if(remaining<=0)return true;
  }
  for(const context of contexts){
    remaining-=7*rows.length*await hazardRecordBudget(context,{signal:options.signal,limit:remaining/Math.max(1,7*rows.length)});
    if(remaining<=0)return true;
  }
  return false;
}
