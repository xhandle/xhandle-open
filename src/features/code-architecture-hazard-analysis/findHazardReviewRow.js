import {PAGED_HAZARD} from './hazardRowIndex';
import {openBoundedHazardStore} from './boundedHazardStore';
import {readHazardReviewSummary} from './readHazardReviewSummary';
import {ensureHazardAnalysisRowIds} from '../project-hazard-analysis/classificationResolutionStatus';

// Trace navigation asks for one identity. It must not materialize the review
// queue merely to find a row in a multi-million-assessment run.
export async function findHazardReviewRow(run, sourceRowId, {signal}={}) {
 const wanted=String(sourceRowId || '').trim();
 if(!wanted)return null;
 if(run?.[PAGED_HAZARD]?.kind==='ordinal'){
  const store=await openBoundedHazardStore();
  try{
   const manifest=await store.manifest(run.id),descriptor=run[PAGED_HAZARD];
   if(!manifest || manifest.clearedSnapshot || `${run.id}:${manifest.revision||0}:${manifest.committed}`!==descriptor.revision)throw Error('Saved results changed. Reopen the trace.');
   const match=/^HA-([1-9]\d*)$/.exec(wanted),ordinal=match?Number(match[1])-1:-1;
   if(Number.isSafeInteger(ordinal)&&ordinal>=0&&ordinal<manifest.committed){
    const row=(await store.readPage(run.id,ordinal,1,{signal}))[0];
    if(String(row.cells['Raw Analysis Row ID'] || '').trim()===wanted)return {ordinal,cells:row.cells};
   }
   const query=await store.prepareQuery(run.id,{filters:{'Raw Analysis Row ID':[wanted]},signal});
   if(!query.count)return null;
   if(query.count!==1)throw Error('The saved review identity is ambiguous. No row was selected.');
   const page=await store.queryPage(query,0,{signal});
   return {ordinal:page.rowIndices[0],cells:page.rows[0].cells};
  }finally{store.close();}
 }
 const summary=ensureHazardAnalysisRowIds(await readHazardReviewSummary(run,{signal}));
 const headers=summary?.[0] || [],idColumn=headers.findIndex(header=>['Raw Analysis Row ID','Raw Row ID','Analysis Row ID'].includes(header));
 const index=summary?.slice(1).findIndex(row=>String(row?.[idColumn] || '').trim()===wanted) ?? -1;
 return index<0?null:{ordinal:index,cells:Object.fromEntries(headers.map((header,column)=>[header,summary[index+1][column]]))};
}
