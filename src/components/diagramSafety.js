import {diagramClassification} from './associatedHazardClassification';
import {functionalCatalogKey,functionalCatalogTraceId} from '../features/code-architecture-context/functionalModel';

const priority=['Mission/Reliability','Safety Related','Safety','Safety Critical'];
export function safetyBorder(level){
  const color=level==='Mission/Reliability'?'#facc15':level==='Safety Related'?'#f97316':'#ef4444';
  return '3px solid '+color;
}
function record(map,id,level){
  if(priority.indexOf(level)<=priority.indexOf(map.get(id)))return false;
  map.set(id,level);
  return true;
}
function levelFor(ids,id){
  return ids instanceof Map?ids.get(id):ids?.has(id)&&'Safety';
}
const normalized=value=>String(value??'').trim().replace(/\s+/g,' ').toLowerCase();
const from=/^(function\s*\(from\)|from function|source function|controller|function)$/;
const to=/^(function\s*\(to\)|to function|target function|controlled process)$/;
export const functionColumn=header=>from.test(normalized(header)) || to.test(normalized(header));

export function issueIndexes(register){
  const indexes=new Set();
  for(const risk of register||[]){
    for(const index of [risk?.sourceIndex,...(Array.isArray(risk?.sourceIndexes)?risk.sourceIndexes:[])]){
      if(Number.isInteger(Number(index)) && Number(index)>0)indexes.add(Number(index));
    }
  }
  return indexes;
}

export function projectSafetyLabels(summary,sourceIndexes,register){
  const labels=new Map(),issues=issueIndexes(register);
  if(!issues.size || !summary?.length)return labels;
  const headers=summary[0],columns=headers.map((h,i)=>functionColumn(h)?i:-1).filter(i=>i>=0);
  for(let i=1;i<summary.length;i++){
    const cells=summary[i];
    if(!issues.has(Number(sourceIndexes?.[i-1]??(i-1))+1) || !Array.isArray(cells))continue;
    const level=diagramClassification(headers,cells);
    for(const column of columns)if(normalized(cells[column]))record(labels,normalized(cells[column]),level);
  }
  return labels;
}

// Keep only relationship identifiers and endpoint labels, never evidence bodies.
export function diagramTargets(rows,sourceId,groupId){
  return rows.map((row,index)=>{
    const traces=[row.traceId,...(row.functionalModel?.sourceTraceIds||[])].filter(Boolean);
    const model=row.functionalAbstraction;
    if(model?.source?.id){
      traces.push(functionalCatalogTraceId(row,functionalCatalogKey(row)));
    }
    return {traces:sourceId?traces.flatMap(id=>[String(id),JSON.stringify([sourceId,String(id)])]):traces,
      ref:String(row.rowRef??index+1),ends:['from','to'].flatMap(side=>{
        const label=row[side+'Function']||row[side];
        if(!label)return [];
        const id=row[side+'NodeId']||'n:'+label;
        return [{id,label:normalized(label),...(groupId && {groupId:groupId(row,side)})}];
      })};
  });
}

export function safetyCollector(targets){
  const traces=new Map(),refs=new Map(),names=new Map(),elements=new Map(),matched=new Map();
  const add=(map,key,id)=>{
    if(!key)return;
    if(!map.has(key))map.set(key,new Set());
    map.get(key).add(id);
  };
  for(const target of targets)for(const end of target.ends){
    // Resolve citations against the original function, then return its
    // containing CSCI when the caller is displaying the interface overview.
    const result=end.groupId || end.id;
    for(const trace of target.traces)add(traces,trace,result);
    add(refs,target.ref,result);
    add(elements,'cba-row-'+target.ref,result);
    add(elements,end.id,result);
    add(names,end.label,result);
  }

  function consume(headers){
    const fields=headers.map(normalized);
    const getter=name=>fields.indexOf(name);
    const trace=getter('trace id'),sources=getter('source trace ids'),scenario=getter('uca / sd id');
    const ref=getter('architecture row ref'),element=getter('architecture element id'),symbols=getter('source symbols');
    const endpoints=fields.map((h,i)=>functionColumn(h)?i:-1).filter(i=>i>=0);
    return cells=>{
      if(!Array.isArray(cells))return;
      const level=diagramClassification(fields,cells);
      if(!priority.includes(level))return;
      const mark=(map,key)=>map.get(key)?.forEach(id=>record(matched,id,level));
      const direct=String(cells[trace]||'').trim(),cited=String(cells[sources]||'').trim();
      if(direct)mark(traces,direct);
      if(cited)for(const id of cited.split(/;\s*/))mark(traces,id.trim());
      // Never fall back to a shared name when a source-specific citation exists.
      if(direct || cited || cells[scenario])return;
      if(cells[ref] || cells[element]){
        for(const key of String(cells[ref]||'').split(/[,;|\n]/))mark(refs,key.trim());
        for(const key of String(cells[element]||'').split(/[,;|\n]/))mark(elements,key.trim());
        return;
      }
      for(const column of endpoints)mark(names,normalized(cells[column]));
      for(const name of String(cells[symbols]||'').split(/[,;|\n]/))mark(names,normalized(name));
    };
  }
  return {consume,matched};
}

// Compact views omit function nodes, so follow the original layout tree.
// Stop at an equal or higher priority ancestor, including cycles in saved layouts.
export function safetyAncestors(nodes,visibility,ids){
  const groups=new Map();
  if(!ids.size)return groups;
  const byId=new Map(nodes.map(node=>[node.id,node]));
  for(const id of ids.keys()){
    const node=byId.get(id);
    if(node?.type!=='bidirectional' || node.data?.boundaryEndpoint || !visibility.get(id))continue;
    let parent=byId.get(node.parentNode);
    while(parent?.type==='groupBox' && record(groups,parent.id,levelFor(ids,id))){
      parent=byId.get(parent.parentNode);
    }
  }
  return groups;
}

export function markSafetyNodes(nodes,matches,groups){
  return nodes.map(node=>{
    const linked=node.type==='groupBox' ? levelFor(groups,node.id) :
      node.type==='bidirectional' && !node.data?.boundaryEndpoint && matches(node,normalized(node.data?.label));
    return linked ? {...node,data:{...node.data,safetyIssue:true,safetyLevel:linked===true?'Safety':linked}} : node;
  });
}
