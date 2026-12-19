import {PAGED_HAZARD} from './hazardRowIndex';
import {SCENARIO_STPA} from './codeArchitectureHazardTypes';
import requestHazardRows from './requestHazardRows';

// Only the active project's paged descriptor owns this small, verified preview.
// Restoration still checks the current storage revision before reusing the run.
const pages=new WeakMap();
export function prefersFindings(run) {
  const descriptor=run?.[PAGED_HAZARD];
  return run?.hazardMethod===SCENARIO_STPA && Boolean(descriptor?.generation) && descriptor.total>200;
}
export async function prepareFirstFindings(run,signal) {
  if(!prefersFindings(run) || !run[PAGED_HAZARD].revision || signal.aborted)return;
  try {
    const page=await requestHazardRows(run,{offset:0,limit:12,signal});
    if(signal.aborted || page.rows.length>12 || page.rows.length!==page.rowIndices.length ||
       page.rowIndices.some((index,i)=>index!==i) || !page.rowBytes ||
       page.rowBytes.reduce((sum,size)=>sum+size,0)>1024*1024)return;
    pages.set(run[PAGED_HAZARD],page);
    signal.addEventListener('abort',()=>pages.delete(run[PAGED_HAZARD]),{once:true});
    return page.rows.length>0;
  } catch {
    // The normal viewport read retries and surfaces any persistent error.
  }
}
export function firstFindings(run) {
  return pages.get(run?.[PAGED_HAZARD]);
}
