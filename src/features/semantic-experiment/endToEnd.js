import {outputField} from './focusedReview';
import { generateModular } from './moduleGraph';
import { reviewInterfaces } from './interfaceReview';

export function bindInterfaces(scan,baseline) {
  const io=scan.interfaces;
  const owner=new Map(baseline.roles.flatMap(r=>r.callers.map(id=>[id,r.key])));
  function bind(id) {
    if(!owner.has(id))throw Error('Unallocated source unit '+id);
    return owner.get(id);
  }
  const ports=io.ports.map(p=>({...p,role:bind(p.role),...(p.useRole?{useRole:bind(p.useRole)}:{})}));
  const contracts=(io.contracts||[]).map(c=>({...c,source:bind(c.source),target:bind(c.target)}))
    .filter(c=>c.source!==c.target);
  const role=i=>ports[i].useRole||ports[i].role;
  const links=io.links.filter(([i,j])=>role(i)!==role(j));
  const gaps=io.gaps.map(g=>({...g,source:bind(g.source),targets:[...new Set(g.targets.map(bind))]}));
  const sites=new Map(scan.sites.map(s=>[s.ref,s]));
  for(const x of baseline.ledger){
    if(x.decision?.[1]!=='R')continue;
    const s=sites.get(x.ref);
    gaps.push({ref:x.ref,source:bind(s.caller),targets:[...new Set(s.targets.map(bind))],
      reason:'Prior unresolved',caller:s.hint,expr:s.expression,excerpt:s.context.slice(0,300),support:[]});
  }
  return {...io,ports,links,gaps,contracts,summary:{...io.summary,pairs:links.length,gaps:gaps.length}};
}

export function reviewProbes(scan,prior){
  const rows=new Map(prior.decisions.map(row=>[row[0],row]));
  const roles=new Map(prior.roles.map(r=>[r.key,r.name]));
  const probes=[];
  for(const g of scan.interfaces.gaps){
    const {ref,source,caller,expr}=g;
    const siblings=scan.interfaces.gaps.filter(x=>x.source===source&&x.caller===caller&&rows.get(x.ref)[2]==='NEW').map(x=>rows.get(x.ref)[4]);
    const allowLocal=g.reason.startsWith('Distinct local operation')&&g.support.length>0;
    const code=rows.get(ref)[1];
    const output=outputField(g.excerpt);
    const parallel=output && scan.interfaces.gaps.some(x=>{
      const other=outputField(x.excerpt);
      return x.source===source && x.caller===caller && x.support.length && other && other!==output &&
        other.split(/\.|->/)[0]===output.split(/\.|->/)[0];
    });
    if(code!=='R'&&!(code==='I'&&allowLocal&&(siblings.length||parallel)))continue;
    probes.push({ref,source:roles.get(source),caller,expr,allowLocal,siblings,...scan.probeContext[ref]});
  }
  return probes;
}

export async function runEndToEnd(scan,options){
  if(scan.baseline||scan.abstraction||scan.domainCatalog||scan.ledger.some(x=>x.decision||x.interaction))
    throw Error('Fresh run requires unclassified source evidence');
  const phase = names => (name,...args)=>options.progress(names[name]||name,...args);
  const baseline=await generateModular(scan,{...options,progress:phase({'Architecture critique':'Source review'})});
  const indexed={...scan,interfaces:bindInterfaces(scan,baseline),baseline};
  const prior=await reviewInterfaces(indexed,{...options,progress:phase({
    'Global architecture':'Capability review','Interaction discovery':'Interface resolution','Architecture critique':'Interface critique'})});
  const abstraction={prior,probes:reviewProbes(indexed,prior)};
  const final=await reviewInterfaces({...indexed,abstraction},{...options,progress:phase({
    'Global architecture':'Global catalog','Interaction discovery':'Consolidation'})});
  const requests=[baseline,prior,final].flatMap((stage,i)=>stage.requests.map(r=>({...r,pass:i+1})));
  return {...final,requests,baselineCounts:baseline.counts,baselineScorecard:baseline.scorecard,
    priorCounts:prior.counts,priorEdges:prior.edges,priorDecisions:prior.decisions,probeCount:abstraction.probes.length};
}
