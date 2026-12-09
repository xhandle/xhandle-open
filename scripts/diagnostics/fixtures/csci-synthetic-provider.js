// Deterministic provider boundary for the isolated recovery fixture only.
// The production application bundle and its provider implementation are unmodified.
import {answer} from '../../../src/features/code-architecture-hazard-analysis/fastHazardTestFixtures';
export async function fetchLLMResponse(prompt,_context,_files,_extra,options={}){
 if(options.signal?.aborted)throw new DOMException('Synthetic provider interrupted.','AbortError');
 const counters=window.csciSyntheticRequests ||= {generation:0,applicability:0,review:0};
 if(options.workflow==='hazard-semantic-review'){
  counters.review++;
  const value=JSON.parse(prompt.split('\nAssessments: ')[1]);
  return (Array.isArray(value)?value:value.assessments).map(entry=>({id:entry.source.id,issues:[]}));
 }
 const rows=JSON.parse(prompt.split('\nRows: ')[1]);
 if(options.workflow==='hazard-applicability-screen'){
  counters.applicability+=rows.length;return rows.map(row=>({id:row.id,applicable:'Yes',rationale:'Synthetic control interface applicability.'}));
 }
 if(options.workflow!=='hazard-row-generation')throw Error('Unexpected synthetic provider workflow: '+options.workflow);
 counters.generation+=rows.length;
 return rows.map(row=>answer('STPA',row.id,row.interface?.action || row.action || 'Publish'));
}
