import {diagnosticMemory} from '../../lib/diagnosticResources';
import {desktopStpaCapacity,underPressure} from '../code-architecture-hazard-analysis/scenarioStpaPressure';

// These are additional files, each of which can issue several network calls.
export function assuranceLookaheadLimit(){
  if(underPressure())return 0;
  const {heapUsedBytes:used,heapLimitBytes:limit}=diagnosticMemory();
  if(!used || !limit)return 1;
  if(used>=limit*0.6)return 0;
  if(desktopStpaCapacity()!==16 || used>=limit*0.45 || limit-used<2*1024**3)return 1;
  // Match the four-file architecture scheduler only with spare heap for all
  // three background files plus the foreground analysis.
  return used<limit*0.35 && limit-used>=2.5*1024**3 ? 3 : 2;
}
