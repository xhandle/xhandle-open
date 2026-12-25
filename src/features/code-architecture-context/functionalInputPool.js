import createFunctionalInputWorker from './createFunctionalInputWorker';

// Send only fingerprint inputs. Keep a single batch per worker in flight and
// fall back to cooperative local validation if workers are unavailable.
export function requestInputWorker(worker, payload, count, signal, allowDeferredRows = false) {
  return new Promise((resolve,reject)=>{
    function fail() { finish(null); }
    function finish(keys) {
      clearTimeout(timer);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      signal?.removeEventListener('abort',fail);
      if (Array.isArray(keys) && keys.length === count && keys.every(key => typeof key === 'string' || (allowDeferredRows && key === null))) resolve(keys);
      else reject(new Error('Unable to validate saved relationships in worker.'));
    }
    const timer=setTimeout(fail,30000);
    signal?.addEventListener('abort',fail,{once:true});
    worker.onmessage = event => finish(event.data);
    worker.onerror = worker.onmessageerror = fail;
    try { worker.postMessage(payload); } catch { fail(); }
  });
}

export async function prepareInputKeys(rows, {signal, input, local, cache, onProgress}) {
  const desktop = typeof window !== 'undefined' && window.xhandleDesktop;
  const capacity = desktop?.stpaCapacity?.() || 0;
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency || 2;
  const width = typeof Worker === 'undefined' ? 1 : Math.max(1,Math.min(capacity>=16 ? 8 : 2, Math.floor(cores/2)));
  let next=0, done=0, failed=false;
  async function lane(id) {
    let worker;
    try {
      if (typeof Worker !== 'undefined') {
        try { worker=createFunctionalInputWorker(); } catch { /* local fallback */ }
      }
      while (next < rows.length && !failed) {
        if (signal?.aborted) throw new DOMException('Project load cancelled.','AbortError');
        if (id && (!worker || desktop?.memoryPressure?.())) return;
        const batch=rows.slice(next,next+64);
        next+=batch.length;
        let keys;
        if (worker) {
          try { keys=await requestInputWorker(worker,batch.map(input),batch.length,signal); }
          catch { worker.terminate(); worker=null; }
        }
        if (signal?.aborted) throw new DOMException('Project load cancelled.','AbortError');
        if (keys) batch.forEach((row,i)=>cache.set(row,keys[i]));
        else for (const row of batch) cache.set(row,await local(row));
        done+=batch.length;
        onProgress(done/rows.length);
      }
    } catch (error) {
      failed=true;
      throw error;
    } finally { worker?.terminate(); }
  }
  await Promise.all(Array.from({length:width},(_,i)=>lane(i)));
}
