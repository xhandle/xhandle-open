import {isChunkedRecord,readRecordFieldsBatch} from '../code-architecture-storage/chunkedRecord';

// One cache per projection per automatic run. Content-addressed rows survive
// edits to other files. Inline rows lack a stable identity and are never cached.
export function reviewRowCache(names) {
  const entries=new Map();
  let remaining=4*1024*1024;
  return async (db,store,descriptors,signal)=>{
    const lookup=item=>isChunkedRecord(item) && entries.get(item.root);
    const missing=descriptors.filter(item=>!lookup(item));
    const fetched=missing.length ? await readRecordFieldsBatch(db,store,missing,names,{signal}) : [];
    let index=0;
    const result=descriptors.map(item=>lookup(item) || fetched[index++]);
    for(let i=0;i<missing.length && remaining>0 && entries.size<32768;i++){
      const item=missing[i];
      if(!isChunkedRecord(item) || entries.has(item.root))continue;
      const size=JSON.stringify(fetched[i]).length+item.root.length;
      if(size>remaining)continue;
      entries.set(item.root,fetched[i]);
      remaining-=size;
    }
    return result;
  };
}
