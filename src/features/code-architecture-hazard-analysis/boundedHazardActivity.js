const active=new Map();
export function beginBoundedHazardActivity(projectId){const key=String(projectId);active.set(key,(active.get(key)||0)+1);let ended=false;return()=>{if(ended)return;ended=true;const count=active.get(key)-1;if(count)active.set(key,count);else active.delete(key);};}
export function assertBoundedHazardsIdle(projectId){if(projectId==null?active.size:active.has(String(projectId)))throw Error('Stop the active hazard analysis before exporting or updating. Committed pages are already saved; the analysis can resume afterward.');}
