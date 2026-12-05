import {hazardJsonSize} from './hazardJson';
// Run-local structural identities. Parent keys contain child IDs, never an
// expanded JSON subtree. Object memoization visits shared DAG nodes once;
// structural interning also recognizes independently restored equal evidence.
export function createHazardEvidenceGraph() {
  const objects=new WeakMap(),keys=new Map(),strings=new Map(),nodes=[];
  const visiting=new WeakSet();
  const intern=value=>{
    if(typeof value==='string'){
      if(!strings.has(value)){strings.set(value,nodes.length);nodes.push({value,size:hazardJsonSize(value)});}
      return strings.get(value);
    }
    if(value && typeof value==='object' && objects.has(value))return objects.get(value);
    if(value && typeof value==='object' && visiting.has(value))throw new TypeError('Circular hazard evidence');
    let children,key,size;
    const object=value!==null && typeof value==='object';
    if(object){
      visiting.add(value);
      children=Array.isArray(value)?Array.from(value,intern):Object.entries(value).map(([name,item])=>[name,intern(item)]);
      key=JSON.stringify([Array.isArray(value)?'array':'object',children]);
      size=2+children.reduce((sum,entry,index)=>sum+(index?1:0)+(Array.isArray(value)?nodes[entry].size:JSON.stringify(entry[0]).length+1+nodes[entry[1]].size),0);
      visiting.delete(value);
    }else{
      key=`${typeof value}:${String(value)}`;
      size=JSON.stringify(value)?.length || 0;
    }
    if(!keys.has(key)){keys.set(key,nodes.length);nodes.push({value,children,size:Math.min(Number.MAX_SAFE_INTEGER,size)});}
    const id=keys.get(key);if(object)objects.set(value,id);return id;
  };
  const compact=(context,interfaces)=>{
    const roots=[intern(context),...interfaces.map(intern)],counts=new Map(),reachable=new Set();
    const edges=node=>node.children?(Array.isArray(node.value)?node.children:node.children.map(([,id])=>id)):[];
    const discover=id=>{if(reachable.has(id))return;reachable.add(id);for(const child of edges(nodes[id]))discover(child);};
    for(const id of roots){discover(id);counts.set(id,(counts.get(id)||0)+1);}
    // Child IDs precede parent IDs. Propagate multiplicity without expanding
    // every occurrence of a repeated subtree.
    for(const id of [...reachable].sort((a,b)=>b-a))for(const child of edges(nodes[id]))counts.set(child,Math.min(2,(counts.get(child)||0)+(counts.get(id)||0)));
    const evidence={},references=new Map(),encoded=new Map();
    const encode=(id,inline=false)=>{
      const node=nodes[id];
      if(!inline && node.size>=1024 && counts.get(id)>1){
        if(!references.has(id)){const ref=`E${references.size+1}`;references.set(id,ref);evidence[ref]=encode(id,true);}
        return {$evidenceRef:references.get(id)};
      }
      if(encoded.has(id))return encoded.get(id);
      const value=node.children?(Array.isArray(node.value)?node.children.map(child=>encode(child)):Object.fromEntries(node.children.map(([name,child])=>[name,encode(child)]))):node.value;
      encoded.set(id,value);return value;
    };
    return {context:encode(roots[0]),interfaces:roots.slice(1).map(id=>encode(id)),evidence};
  };
  return {identity:intern,compact};
}
