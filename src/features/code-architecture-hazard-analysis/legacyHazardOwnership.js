import {openHazardSchema,HAZARD_CHUNKS} from './hazardSchema';
import {hazardChunkKey,hazardChunkDigest} from './hazardRunChunks';
import {validateHazardRowIndex,PAGED_HAZARD} from './hazardRowIndex';
import {createValueAssembler} from '../code-architecture-transfer/archiveValueStream';
import {streamHazardSummary} from './streamHazardSummary';
const containers=new Set(['object','array','string','map','set','binary']);
const check=signal=>{if(signal?.aborted)throw new DOMException('Ownership migration stopped.','AbortError');};
async function* ownedEntries(run,signal){
 if(!run[PAGED_HAZARD]){for(const entry of Object.entries(run.userPreprocessing || {})){check(signal);yield entry;}return;}
 const db=await openHazardSchema({signal});try{
  const root=await db.get('hazardAnalysisRuns',run.id),index=validateHazardRowIndex(root.payload),span=index.details.userPreprocessing;
  if(!span)return;
  let assembler=null,depth=0,key=null,size=0;
  for(let sequence=span[0];sequence<=span[2];sequence++){
   check(signal);const current=await db.get('hazardAnalysisRuns',run.id);if(current?.payload?.generation!==root.payload.generation)throw Error('Legacy hazard results changed during migration.');
   const page=await db.get(HAZARD_CHUNKS,hazardChunkKey(root.payload.generation,sequence));
   if(!page || page.digest!==hazardChunkDigest(page.tokens))throw Error('Legacy analyst data failed integrity verification.');
   for(let offset=sequence===span[0]?span[1]:0;offset<(sequence===span[2]?span[3]:page.tokens.length);offset++){
    const token=page.tokens[offset];if(sequence===span[0]&&offset===span[1]){if(token[0]!=='object')throw Error('Invalid legacy analyst values.');continue;}
    if(!assembler && token[0]==='end')continue;
    if(!assembler){assembler=createValueAssembler();depth=0;size=0;}
    size+=JSON.stringify(token).length;if(size>262144)throw Error('A legacy analyst entry exceeds the supported migration size.');assembler.add(token);
    if(containers.has(token[0]))depth++;else if(token[0]==='end')depth--;
    if(depth===0){const value=assembler.finish();assembler=null;if(key===null){if(typeof value!=='string')throw Error('Invalid legacy analyst identity.');key=value;}else{yield [key,value];key=null;}}
   }
   await new Promise(resolve=>setTimeout(resolve,0));
  }
  if(assembler || key!==null)throw Error('Incomplete legacy analyst data.');
 }finally{db.close();}
}
async function* summaryPages(run,signal){
 if(run[PAGED_HAZARD]){yield* streamHazardSummary(run,{signal});return;}
 const summary=run.preprocessingIdentitySheet || run.generatedSheets?.Summary;if(!summary)return;
 for(let offset=1;offset<summary.length;offset+=256){check(signal);yield {headers:summary[0],rows:summary.slice(offset,offset+256)};}
}
export async function migrateLegacyHazardOwnership(store,scope,run,{signal,resolveIdentity=cells=>cells}={}){
 if(!run || run[PAGED_HAZARD]?.kind==='ordinal')return;
 const migration=`legacy:${scope}:${run.id}`;let owned=0,matched=0;
 for await(const [id,record] of ownedEntries(run,signal)){if(!Object.keys(record?.values || {}).length)continue;await store.stageLegacyOwner(migration,id,record);owned++;}
 if(!owned)return;
 for await(const page of summaryPages(run,signal)){
  const idColumn=page.headers.indexOf('Raw Analysis Row ID');
  for(const row of page.rows){const cells=Object.fromEntries(page.headers.map((header,i)=>[header,row[i]]));if(await store.migrateLegacyOwner(migration,String(row[idColumn]),scope,resolveIdentity(cells),run))matched++;}
 }
 if(matched!==owned)throw Error(`Legacy analyst migration needs review: ${owned-matched} owned assessment identities are missing or ambiguous. Prior results and staged values remain saved.`);
 await store.clearLegacyOwners(migration);
}
