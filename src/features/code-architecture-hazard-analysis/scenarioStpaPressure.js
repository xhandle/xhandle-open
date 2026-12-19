import {diagnosticMemory} from '../../lib/diagnosticResources';

const MiB=1024*1024;

// A pressure notification is advisory and contains no system or project data.
// Older shells and browsers still get the heap check when available.
export function underPressure() {
  const desktop=typeof window!=='undefined' && window.xhandleDesktop;
  if (desktop?.memoryPressure?.()) return true;
  const {heapUsedBytes,heapLimitBytes}=diagnosticMemory();
  if (!heapUsedBytes || !heapLimitBytes) return false;
  const ceiling=desktop ? Math.min(1280*MiB,heapLimitBytes*0.7) : heapLimitBytes*0.8;
  return heapUsedBytes>=ceiling;
}

function wait(signal) {
  return new Promise((resolve,reject)=>{
    const cancel=()=>{
      clearTimeout(timer);
      reject(new DOMException('STPA cancelled','AbortError'));
    };
    const timer=setTimeout(()=>{
      signal?.removeEventListener('abort',cancel);
      resolve();
    },2500);
    signal?.addEventListener('abort',cancel,{once:true});
    if(signal?.aborted) cancel();
  });
}

// All workers share one wait. Keep receiving and checkpointing in-flight replies
// while holding back new requests, retries, and large report allocations.
export function scenarioPressureGate(signal,publish,high=underPressure) {
  let waiting,stopped;
  async function drain() {
    publish({indeterminate:true,statusLabel:'xHandle · Memory pressure',
      message:'Pausing new STPA work while memory is low. Work will resume automatically.'});
    let clear=0;
    for(let polls=0;polls<48;polls++){
      await wait(signal);
      clear=high()?0:clear+1;
      if(clear>=2) return;
    }
    stopped=Error('STPA stopped after two minutes of high memory pressure. Free memory before resuming. The previous saved analysis is unchanged.');
    throw stopped;
  }
  return async function ready() {
    if(signal?.aborted) throw new DOMException('STPA cancelled','AbortError');
    if(stopped) throw stopped;
    if(!waiting && high()) waiting=drain().finally(()=>{waiting=undefined;});
    if(waiting) await waiting;
  };
}
