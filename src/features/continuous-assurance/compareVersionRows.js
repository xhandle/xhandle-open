import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {iterateRecordArray} from '../code-architecture-storage/chunkedRecord';
import {digestText} from '../code-architecture-context/codeSourceAcquisition';
import {stableJson} from '../code-architecture-context/codeAnalysisRun';

export async function* compareRelationships(comparison,signal) {
  const db=await openCbaIndexedDB();
  const index=new Map(),seen=new Set();
  const key=(row,side,i)=>row.traceId || (row.rowRef!=null?'ref:'+row.rowRef:side+':'+i);
  const label=row=>[row.from,row.action,row.to].filter(Boolean).join(' → ');
  let position=0;
  try{
    for await(const batch of iterateRecordArray(db,STORE,comparison.current.rows,{signal})){
      const digests=await Promise.all(batch.map(row=>digestText(stableJson(row))));
      for(let i=0;i<batch.length;i++){
        const row=batch[i],id=key(row,'reference',position++);
        if(index.has(id))throw Error('Reference version contains ambiguous trace IDs.');
        index.set(id,{label:label(row),digest:digests[i]});
      }
    }
    position=0;
    for await(const batch of iterateRecordArray(db,STORE,comparison.target.rows,{signal})){
      const digests=await Promise.all(batch.map(row=>digestText(stableJson(row))));
      for(let i=0;i<batch.length;i++){
        const row=batch[i],id=key(row,'target',position++);
        if(seen.has(id))throw Error('Selected version contains ambiguous trace IDs.');
        seen.add(id);
        const previous=index.get(id);index.delete(id);
        if(previous?.digest!==digests[i])yield {id,kind:previous?'Modified':'Added',before:previous?.label,after:label(row)};
      }
    }
    for(const [id,previous] of index)yield {id,kind:'Removed',before:previous.label};
  }finally{db.close();}
}
