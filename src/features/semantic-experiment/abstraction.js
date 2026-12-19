import {focusReview,overviewBatches,reviewBatches} from './focusedReview';
import { compileEdges, label } from './catalogFirst';
import { serialize,index } from './catalog';

const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const batches=(xs,n)=>Array.from({length:Math.ceil(xs.length/n)},(_,i)=>xs.slice(i*n,i*n+n));
const hierarchy='Design the top level of a functional architecture. Inputs are [id,source area,package,representative behaviors]. A CSCI is a major enduring system capability. Group related responsibilities across packages. Libraries, algorithms, utilities, steps, data types and deployments belong below this level. Use concise conventional systems engineering names. Separate fundamentally distinct missions. When supported by source areas and behavior, distinguish sensor acquisition and signal conditioning from perception and inference. No predetermined count. Assign each numeric id once. Return {"groups":[["capability",[1,2]]]} only.';
const components='Organize behaviors [numeric id,behavior] by cohesive functional responsibility inside the given major capabilities. Each CSC is a short noun phrase below the CSCI, above individual behaviors. Avoid package labels, implementation classes and giant catchalls. Use each numeric id exactly once. Never combine ids from different capabilities. Return {"groups":[["responsibility",[1,2]]]}.';
const repair='Assess calls with nearby source and prior siblings. Return {"rows":[[ref,"I","reason"],[ref,"R","reason"],[ref,"L","verb phrase","reason"]]}. I only for clear implementation details (including local instrumentation), R for unresolved targets or uncertainty, L only for a distinct local operation with a supplied declaration when allowLocal is true. Treat comparable sibling outputs consistently. Use L for individually declared operations producing independent fields of a command or result, even under one owner. Never interpret plugin interface as concrete binding. Cover every ref once. Reasons under 120 characters.';
const merge='Find equivalent functional exchanges in each group [from,to,kind,items]. Each item [id,action,detail,source expression]. Combine repetitions and implementation steps representing the same functional exchange. Preserve distinct payloads, conditions, outcomes, timing, commands and inferred vs established meaning. Never combine groups. Return {"groups":[[[1,2],"short shared verb phrase","shared meaning including limitations"]]} only for merges. Omit singletons. Never reuse an id.';
const review='Independently critique the proposed architecture for incorrect abstraction, missing responsibilities, misplaced functions, unsupported paths and duplication. Global input covers capabilities, CSCs, behaviors and directed counts. If partial is true, review only the supplied slice and never infer missing connections from omissions. Detail input is a partial edge batch, never infer absence elsewhere from it. Return {"issues":["short specific engineering finding"]} with at most eight concrete findings. Cite relevant IDs or names. Distinguish static evidence from deployment.';
export function assignments(result,ids,parents){
  const pending=new Set(ids),map=new Map();
  for(const [name,members] of result.groups){
    check(label(name)&&Array.isArray(members)&&members.length,'Invalid responsibility');
    for(const id of members){
      check(pending.delete(id)&&(!parents||parents.get(id)===parents.get(members[0])),'Repeated, misplaced or unknown id '+id);
      map.set(id,name);
    }
  }
  check(!pending.size,'Missing ids '+[...pending].join(','));
  return map;
}

export function combine(edges,proposals){
  const used=new Set(),first=new Map();
  for(const [ids,action,details] of proposals){
    check(Array.isArray(ids)&&ids.length>1&&label(action)&&label(details),'Invalid consolidation');
    const members=ids.map(i=>edges[i-1]),base=members[0];
    ids.forEach((id,i)=>{
      const e=members[i];
      check(Number.isInteger(id)&&e&&!used.has(id)&&e.from===base.from&&e.to===base.to&&e.kind===base.kind&&
        e.basis==='previous source classification'&&!e.screening&&!e.channel,'Invalid merge '+id);
      used.add(id);
    });
    first.set(Math.min(...ids),{...base,action,details,original:ids,basis:'semantic consolidation',
      refs:[...new Set(members.flatMap(e=>e.refs))].sort((a,b)=>a-b)});
  }
  return edges.flatMap((e,i)=>first.has(i+1)?[first.get(i+1)]:used.has(i+1)?[]:[{...e,original:[i+1]}]);
}

export async function abstractGraph(scan,{run,ask,requests}){
  const {prior,probes}=scan.abstraction;
  const {interfaces,callers}=scan;
  const roles=prior.roles.map(r=>({...r,path:[...r.path]})),keys=new Map(roles.map(r=>[r.key,r]));
  const ledger=prior.ledger.map(x=>({...x,interactions:[]}));
  const edges=prior.edges.slice();
  const packages=new Map(),ids=new Map();
  for(const role of roles){
    if(!role.callers.length)continue;
    const file=callers[role.callers[0]-1][1],pkg=interfaces.packages[file]||file;
    check(role.callers.every(i=>(interfaces.packages[callers[i-1][1]]||callers[i-1][1])===pkg),'Mixed package role');
    if(!packages.has(pkg))packages.set(pkg,[packages.size+1,file.split('/')[0],pkg,[]]);
    const item=packages.get(pkg);
    ids.set(role.key,item[0]);item[3].push(role.name);
  }
  const items=[...packages.values()].map(([i,p,k,n])=>[i,p,k,n.slice(0,6)]);
  const sections=reviewBatches(items);
  const domainMaps=await run('Global architecture',sections,data=>ask('hierarchy',data,o=>assignments(o,data.map(x=>x[0])),hierarchy));
  const domains=new Map(domainMaps.flatMap(map=>[...map]));
  if(sections.length>1){
    // Reconcile independently named capabilities across request boundaries.
    const names=[...new Set(domains.values())];
    const proposals=names.map((name,i)=>[i+1,'','',[name]]);
    const [merged]=await run('Global architecture',[proposals],data=>ask('hierarchy',data,o=>assignments(o,data.map(x=>x[0])),hierarchy));
    for(const [id,name] of domains)domains.set(id,merged.get(names.indexOf(name)+1));
  }
  for(const role of roles){
    if(ids.has(role.key))role.path[1]=domains.get(ids.get(role.key));
    else if(role.path[0]==='External')role.path[1]='External Interfaces';
  }
  const source=roles.filter(r=>ids.has(r.key)).sort((a,b)=>a.path[1].localeCompare(b.path[1]));
  const parents=new Map(source.map((r,i)=>[i+1,r.path[1]]));
  const parts=batches(source.map((r,i)=>[i+1,r.name]),55);
  const groups=new Map();
  edges.forEach((e,i)=>{
    if(e.basis!=='previous source classification'||e.screening||e.channel)return;
    const k=JSON.stringify([e.from,e.to,e.kind]);
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k).push(i+1);
  });
  const work=parts.map(data=>({type:'csc',data}));
  for(const data of batches(probes,14))work.push({type:'probe',data});
  const repeated=[...groups.values()].flatMap(ids=>batches(ids,48)).filter(x=>x.length>1);
  let pack=[];
  for(const group of repeated){
    if(pack.flat().length+group.length>48&&pack.length){work.push({type:'merge',data:pack});pack=[];}
    pack.push(group);
  }
  if(pack.length)work.push({type:'merge',data:pack});
  const results=await run('Interaction discovery',work,async({type,data})=>{
    if(type==='csc'){
      const payload=data.map(([id,name])=>[id,parents.get(id),name]);
      return ask('classify',payload,o=>({components:[...assignments(o,data.map(x=>x[0]),parents)]}),components);
    }
    if(type==='probe')return ask('classify',data,o=>{
      const pending=new Map(data.map(x=>[x.ref,x]));
      for(const [ref,d,a,b] of o.rows){
        check(pending.has(ref)&&label(a)&&(['I','R'].includes(d)||(d==='L'&&pending.get(ref).allowLocal&&label(b))),'Invalid decision '+ref);
        pending.delete(ref);
      }
      check(!pending.size,'Missing decisions '+[...pending.keys()]);
      return {probes:o.rows};
    },repair);
    const payload=data.map(ids=>{
      const e=edges[ids[0]-1];
      return [keys.get(e.from).name,keys.get(e.to).name,e.kind,ids.map(i=>{
        const x=edges[i-1];return [i,x.action,x.details.slice(0,150),ledger[x.refs[0]-1].evidence.to];
      })];
    });
    return ask('classify',payload,o=>{
      for(const [ids] of o.groups)check(data.some(g=>ids.every(id=>g.includes(id))),'Invalid group scope');
      combine(edges,o.groups);
      return {merges:o.groups};
    },merge);
  });
  for(const [i,name] of results.flatMap(x=>x.components||[]))source[i-1].path[2]=name;
  const decisions=new Map(prior.decisions.map(x=>[x[0],x]));
  for(const [ref,d,a,b] of results.flatMap(x=>x.probes||[])){
    const gap=interfaces.gaps.find(x=>x.ref===ref);
    ledger[ref-1].disposition=d==='R'?'requires engineering review':d==='I'?'internal implementation':'architectural interaction';
    if(d!=='L'){decisions.set(ref,[ref,d,'','','',a]);continue;}
    const key='local'+gap.support[0];
    if(!keys.has(key)){
      const role={key,path:[...keys.get(gap.source).path],name:a+' ('+gap.expr+')',details:b,callers:[]};
      roles.push(role);keys.set(key,role);
    }
    edges.push({from:gap.source,to:key,action:a,details:b,refs:[ref,...gap.support],basis:gap.reason,kind:'service'});
    decisions.set(ref,[ref,'A','NEW','service',a,b]);
  }
  for(const e of edges){
    const a=keys.get(e.from),b=keys.get(e.to);
    if(e.basis==='launch parameter file')a.path=[b.path[0],b.path[1],'Configuration'];
    if(e.basis.startsWith('Distinct local operation'))b.path=[...a.path];
  }
  const final=combine(edges,results.flatMap(x=>x.merges||[]));
  const visible=new Set(final.flatMap(e=>[e.from,e.to]));
  if(scan.fresh){
    const identities=new Set();
    for(const r of roles.filter(r=>visible.has(r.key))){
      const id=JSON.stringify([r.path,r.name]);
      if(identities.has(id)) r.name+=' ('+(callers[r.callers[0]-1]?.[1]||r.key)+')';
      identities.add(id);
    }
  }
  const matrix=new Map(),catalog=new Map();
  for(const r of roles.filter(r=>visible.has(r.key))){
    const k=JSON.stringify(r.path.slice(1));
    if(!catalog.has(k))catalog.set(k,[...r.path.slice(1),[]]);
    catalog.get(k)[2].push(r.name.slice(0,72));
  }
  for(const e of final){
    const pair=JSON.stringify([keys.get(e.from).path[1],keys.get(e.to).path[1]]);
    matrix.set(pair,(matrix.get(pair)||0)+1);
  }
  const overview={catalog:[...catalog.values()],flows:[...matrix],disconnected:roles.filter(r=>r.callers.length&&!visible.has(r.key)).map(r=>r.name)};
  const details=final.map((e,i)=>[i+1,keys.get(e.from).name,keys.get(e.to).name,e.kind,e.action,e.details.slice(0,125),ledger[e.refs[0]-1].evidence.to]);
  const selected=scan.fresh?focusReview(details,([id])=>{
    const e=final[id-1];
    return e.original.length>1||e.basis==='virtual contract'||e.basis==='conditional channel'||e.basis.startsWith('Distinct local operation');
  },([id])=>[keys.get(final[id-1].from).path[1],keys.get(final[id-1].to).path[1],final[id-1].kind].join('|'),180):details;
  const overviews=overviewBatches(overview);
  const reviewInputs=[...overviews,...batches(selected,110).flatMap(rows=>reviewBatches(rows))];
  const critiques=await run('Architecture critique',reviewInputs,data=>ask('critique',data,o=>{
    check(Array.isArray(o.issues)&&o.issues.every(label),'Invalid issues');return o.issues;
  },review));
  // STPA examines every functional exchange. Inclusion does not establish
  // a verified runtime dependency or the existence of a hazard.
  const rows=compileEdges(final,keys,ledger,'functional-semantic-assessment');
  for(const row of rows){
    row[3]='Include';
    row[5]='Generated functional exchange included for assessment. Runtime reachability and applicability remain unverified.';
  }
  final.forEach((e,i)=>e.refs.forEach(ref=>{const x=ledger[ref-1];delete x.interaction;x.interactions.push(rows[i][0]);}));
  const {counts}=index(rows);
  const unresolved=[...decisions.values()].filter(x=>x[1]==='R').map(x=>x[0]);
  const scorecard={...prior.scorecard,overviewRequests:overviews.length,detailReviewed:selected.length,after:{...prior.scorecard.after,unresolved}};
  return {candidate:serialize(rows),counts,roles,edges:final,ledger,requests,scorecard,interfaces,callers,files:scan.files,
    decisions:[...decisions.values()],deferred:prior.deferred,critiques,overview,allocation:items.map(([id,,pkg])=>[pkg,domains.get(id)])};
}
