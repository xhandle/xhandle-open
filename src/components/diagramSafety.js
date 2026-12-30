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

function eachTargetLink(targets, accept) {
  for (const target of targets) for (const end of target.ends) {
    const id = end.groupId || end.id;
    for (const trace of target.traces) accept('trace', trace, id);
    accept('row', target.ref, id);
    accept('element', 'cba-row-' + target.ref, id);
    accept('element', end.id, id);
    accept('name', end.label, id);
  }
}

const safetyLinkKey = (type, value) => `${type}:${value}`;

export function createSafetyLinkReader(headers) {
  const fields = headers.map(normalized);
  const trace = fields.indexOf('trace id');
  const sources = fields.indexOf('source trace ids');
  const scenario = fields.indexOf('uca / sd id');
  const ref = fields.indexOf('architecture row ref');
  const element = fields.indexOf('architecture element id');
  const symbols = fields.indexOf('source symbols');
  const endpoints = fields.flatMap((field, index) => functionColumn(field) ? [index] : []);
  return (cells, accept) => {
    if (!Array.isArray(cells)) return;
    const level = diagramClassification(fields, cells);
    if (!priority.includes(level)) return;
    const direct = String(cells[trace] || '').trim();
    const cited = String(cells[sources] || '').trim();
    const add = (type, value) => { if (value) accept(safetyLinkKey(type, value), level); };
    add('trace', direct);
    if (cited) for (const id of cited.split(/;\s*/)) add('trace', id.trim());
    // A source-specific citation takes precedence over shared function names.
    if (direct || cited || cells[scenario]) return;
    if (cells[ref] || cells[element]) {
      for (const value of String(cells[ref] || '').split(/[,;|\n]/)) add('row', value.trim());
      for (const value of String(cells[element] || '').split(/[,;|\n]/)) add('element', value.trim());
      return;
    }
    for (const column of endpoints) add('name', normalized(cells[column]));
    for (const name of String(cells[symbols] || '').split(/[,;|\n]/)) add('name', normalized(name));
  };
}

export function createDiagramSafetyIndex(headers) {
  const links = new Map();
  const read = createSafetyLinkReader(headers);
  let bytes = 0, full = false;
  const accept = (key, level) => {
    if (full) return;
    if (!links.has(key)) bytes += 128 + key.length * 2;
    if (bytes > 4 * 1024 * 1024) {
      full = true;
      links.clear();
    } else record(links, key, level);
  };
  return {add: cells => { if (!full) read(cells, accept); }, finish: () => full ? null : links};
}

export function levelsForDiagramTargets(index, targets) {
  const matched = new Map();
  eachTargetLink(targets, (type, value, id) => {
    const level = index.get(safetyLinkKey(type, value));
    if (level) record(matched, id, level);
  });
  return matched;
}

export function safetyCollector(targets) {
  const links = new Map(), matched = new Map();
  eachTargetLink(targets, (type, value, id) => {
    if (!value) return;
    const key = safetyLinkKey(type, value);
    if (!links.has(key)) links.set(key, new Set());
    links.get(key).add(id);
  });
  function consume(headers) {
    const read = createSafetyLinkReader(headers);
    const mark = (key, level) => links.get(key)?.forEach(id => record(matched, id, level));
    return cells => read(cells, mark);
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
