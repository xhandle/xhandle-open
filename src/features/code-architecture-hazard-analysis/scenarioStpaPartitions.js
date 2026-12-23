// Reserve room for reasoning and seven decisions per action. Relationship
// count is a planning heuristic, not an action quota or a coverage claim.
export const scenarioRowLimit = tokens => Math.max(1,Math.floor(tokens/100));

export const initialSubdivisions=4;

// Only change the ordered queue after the worker pool has settled. Addresses
// in IndexedDB must stay stable even when an earlier request is subdivided.
export function scenarioPartitions(jobs) {
  const roots=jobs.length;
  // Every split strictly reduces the number of relationships in each child.
  // Even a restored tree can have at most one leaf per input occurrence.
  const maximum=jobs.reduce((total,j)=>total+j.selection.ids.length-1,0);
  const splits=[], reasons=[];
  jobs.forEach((job,i)=>{job.slot=i;});
  function divide(i,reason) {
    const parent=jobs[i];
    if (!parent || !Number.isInteger(i) || splits.length>=maximum || parent.selection.ids.length<2) throw Error('Invalid STPA subdivision checkpoint.');
    const children=parent.bisect().map((part,n)=>({...parent,...part,slot:roots+2*splits.length+n}));
    splits.push(i);
    reasons.push(reason || null);
    if (reason) for (const child of children) child.selection.parentFailure=reason;
    jobs.splice(i,1,...children);
    return children;
  }
  return {roots,splits,reasons,divide,restore(indices=[],feedback=[]) {
    if (!Array.isArray(indices)) throw Error('Invalid STPA subdivision checkpoint.');
    indices.forEach((i,n)=>divide(i,feedback[n]));
  }};
}

export function shiftLaterEntries(map,index) {
  if (!map) return;
  map.delete(index);
  for (const key of [...map.keys()].filter(k=>k>index).sort((a,b)=>b-a)) {
    const value=map.get(key);
    map.delete(key);
    map.set(key+1,value?.index===key ? {...value,index:key+1} : value);
  }
}
