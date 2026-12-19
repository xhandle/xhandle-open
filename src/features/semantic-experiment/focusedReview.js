// Review every high-risk item plus a reproducible spread of routine items.
// The full population still passes through structural and trace validation.
export function focusReview(rows,priority,stratum,limit) {
  const selected=new Set(), buckets=new Map();
  for(const row of rows){
    if(priority(row)){selected.add(row);continue;}
    const key=stratum(row);
    if(!buckets.has(key))buckets.set(key,[]);
    buckets.get(key).push(row);
  }
  let remaining=limit;
  for(let depth=0;remaining>0 && buckets.size;depth++){
    for(const [key,items] of buckets){
      if(depth>=items.length){buckets.delete(key);continue;}
      selected.add(items[depth]);
      if(!--remaining)break;
    }
  }
  return rows.filter(row=>selected.has(row));
}

// A port reference identifies its local owner even for inbound subscriptions.
// Shared launch metadata alone cannot replace a source operation.
export function portOwners(ports,ledger){
  const owners=new Map();
  for(const p of ports)for(const ref of p.refs){
    if(ledger[ref-1]?.evidence.kind!=='interface' && !p.operations?.includes(ref))continue;
    if(!owners.has(ref))owners.set(ref,new Set());
    owners.get(ref).add(p.role);
    if(p.useRole)owners.get(ref).add(p.useRole);
  }
  return owners;
}

export function outputField(excerpt=''){
  return excerpt.match(/([\w]+(?:\.|->)[\w]+)\s*=(?!=)/)?.[1];
}

// Leave room for instructions, profile guidance and retry text. Measure the
// serialized payload because role names, source excerpts and escaping vary.
export function reviewBatches(items, project = rows => rows, limit = 50000) {
  const data = project(items);
  if (JSON.stringify(data).length <= limit) return [data];
  if (items.length < 2) throw Error('Single review item exceeds request budget');
  const middle = Math.ceil(items.length / 2);
  return [...reviewBatches(items.slice(0,middle),project,limit),
    ...reviewBatches(items.slice(middle),project,limit)];
}

export function overviewBatches(overview, limit = 50000) {
  if (JSON.stringify(overview).length <= limit) return [overview];
  const {catalog,flows,disconnected} = overview;
  const totals = {components:catalog.length,flows:flows.length,disconnected:disconnected.length};
  const rows = [
    ...flows.map(row=>['flows',row]),
    ...catalog.flatMap(([domain,component,names])=>names.map(name=>['catalog',[domain,component,name]])),
    ...disconnected.map(name=>['disconnected',name])
  ];
  return reviewBatches(rows, part=>{
    const result = {partial:true,totals,catalog:[],flows:[],disconnected:[]};
    for (const [key,value] of part) {
      if (key !== 'catalog') {result[key].push(value);continue;}
      const [domain,component,name] = value;
      const last = result.catalog.at(-1);
      if (last && last[0]===domain && last[1]===component) last[2].push(name);
      else result.catalog.push([domain,component,[name]]);
    }
    return result;
  },limit);
}
