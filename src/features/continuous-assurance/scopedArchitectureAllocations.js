const key=(file,name)=>JSON.stringify([file,name]);
const levels=['subsystem','csci','csc','csu'];
export function rememberExplicitAllocations(allocations,row) {
  if(row.lineage?.status==='historical')return;
  for(const side of ['from','to']){
    const value=row[side+'Architecture'];
    if(!value || !['subsystem','csci','csc'].every(level=>typeof value[level]==='string'&&value[level].trim()))continue;
    const identity=key(row[side+'File'],row[side]),existing=allocations.get(identity);
    if(existing===null)continue;
    if(existing && levels.some(level=>existing[level]!==value[level]))allocations.set(identity,null);
    else if(!existing)allocations.set(identity,value);
  }
}
export function preserveExplicitAllocations(rows,entries=[]) {
  const allocations=new Map(entries);
  return rows.map(row=>{
    const result={...row};
    for(const side of ['from','to']){
      const saved=allocations.get(key(row[side+'File'],row[side]));
      if(saved)result[side+'Architecture']={...saved};
    }
    return result;
  });
}
