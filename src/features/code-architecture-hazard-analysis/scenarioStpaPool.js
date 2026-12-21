// Only independent parts enter this pool. Publication stays in plan order.
export function scenarioConcurrency(value) {
  return [4,6,8,16].includes(Number(value)) ? Number(value) : 4;
}

export async function runScenarioPool(indices, generate, signal, isolated = () => false, ceiling=4) {
  const max=scenarioConcurrency(ceiling);
  let limit=2, next=0, stopped=false, epoch=0, clean=0;
  const active=new Set();
  const errors=new Map();
  const capacity=message=>{
    if (/rate limit|throttl|429|overload/i.test(message)) {
      epoch++;
      clean=0;
      limit=1;
    }
  };
  const start=index=>{
    const admitted=epoch;
    const task=Promise.resolve().then(()=>generate(index,capacity)).then(()=>{
      // Ignore successes already in flight when a throttle was observed.
      if (admitted===epoch && (!epoch || ++clean>=3)) {
        limit=Math.min(max,limit+1);
        clean=0;
      }
    }).catch(error=>{
      clean=0;
      if (!isolated(error)) stopped=true;
      errors.set(index,error);
    }).finally(()=>active.delete(task));
    active.add(task);
  };
  while (active.size || (!stopped && !signal?.aborted && next<indices.length)) {
    while (!stopped && !signal?.aborted && next<indices.length && active.size<limit) {
      start(indices[next++]);
    }
    if (active.size) await Promise.race(active);
  }
  return errors;
}
