// Apply a supplied responsibility catalog after discovering local and configuration roles.
// The longest matching source prefix wins. Ambiguous ownership requires explicit review.
export function allocateDomains(roles,edges,callers,{domains,external='External Interfaces',components={}}) {
  const paths=new Map(callers.map(([id,path])=>[id,path]));
  const rules=Object.entries(domains).flatMap(([domain,prefixes])=>{
    if(!domain.trim() || !Array.isArray(prefixes))throw Error('Invalid domain catalog');
    return prefixes.map(prefix=>({prefix,domain}));
  }).sort((a,b)=>b.prefix.length-a.prefix.length);
  if(new Set(rules.map(r=>r.prefix)).size!==rules.length)throw Error('Duplicate source prefix');
  const visible=new Set(edges.flatMap(e=>[e.from,e.to]));
  const owners=new Map();
  function assign(key,choices){
    const unique=new Set(choices);
    if(unique.size!==1||unique.has(undefined))throw Error('Review domain ownership for '+key);
    owners.set(key,choices[0]);
  }
  for(const role of roles){
    if(!visible.has(role.key))continue;
    if(role.path[0]==='External')assign(role.key,[external]);
    else if(role.callers.length)assign(role.key,role.callers.map(id=>
      rules.find(r=>paths.get(id)?.startsWith(r.prefix))?.domain));
  }
  for(const role of roles){
    if(!visible.has(role.key)||owners.has(role.key))continue;
    const parents=edges.flatMap(e=>{
      if(e.basis==='launch parameter file'&&e.from===role.key)return [owners.get(e.to)];
      if(e.basis?.startsWith('Distinct local operation')&&e.to===role.key)return [owners.get(e.from)];
      return [];
    });
    assign(role.key,parents);
  }
  for(const role of roles){
    if(!owners.has(role.key))continue;
    const domain=owners.get(role.key);
    const original=role.path[2];
    const names=components[domain];
    const component=names&&Object.prototype.hasOwnProperty.call(names,original)?names[original]:original;
    role.path=[role.path[0],domain,component];
  }
}
