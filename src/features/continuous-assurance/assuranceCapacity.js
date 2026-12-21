import {diagnosticMemory} from '../../lib/diagnosticResources';
import {desktopStpaCapacity,underPressure} from '../code-architecture-hazard-analysis/scenarioStpaPressure';

// These are additional files, each of which can issue several network calls.
export function assuranceLookaheadLimit(){
  if(underPressure())return 0;
  const {heapUsedBytes:used,heapLimitBytes:limit}=diagnosticMemory();
  if(!used || !limit)return 1;
  if(used>=limit*0.6)return 0;
  return desktopStpaCapacity()===16 && used<limit*0.45 && limit-used>=2*1024**3 ? 2 : 1;
}
