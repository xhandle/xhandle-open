import {diagnosticMemory} from '../../lib/diagnosticResources';

const MiB=1024*1024;

export function desktopStpaCapacity() {
  const slots=typeof window!=='undefined' && window.xhandleDesktop?.stpaCapacity?.();
  return slots===16 || slots===8 ? slots : 0;
}

function reading() {
  const desktop=typeof window!=='undefined' && window.xhandleDesktop;
  const {heapUsedBytes,heapLimitBytes}=diagnosticMemory();
  // Keep the conservative cap unless the host recently confirmed spare RAM.
  // Even on large hosts reserve at least 30% of the renderer heap.
  const slots=desktopStpaCapacity();
  const desktopCap=slots===16 ? 10240 : slots===8 ? 2560 : 1280;
  const ceiling=desktop ? Math.min(desktopCap*MiB,heapLimitBytes*0.7) : heapLimitBytes*0.8;
  const ratio=heapUsedBytes && ceiling ? heapUsedBytes/ceiling : 0;
  return {slots,system:!!desktop?.memoryPressure?.(),ratio,heapUsedBytes};
}

export function underPressure() {
  const {system,ratio}=reading();
  return system || ratio>=1;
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

// One pause per run. Existing streams can finish and checkpoint while new
// requests wait for two consecutive clear samples, however long that takes.
export function scenarioPressureGate(signal,publish,high=underPressure) {
  let waiting,active=0,epoch=0,recoveryLimit=Infinity,clean=0;
  let adaptive=desktopStpaCapacity()>0;
  const queue=new Set();
  const check=()=>{if(signal?.aborted)throw new DOMException('STPA cancelled','AbortError');};
  const limit=(ratio,slots)=>Math.min(adaptive ? slots || 6 : Infinity,recoveryLimit,ratio>=0.9?1:ratio>=0.8?2:Infinity);
  const detail=()=>{
    const {heapUsedBytes,ratio,system,slots}=reading();
    const cap=limit(ratio,slots);
    return [system && 'System memory pressure',ratio>=1 && 'High app memory use',
      heapUsedBytes && Math.round(heapUsedBytes/MiB)+' MiB JS heap',
      Number.isFinite(cap) && 'Request limit '+cap+(recoveryLimit===cap && ratio<0.8 ? ' (memory recovery)' : '')].filter(Boolean).join(' · ');
  };
  async function drain() {
    epoch++;
    recoveryLimit=1;
    clean=0;
    const start=Date.now();
    let clear=0;
    while(clear<2){
      publish({indeterminate:true,statusLabel:'xHandle · Memory pressure',
        message:'New STPA work paused. Resuming automatically when memory recovers.',
        progressLabel:[detail(),active+' active',Math.floor((Date.now()-start)/1000)+'s paused'].filter(Boolean).join(' · ')});
      await wait(signal);
      clear=high()?0:clear+1;
    }
    publish({indeterminate:true,statusLabel:'xHandle · Resuming STPA',
      message:'Memory recovered. Resuming with one request at a time.',progressLabel:detail()});
  }
  async function ready() {
    check();
    if(!waiting && high()) waiting=drain().finally(()=>{waiting=undefined;});
    if(waiting) await waiting;
    check();
  }
  // The provider pool also throttles on rate limits. Apply this independent
  // cap at dispatch so retries and workers released together cannot surge.
  ready.acquire=async max=>{
    for(;;){
      await ready();
      check();
      const {ratio,slots}=reading();
      if(slots)adaptive=true;
      if(active<Math.min(max,limit(ratio,slots)))break;
      await new Promise((resolve,reject)=>{
        const wake=()=>{queue.delete(wake);signal?.removeEventListener('abort',abort);resolve();};
        const abort=()=>{queue.delete(wake);reject(new DOMException('STPA cancelled','AbortError'));};
        queue.add(wake);
        signal?.addEventListener('abort',abort,{once:true});
      });
    }
    active++;
    const admitted=epoch;
    return success=>{
      active--;
      if(admitted===epoch && Number.isFinite(recoveryLimit)){
        if(!success || reading().ratio>=0.8)clean=0;
        else if(++clean>=3){
          clean=0;
          recoveryLimit=recoveryLimit+1>=max?Infinity:recoveryLimit+1;
        }
      }
      for(const wake of queue)wake();
    };
  };
  ready.detail=detail;
  ready.paused=()=>!!waiting;
  return ready;
}
