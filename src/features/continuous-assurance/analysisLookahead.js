// One speculative file plus the foreground file. Publication stays with the
// dependency scheduler; this helper never writes the live architecture.
export function createAnalysisLookahead({prepare,analyze,signal}) {
  let pending=null;
  const key=args=>JSON.stringify([args.scope,args.observation.targetSha,args.change]);
  const controller=new AbortController();
  const abort=()=>controller.abort();
  if(signal?.aborted)abort();
  signal?.addEventListener('abort',abort,{once:true});
  const check=()=>{if(controller.signal.aborted)throw new DOMException('Automatic update stopped','AbortError');};
  const context=async args=>{check();const value=await prepare({...args,signal:controller.signal});check();return value;};
  return {
    start(args) {
      if(pending||controller.signal.aborted)return;
      const entry={key:key(args)};
      pending=entry;
      entry.promise=(async()=>{
        const preparedContext=await context(args);
        entry.context=JSON.stringify(preparedContext);
        const result=await analyze({...args,signal:controller.signal,preparedContext,onProgress:()=>{}});
        check();return {result};
      })().catch(error=>({error})); // Never leave a rejected speculative promise unhandled.
    },
    async consume(args) {
      check();
      if(pending?.key===key(args)){
        const entry=pending;
        const preparedContext=await context(args);
        const outcome=await entry.promise;
        pending=null;
        check();
        if(entry.context===JSON.stringify(preparedContext)){
          if(outcome.error)throw outcome.error;
          return outcome.result;
        }
        return analyze({...args,signal:controller.signal,preparedContext});
      }
      return analyze({...args,signal:controller.signal});
    },
    async close(){abort();signal?.removeEventListener('abort',abort);if(pending)await pending.promise;pending=null;},
    get busy(){return !!pending;},
  };
}

// A candidate must have no unfinished dependencies, and no dependency path in
// either direction connecting it to the foreground file (including cycles).
export function independentLookahead(current,pending,dependencies) {
  const reaches=(from,to,seen=new Set())=>{
    if(from===to)return true;
    if(seen.has(from))return false;
    seen.add(from);
    return [...(dependencies.get(from)||[])].some(next=>reaches(next,to,seen));
  };
  return pending.find(path=>path!==current && !reaches(current,path) && !reaches(path,current) &&
    !pending.some(other=>other!==path && reaches(path,other)));
}
