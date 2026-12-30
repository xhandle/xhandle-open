import {hazardGroupIndex} from './hazardGroupIndex';
import {createDiagramSafetyIndex,safetyCollector} from '../../components/diagramSafety';
import {createDiagramHazardIndex} from './diagramHazardIndex';
import {openBoundedHazardStore} from './boundedHazardStore';
import {PAGED_HAZARD} from './hazardRowIndex';
// The existing data-source protocol accepts a durable query handle in place of
// an all-row index. Explicit row selections are capped at one result page.
export default async function requestOrdinalHazardRows(run,{operation='page',indices,offset=0,limit=100,filters={},column=0,optionSearch='',signal,...options}={}){
 const store=await openBoundedHazardStore();
 try{
  const manifest=await store.manifest(run.id),descriptor=run[PAGED_HAZARD];
  if(!manifest || `${run.id}:${manifest.revision||0}:${manifest.committed}`!==descriptor.revision)throw Error('Saved results changed. Reload the table before continuing.');
  if(operation==='validate')return {valid:true};
  if(operation==='detail')return {value:manifest.metadata[options.field] || null};
  const headers=manifest.metadata.headers || Object.keys((await store.readPage(run.id,0,1,{signal}))[0]?.cells || {});
  if(operation==='diagramSafety'||operation==='hazardGroups'){
   const groups=operation==='hazardGroups'?hazardGroupIndex(headers):null;
   const collector=groups?null:safetyCollector(options.targets),consume=groups?groups.add:collector.consume(headers);
   const associations=collector && options.includeAssociations?createDiagramHazardIndex(headers):null;
   const safety=associations?createDiagramSafetyIndex(headers):null;
   for(let start=0;start<manifest.committed;start+=256){
    const page=await store.readPage(run.id,start,Math.min(256,manifest.committed-start),{signal});
    page.forEach((record,index)=>{
     const cells=headers.map(header=>record.cells[header]??'');
     if(groups || options.targets.length)consume(cells);
     associations?.add(cells,start+index);
     safety?.add(cells);
    });
   }
   const current=await store.manifest(run.id);
   if(!current || current.revision!==manifest.revision || current.committed!==manifest.committed)throw Error('Saved results changed.');
   if(groups)return groups.finish();
   const levels=[...collector.matched];
   return associations?{levels,index:associations.finish(),safety:safety.finish()}:levels;
  }
  if(operation==='options')return store.filterOptions(run.id,headers[column],{search:optionSearch,signal});
  const query=indices && !Array.isArray(indices)?indices:await store.prepareQuery(run.id,{...options,filters:Object.fromEntries(Object.entries(filters).map(([key,value])=>[headers[Number(key)] || key,value])),signal});
  if(operation==='query')return {indices:query,total:query.count};
  if(operation!=='page')throw Error('This operation needs the ordinal paged table consumer.');
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>256)throw Error('Invalid requested hazard page.');
  const rows=[],rowIndices=[];
  if(Array.isArray(indices)){
   if(indices.length>256)throw Error('Use a durable query for large row selections.');
   for(const ordinal of indices.slice(offset,offset+limit)){const row=(await store.readPage(run.id,ordinal,1,{signal}))[0];if(!row)throw Error('Selected hazard row no longer exists.');rows.push(row);rowIndices.push(ordinal);}
  }else{
   for(let position=offset;position<Math.min(query.count,offset+limit);){
    const start=Math.floor(position/256)*256;
    const page=await store.queryPage(query,start,{signal,startAt:position-start,limit:offset+limit-position});
    if(!page.rows.length)throw Error('Missing saved query page.');
    rows.push(...page.rows);rowIndices.push(...page.rowIndices);position+=page.rows.length;
   }
  }
  const cells=rows.map(row=>headers.map(header=>row.cells[header]??''));
  return {headers,rows:cells,rowIndices,rowBytes:cells.map(row=>JSON.stringify(row).length*2),total:Array.isArray(indices)?indices.length:query.count,offset,nextOffset:offset+rows.length};
 }finally{store.close();}
}
