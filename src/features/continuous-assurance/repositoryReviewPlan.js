import {iterateRecordDescriptorBatches} from '../code-architecture-storage/chunkedRecord';
import {readGitHubSnapshotFile} from '../code-architecture-context/codeSourceAcquisition';

// A position is meaningful only in this exact immutable array. Retain no
// source text or hydrated rows here. Larger graphs use the streaming path.
export function relationshipIndex(){
  let positions=new Map(),count=0;
  return {
    add(row){
      if(!positions)return;
      if(count>=65536){positions=null;return;}
      const index=count++;
      // Historical self-references can still prove endpoint identity.
      for(const path of new Set([row.fromFile,row.toFile])){
        if(!path)continue;
        if(!positions.has(path))positions.set(path,[]);
        positions.get(path).push(index);
      }
    },
    finish(root){
      if(!root || !positions)return null;
      return {root,positions,count};
    }
  };
}

export async function* reviewDescriptors(db,store,rows,change,signal,index){
  const batches=iterateRecordDescriptorBatches(db,store,rows,{signal});
  if(!index || index.root!==rows?.root){yield* batches;return;}
  const paths=change instanceof Set ? change : new Set([change.path,change.previousPath].filter(Boolean));
  if(!paths.size || [...paths].some(path=>!path)){yield* batches;return;}
  const selected=new Set();
  for(const path of paths)for(const i of index.positions.get(path)||[])selected.add(i);
  if(!selected.size)return;
  let offset=0;
  for await(const batch of batches){
    const start=offset;
    const items=batch.filter((_,i)=>selected.has(start+i));
    offset+=batch.length;
    if(items.length)yield items;
  }
}

// Bound the lifetime to a single pinned comparison. Share successful reads
// across diff triage and function planning, never failures or credentials.
export function pinnedReviewReader(read=readGitHubSnapshotFile){
  const cache=new Map();
  let size=0;
  return async options=>{
    const {owner,repo,ref,path,sha,maxBytes,signal}=options;
    if(signal?.aborted)throw new DOMException('Automatic update stopped','AbortError');
    if(!/^[a-f0-9]{40}$/i.test(ref))return read(options);
    const key=JSON.stringify([owner,repo,ref,path,sha,maxBytes]);
    if(cache.has(key))return cache.get(key);
    const file=await read(options);
    if(signal?.aborted)throw new DOMException('Automatic update stopped','AbortError');
    if(typeof file?.content==='string' && file.content.length<=4194304 && !cache.has(key)){
      while(cache.size>=128 || size+file.content.length>8388608){
        const oldest=cache.keys().next().value;
        size-=cache.get(oldest).content.length;
        cache.delete(oldest);
      }
      cache.set(key,file);
      size+=file.content.length;
    }
    return file;
  };
}
