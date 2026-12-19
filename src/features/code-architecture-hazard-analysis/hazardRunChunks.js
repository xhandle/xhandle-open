import {createHazardRowIndex} from './hazardRowIndex';
import {createHazardTableIndex,validateHazardTableIndex} from './hazardTableIndex';
import { sha256 } from 'hash.js';
import { streamValue, createValueAssembler, fitsArchiveLine } from '../code-architecture-transfer/archiveValueStream';
import { HAZARD_CHUNKS, HAZARD_STAGING, HAZARD_SCHEMA, HAZARD_RESET_ENTRIES, newHazardStorageRevision } from './hazardSchema';
export { HAZARD_CHUNKS };
export const HAZARD_CHUNK_FORMAT = 'xhandle-hazard-run-chunks-v1';
export const isChunkedHazardRun = run => run?.payload?.format === HAZARD_CHUNK_FORMAT;
export const hazardChunkKey = (generation, sequence) => `${generation}:${String(sequence).padStart(12,'0')}`;
export const hazardChunkDigest = tokens => sha256().update(JSON.stringify(tokens)).digest('hex');
const check = signal => {if(signal?.aborted)throw new DOMException('Project transfer cancelled.','AbortError');};
export function validateHazardDescriptor(run) {
  const p=run?.payload;
  if(!p || !/^[a-f0-9]{32}$/.test(p.generation) || !Number.isSafeInteger(p.count) || p.count<1 || !/^[a-f0-9]{64}$/.test(p.digest))throw new Error('Invalid chunked hazard run.');
  return p;
}
// Standalone encoders yield to the browser on a timer. Staging instead yields
// through IndexedDB commits, which also work when background timers are throttled.
export async function* chunkHazardRun(run,{signal,tokenSource,yieldEveryPages=1}={}) {
  if(!tokenSource && (isChunkedHazardRun(run) || fitsArchiveLine(run,65536))){yield {run};return;}
  const generation=Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
  let sequence=0,tokens=[],size=0;const hash=sha256(),tableIndex=createHazardTableIndex(),rowIndex=createHazardRowIndex();
  // Hash the same UTF-8 JSON as the synchronous reader. Web Crypto runs
  // outside the renderer's JS thread and no database transaction is open here.
  const encoder=crypto.subtle?.digest && typeof TextEncoder==='function' ? new TextEncoder() : null;
  const page=async()=>{
    let digest;
    if(encoder){
      const bytes=encoder.encode(JSON.stringify(tokens));
      const result=await crypto.subtle.digest('SHA-256',bytes);
      digest=Array.from(new Uint8Array(result),b=>b.toString(16).padStart(2,'0')).join('');
    }else digest=hazardChunkDigest(tokens);
    hash.update(digest+'\n');tableIndex.page(sequence,digest);
    const record={id:hazardChunkKey(generation,sequence),generation,sequence,runId:run.id,projectId:run.projectId,repoId:run.repoId,hazardMethod:run.hazardMethod,architectureSnapshotHash:run.architectureSnapshotHash,tokens,digest};
    sequence++;tokens=[];size=0;return {chunk:record};
  };
  const interval=yieldEveryPages===0?0:Math.max(1,Math.min(1024,Math.floor(Number(yieldEveryPages))||1));
  const source=tokenSource || streamValue(run);
  const iterator=source[Symbol.asyncIterator]?.() || source[Symbol.iterator]();
  let finished=false;
  try {
    // streamValue returns a plain result except when reading Blob data. Avoid
    // scheduling a promise for every scalar, key and delimiter in large tables.
    while(true){
      const next=iterator.next();
      const item=typeof next.then==='function'?await next:next;
      if(item.done){finished=true;break;}
      const token=item.value;
      check(signal);
      rowIndex.add(token,sequence,tokens.length);
      tableIndex.add(token,sequence,tokens.length);
      tokens.push(token);
      size+=JSON.stringify(token).length;
      if(size>=16384){
        yield page();
        if(interval && sequence%interval===0)await new Promise(resolve=>setTimeout(resolve,0));
      }
    }
  }finally{
    if(!finished)await iterator.return?.();
  }
  if(tokens.length)yield page();
  const digest=hash.digest('hex');
  const {id,projectId,repoId,architectureSnapshotHash,hazardMethod,updatedAt,createdAt,status,reviewStatus}=run;
  yield {run:{id,projectId,repoId,architectureSnapshotHash,hazardMethod,updatedAt,createdAt,status,reviewStatus,
    payload:{format:HAZARD_CHUNK_FORMAT,generation,count:sequence,digest,tableIndex:tableIndex.finish(digest),rowIndex:rowIndex.finish(digest)}}};
}
const LEASE_MS = 10 * 60 * 1000;
// One transaction makes reclamation atomic with respect to other writers and readers.
async function reclaimHazardGenerations(db,run) {
  const runId=run.id;
  const tx=db.transaction(['hazardAnalysisRuns',HAZARD_CHUNKS,HAZARD_STAGING,HAZARD_RESET_ENTRIES],'readwrite');
  tx.done.catch(()=>{});
  try {
    const root=await tx.objectStore('hazardAnalysisRuns').get(runId);
    const keep=new Set(isChunkedHazardRun(root)?[root.payload.generation]:[]);
    const snapshotId=JSON.stringify([run.projectId,run.repoId]);
    const recovery=await tx.objectStore(HAZARD_RESET_ENTRIES).get(JSON.stringify([snapshotId,'hazardAnalysisRuns',runId]));
    if(isChunkedHazardRun(recovery?.value))keep.add(recovery.value.payload.generation);
    let lease=await tx.objectStore(HAZARD_STAGING).index('runId').openCursor(runId);
    while(lease){
      if(Date.now()-lease.value.touched<LEASE_MS)keep.add(lease.value.id);
      else await lease.delete();
      lease=await lease.continue();
    }
    let page=await tx.objectStore(HAZARD_CHUNKS).index('runId').openCursor(runId);
    while(page){if(!keep.has(page.value.generation))await page.delete();page=await page.continue();}
    await tx.done;
  }catch(error){try{tx.abort();}catch{}await tx.done.catch(()=>{});throw error;}
}
// Bound structured clones to 16 normal 16 KiB pages. Never wait for a timer,
// memory pressure or a token source inside a live IndexedDB transaction.
const WRITE_PAGES=16;
async function writePages(db,run,pages) {
  const {generation,sequence}=pages[0];
  const tx=db.transaction([HAZARD_CHUNKS,HAZARD_STAGING],'readwrite');
  tx.done.catch(()=>{});
  const pending=[tx.done];
  try {
    const leases=tx.objectStore(HAZARD_STAGING),store=tx.objectStore(HAZARD_CHUNKS);
    if(sequence && !await leases.get(generation))throw new Error('Hazard save staging expired. Retry saving.');
    const {id:runId,projectId,repoId,hazardMethod,architectureSnapshotHash}=run;
    pending.push(leases.put({id:generation,runId,projectId,repoId,hazardMethod,architectureSnapshotHash,touched:Date.now()}));
    for(const page of pages)pending.push(store.put(page));
    await Promise.all(pending);
  }catch(error){
    // A synchronous put failure also aborts requests that were already queued.
    try{tx.abort();}catch{}
    await Promise.allSettled(pending);
    throw error;
  }
}
export async function stageHazardRun(db,run,assertCurrent=()=>{},options={}) {
  let staged,generation;
  const pages=[];
  const flush=async()=>{
    check(options.signal);
    assertCurrent();
    await writePages(db,run,pages);
    const completed=pages[pages.length-1].sequence+1;
    pages.length=0;
    options.onProgress?.({completed,total:0});
    check(options.signal);
    assertCurrent();
  };
  try{
    for await(const entry of chunkHazardRun(run,{...options,yieldEveryPages:0})){
      assertCurrent();
      if(entry.chunk){
        if(options.beforeChunk)await options.beforeChunk();
        if(!generation){await reclaimHazardGenerations(db,run);generation=entry.chunk.generation;}
        pages.push(entry.chunk);
        if(pages.length===WRITE_PAGES)await flush();
      }else staged=entry.run;
    }
    if(pages.length)await flush();
    return staged;
  }catch(error){if(generation)await removeHazardGeneration(db,generation).catch(()=>{});throw error;}
}
export async function removeHazardGeneration(db,generation) {
  const tx=db.transaction([HAZARD_CHUNKS,HAZARD_STAGING],'readwrite');tx.done.catch(()=>{});
  await tx.objectStore(HAZARD_CHUNKS).delete(IDBKeyRange.bound(generation+':',generation+':\uffff'));
  await tx.objectStore(HAZARD_STAGING).delete(generation);await tx.done;
}
export async function publishHazardRun(db,run,metadata,assertCurrent=()=>{},expectedLegacy,expectedRevision,signal) {
  const tx=db.transaction(['hazardAnalysisRuns','runMetadata',HAZARD_CHUNKS,HAZARD_STAGING,HAZARD_RESET_ENTRIES],'readwrite');tx.done.catch(()=>{});
  const abort=()=>{try{tx.abort();}catch{}};signal?.addEventListener('abort',abort,{once:true});
  try{
    const roots=tx.objectStore('hazardAnalysisRuns'),old=await roots.get(run.id);
    // A fallback migration must not overwrite a save committed while its pages were staged.
    if(arguments.length===5){
      const current=await tx.objectStore('runMetadata').get(run.id);
      if(JSON.stringify(current)!==JSON.stringify(expectedLegacy)){
        await tx.done;if(isChunkedHazardRun(run))await removeHazardGeneration(db,run.payload.generation);return;
      }
    }
    if(isChunkedHazardRun(run) && run.payload.generation!==old?.payload?.generation){
      const lease=await tx.objectStore(HAZARD_STAGING).get(run.payload.generation);
      if(!lease)throw new Error('Hazard save staging expired. Retry saving.');
    }
    if(expectedRevision === null && old)throw Object.assign(Error('Saved analysis changed. Reload it before importing.'),{code:'HAZARD_REVISION_CONFLICT'});
    if(expectedRevision){
      const current=await tx.objectStore('runMetadata').get(run.id);
      if(current?.storageRevision!==expectedRevision)throw Object.assign(Error('Saved analysis changed. Reload it before saving edits.'),{code:'HAZARD_REVISION_CONFLICT'});
    }
    assertCurrent();
    const storageRevision=newHazardStorageRevision();
    await roots.put(run);await tx.objectStore('runMetadata').put({...metadata, storageRevision});
    if(isChunkedHazardRun(old) && old.payload.generation!==run?.payload?.generation){
      const snapshotId=JSON.stringify([old.projectId,old.repoId]);
      const recovery=await tx.objectStore(HAZARD_RESET_ENTRIES).get(JSON.stringify([snapshotId,'hazardAnalysisRuns',old.id]));
      if(recovery?.value?.payload?.generation!==old.payload.generation)await tx.objectStore(HAZARD_CHUNKS).delete(IDBKeyRange.bound(old.payload.generation+':',old.payload.generation+':\uffff'));
    }
    if(isChunkedHazardRun(run))await tx.objectStore(HAZARD_STAGING).delete(run.payload.generation);
    await tx.done;return storageRevision;
  }catch(error){try{tx.abort();}catch{}await tx.done.catch(()=>{});throw error;}
  finally{signal?.removeEventListener('abort',abort);}
}
export async function hydrateHazardRun(db,run,{signal,onProgress,assemblerFactory=createValueAssembler,tableOnly=false,onTablePaths}={}) {
  check(signal);
  if(!isChunkedHazardRun(run))return run;
  // Re-read the root and all its pages within one readonly snapshot. A replacing
  // writer/deleter cannot reclaim these pages until this transaction retires.
  const tx=db.transaction(['hazardAnalysisRuns',HAZARD_CHUNKS],'readonly');tx.done.catch(()=>{});
  const abort=()=>{try{tx.abort();}catch{}};
  signal?.addEventListener('abort',abort,{once:true});
  try {
    check(signal);
    run=await tx.objectStore('hazardAnalysisRuns').get(run.id);
    if(!isChunkedHazardRun(run)){await tx.done;return run;}
    const p=validateHazardDescriptor(run),assembler=assemblerFactory(),hash=sha256();
    if(tableOnly){
      let index;
      try { index=validateHazardTableIndex(p); }
      catch (error) { throw Object.assign(error,{code:'HAZARD_TABLE_INDEX_INVALID'}); }
      onTablePaths?.(index.paths);
      const store=tx.objectStore(HAZARD_CHUNKS);
      for(let start=0;start<index.pages.length;start+=16){
        check(signal);
        const selected=index.pages.slice(start,start+16);
        const parts=await Promise.all(selected.map(page=>store.get(hazardChunkKey(p.generation,page.sequence))));
        for(let i=0;i<parts.length;i++){
          const part=parts[i],page=selected[i];check(signal);
          if(!part || part.runId!==run.id || part.projectId!==run.projectId || part.repoId!==run.repoId || part.sequence!==page.sequence || part.digest!==page.digest || part.digest!==hazardChunkDigest(part.tokens))throw Error('Saved hazard table has a missing or damaged chunk.');
          for(const [from,to] of page.ranges){
            if(to>part.tokens.length)throw Error('Saved hazard table has an invalid token range.');
            for(let offset=from;offset<to;offset++)assembler.add(part.tokens[offset]);
          }
        }
        onProgress?.({completed:Math.min(start+16,index.pages.length),total:index.pages.length});
      }
      const value=assembler.finish();
      if(value?.id!==run.id || value?.projectId!==run.projectId || value?.repoId!==run.repoId)throw Error('Saved hazard identity does not match its table.');
      await tx.done;check(signal);return value;
    }

    // Range reads amortize IndexedDB round trips without fetching the full run.
    // Sixteen normal 16 KiB pages keep transient input bounded. The readonly
    // snapshot, per-page integrity checks and assembly order remain unchanged.
    const store=tx.objectStore(HAZARD_CHUNKS);
    for(let start=0;start<p.count;start+=16){
      check(signal);
      const end=Math.min(start+16,p.count);
      const parts=await store.getAll(IDBKeyRange.bound(hazardChunkKey(p.generation,start),hazardChunkKey(p.generation,end-1)),16);
      if(parts.length!==end-start)throw new Error('Saved hazard analysis has a missing or damaged chunk.');
      for(let index=0;index<parts.length;index++){
        check(signal);
        const sequence=start+index,part=parts[index];
        if(!part || part.runId!==run.id || part.projectId!==run.projectId || part.repoId!==run.repoId || part.sequence!==sequence || part.digest!==hazardChunkDigest(part.tokens))throw new Error('Saved hazard analysis has a missing or damaged chunk.');
        check(signal);
        hash.update(part.digest+'\n');for(const token of part.tokens)assembler.add(token);
        onProgress?.({completed:sequence+1,total:p.count});
      }
    }
    if(hash.digest('hex')!==p.digest)throw new Error('Saved hazard analysis failed integrity verification.');
    const value=assembler.finish();
    if(value?.id!==run.id || value?.projectId!==run.projectId || value?.repoId!==run.repoId)throw new Error('Saved hazard identity does not match its chunks.');
    await tx.done;check(signal);return value;
  }catch(error){try{tx.abort();}catch{}await tx.done.catch(()=>{});throw error;}
  finally{signal?.removeEventListener('abort',abort);}
}
export const hazardChunkSchema = HAZARD_SCHEMA[HAZARD_CHUNKS];
