import {digestText} from '../code-architecture-context/codeSourceAcquisition';

// Keep the exact order and include owned evidence beyond the prompt sample.
// Only one batch of serialized rows is needed at a time.
export async function contextIdentity(context,signal){
  if(!Array.isArray(context.ownedRows))return JSON.stringify(context);
  const {ownedRows,...boundary}=context;
  const batches=[];
  for(let i=0;i<ownedRows.length;i+=32){
    if(signal?.aborted)throw new DOMException('Automatic update stopped','AbortError');
    batches.push(await digestText(JSON.stringify(ownedRows.slice(i,i+32))));
  }
  return digestText(JSON.stringify([boundary,batches]));
}

// Only the foreground scheduler may publish. Keep a separate slot per path
// so a changed job can never race an earlier write to the same checkpoint.
export function createAnalysisLookahead({prepare,analyze,signal,limit=()=>1}) {
  const pending=new Map();
  const stats={started:0,reused:0,discarded:0};
  const background=()=>[...pending.values()].filter(entry=>!entry.foreground);
  const slots=()=>Math.max(0,limit()-background().length);
  const key=args=>JSON.stringify([args.scope,args.observation.targetSha,args.change]);
  const controller=new AbortController();
  const abort=()=>controller.abort();
  if(signal?.aborted)abort();
  signal?.addEventListener('abort',abort,{once:true});
  const check=()=>{if(controller.signal.aborted)throw new DOMException('Automatic update stopped','AbortError');};
  const context=async args=>{check();const value=await prepare({...args,signal:controller.signal});check();return value;};
  return {
    start(args,assess) {
      if(controller.signal.aborted || !slots() || pending.has(args.change.path))return;
      const entry={key:key(args),root:args.baseRows?.root};
      pending.set(args.change.path,entry);
      stats.started++;
      entry.promise=(async()=>{
        if(assess){
          entry.verdict=Promise.resolve().then(()=>{check();return assess({...args,signal:controller.signal});});
          const verdict=await entry.verdict;
          check();
          if(verdict.decision!=='analyze')return {skipped:true};
        }
        const preparedContext=await context(args);
        entry.context=await contextIdentity(preparedContext,controller.signal);
        check();
        // Capacity may fall while evidence is loading. Keep foreground work
        // available even if a speculative request can no longer start.
        const dispatched=background().filter(item=>item.dispatched).length;
        if(!entry.foreground && dispatched>=limit()){
          pending.delete(args.change.path);
          stats.discarded++;
          return {skipped:true};
        }
        entry.dispatched=true;
        const result=await analyze({...args,signal:controller.signal,preparedContext,onProgress:()=>{}});
        check();return {result};
      })().catch(error=>({error})); // Never leave a rejected speculative promise unhandled.
    },
    async assessment(args){
      const entry=pending.get(args.change.path);
      // Only reuse a verdict for the exact immutable graph it was based on.
      if(!entry?.verdict || !entry.root || entry.root!==args.baseRows?.root || entry.key!==key(args))return;
      try{return await entry.verdict;}catch{check();return undefined;}
    },
    async promote(path,needsAnalysis){
      const entry=pending.get(path);
      if(!entry)return;
      if(needsAnalysis){entry.foreground=true;return;}
      const outcome=await entry.promise;
      check();
      pending.delete(path);
      if(outcome.skipped)stats.reused++;
      else stats.discarded++;
    },
    async consume(args) {
      check();
      const entry=pending.get(args.change.path);
      if(entry){
        const preparedContext=await context(args);
        const outcome=await entry.promise;
        pending.delete(args.change.path);
        check();
        if(outcome.skipped)return analyze({...args,signal:controller.signal,preparedContext});
        const matches=entry.key===key(args) && entry.context===await contextIdentity(preparedContext,controller.signal);
        check();
        if(matches){
          if(outcome.error)throw outcome.error;
          stats.reused++;
          return outcome.result;
        }
        stats.discarded++;
        return analyze({...args,signal:controller.signal,preparedContext});
      }
      return analyze({...args,signal:controller.signal});
    },
    async close(){
      abort();
      signal?.removeEventListener('abort',abort);
      await Promise.all([...pending.values()].map(entry=>entry.promise));
      stats.discarded+=pending.size;
      pending.clear();
    },
    get available(){return slots();},
    has(path){return pending.has(path);},
    get progress(){return {...stats,pending:pending.size};},
  };
}

// Stop at the first unfinished dependency. A single traversal from current
// also rules out every path in its dependency chain, including cycles.
export function* independentCandidates(current,pending,dependencies,eligible=pending){
  if(!eligible.length)return;
  const blockers=new Set(pending);
  blockers.add(current);
  const reachable=new Set([current]);
  for(const path of reachable){
    for(const target of dependencies.get(path)||[])reachable.add(target);
  }
  for(const path of eligible){
    if(reachable.has(path))continue;
    const seen=new Set([path]);
    let blocked=false;
    search: for(const node of seen){
      for(const target of dependencies.get(node)||[]){
        if(target!==path && blockers.has(target)){blocked=true;break search;}
        seen.add(target);
      }
    }
    if(!blocked)yield path;
  }
}

export function independentLookahead(current,pending,dependencies){
  return independentCandidates(current,pending,dependencies).next().value;
}
