import {openBoundedHazardStore} from '../code-architecture-hazard-analysis/boundedHazardStore';
import {sha256} from 'hash.js';
const check=signal=>{if(signal?.aborted)throw new DOMException('Archive cancelled.','AbortError');};
// Fixed resident state: one manifest, one source/result page and one hash state.
export async function ordinalProjectDigest(projectId,{signal,validate=false,onProgress=()=>{},name,ordinalPrefix='HA-'}={}){
 const store=await openBoundedHazardStore({name,ordinalPrefix}),hash=sha256();
 try{
  for await(const run of store.attempts()){
   check(signal);if(String(run.metadata.projectId)!==String(projectId))continue;
   hash.update(JSON.stringify(run));
   if(!validate)continue;
   if(!Number.isSafeInteger(run.committed)||run.committed<0||run.committed>run.total||run.sourcesCommitted<0||run.sourcesCommitted>run.sourceCount)throw Error('Invalid saved ordinal progress.');
   if(run.state==='complete'&&(run.committed!==run.total||run.sourcesCommitted!==run.sourceCount))throw Error('A completed ordinal run is missing assessments or sources.');
   for(let offset=0;offset<run.sourcesCommitted;offset+=64){check(signal);const count=Math.min(64,run.sourcesCommitted-offset);if((await store.readSources(run.id,offset,count,{signal})).length!==count)throw Error('Saved ordinal source evidence is incomplete.');}
   let count=0;
   for await(const page of store.pages(run.id,{signal})){
    for(const row of page.rows){if(row.id!==`${ordinalPrefix}${++count}`)throw Error('Saved ordinal assessment identities are incomplete or reordered.');}
    onProgress(`Checking saved STPA assessments (${count} / ${run.committed})…`);
   }
   if(count!==run.committed)throw Error('Saved ordinal assessment pages are incomplete.');
   const current=await store.manifest(run.id);if(JSON.stringify(current)!==JSON.stringify(run))throw Error('Saved STPA results changed during archive validation. Retry.');
  }
  return hash.digest('hex');
 }finally{store.close();}
}
