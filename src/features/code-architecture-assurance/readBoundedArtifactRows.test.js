import 'fake-indexeddb/auto';
import {IDBFactory} from 'fake-indexeddb';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openBoundedArtifactStore,notifyBoundedArtifact} from './boundedSoftwareRequirements';
import {loadArtifactRowsAsync,saveArtifactRowsAsync,storageKeyFor} from './artifactUtils';
import {readBoundedArtifactRows} from './readBoundedArtifactRows';
import {readArtifactRowsWithRecovery} from './artifactReadRecovery';
const kind='software-requirements',projectId='synthetic-paged-reader',repoId='synthetic-repo';
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
beforeEach(()=>{global.indexedDB=new IDBFactory();localStorage.clear();});
async function seed(){
 await saveArtifactRowsAsync(kind,projectId,repoId,[{id:'SWR-OLD',requirementText:'Old snapshot'}]);
 await new Promise(resolve=>setTimeout(resolve,3));
 const store=await openBoundedArtifactStore();
 try{
  await store.begin({id:'synthetic-current',identity:'synthetic',scope:storageKeyFor(kind,projectId,repoId),total:300,sourceCount:1,metadata:{kind,projectId,repoId}});
  await store.commitSources('synthetic-current',0,[{}]);
  for(let offset=0;offset<300;offset+=256)await store.commitPage('synthetic-current',offset,Array.from({length:Math.min(256,300-offset)},(_,i)=>({id:`AR-${offset+i+1}`,cells:{id:`SWR-${offset+i+1}`,requirementText:`Synthetic requirement ${offset+i+1}`}})));
  const run=await store.publish('synthetic-current');
  await store.editCells(run.id,270,{requirementText:'Analyst-reviewed current requirement'},{expectedRevision:0});
  return await store.manifest(run.id);
 }finally{store.close();}
}
test('downstream and export readers receive the whole current paged collection with analyst edits, never legacy rows',async()=>{
 await seed();
 const rows=await readArtifactRowsWithRecovery(kind,projectId,repoId);
 expect(rows).toHaveLength(300);expect(rows[270].requirementText).toBe('Analyst-reviewed current requirement');
 expect(rows.some(row=>row.id==='SWR-OLD')).toBe(false);
 expect(await loadArtifactRowsAsync(kind,projectId,repoId)).toEqual(rows);
});
test('oversized snapshots fail explicitly instead of returning a page or an older collection',async()=>{
 await seed();await expect(readBoundedArtifactRows(kind,projectId,repoId,{maxBytes:100})).rejects.toThrow('No partial requirements');
});
test('a later ordinary publication takes precedence and paged notifications refresh existing consumers',async()=>{
 const run=await seed(),listener=jest.fn();window.addEventListener('xhandle:code-architecture-assurance:changed',listener);
 try{notifyBoundedArtifact(run);expect(listener).toHaveBeenCalledTimes(1);}finally{window.removeEventListener('xhandle:code-architecture-assurance:changed',listener);}
 await new Promise(resolve=>setTimeout(resolve,3));
 const rows=[{id:'SWR-NEW',requirementText:'Latest ordinary requirements'}];await saveArtifactRowsAsync(kind,projectId,repoId,rows);
 expect(await loadArtifactRowsAsync(kind,projectId,repoId)).toEqual(rows);
});
