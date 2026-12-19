import {digest} from './catalogFirst';

function add(map,key,value){
  if(!map.has(key))map.set(key,[]);
  map.get(key).push(value);
}
const unique=items=>items?.length===1?items[0]:null;
const owner=name=>name.includes('::')?name.split('::').slice(0,-1).join('::'):name;
const factory=/\b(CreateReader|CreateWriter|create_publisher|create_subscription|create_client|create_service)<([\w:]+)>$/;
const kinds={CreateReader:'subscription',CreateWriter:'publisher'};

export function resolveMessaging(units,ids,ledger,packages){
  const ports=[],links=[],extra=[],contracts=[],flags=new Map(),params=new Map(),writers=new Map(),classes=new Map();
  const files=new Map(units.map(u=>[u.path,u])),citations=new Map();
  const cite=(path,line)=>{
    const key=JSON.stringify([path,line]);
    if(!citations.has(key)){
      const ref=ledger.length+extra.length+1;
      extra.push({ref,trace:'source-'+digest([path,files.get(path).sha,line,'support']),
        evidence:{fromFile:path,lines:[line,line],kind:'declaration or configuration'},disposition:'supporting evidence'});
      citations.set(key,ref);
    }
    return citations.get(key);
  };
  for(const u of units){
    for(const [key,value,line] of u.flags)add(flags,key,{path:u.path,value,line});
    for(const [key,value,line] of u.params)add(params,key,{path:u.path,value,line});
    for(const c of u.classes)add(classes,c.name,{...c,path:u.path});
  }
  function channelFor(path,arg,refs){
    const literal=arg.match(/^"([^"]+)"$/);
    if(literal)return literal[1];
    const field=arg.match(/(?:\.|->)(\w+)\(\)$/)?.[1];
    const options=flags.get(arg)||params.get(field)?.filter(x=>x.path.includes('/conf/')&&path.startsWith(x.path.split('/conf/')[0]+'/'));
    if(!options?.length||new Set(options.map(o=>o.value)).size!==1)return '';
    for(const x of options)refs.push(cite(x.path,x.line));
    return options[0].value;
  }
  for(const {ref,evidence:e} of ledger){
    const match=e.to.match(factory);
    if(!match||!files.get(e.fromFile).supported)continue;
    const path=e.fromFile,call=files.get(path).calls[e.occurrence];
    const refs=[ref],conditions=[];
    if(call.assignment)refs.push(cite(path,call.assignment));
    for(const [flag,line] of call.guards){
      conditions.push(flag);
      refs.push(cite(path,line));
    }
    const kind=kinds[match[1]]||match[1].slice(7),transport=kinds[match[1]]?'cyber_rt':'ros';
    conditions.push('Configuration and activation unverified');
    const topic=channelFor(path,call.arg,refs);
    const port={role:ids.get(path),path,member:call.member,kind,type:match[2],transport,
      topic:topic||'unresolved channel at '+e.lines[0],channel:/^\/[\w./-]+$/.test(topic)?topic:'',
      refs:[...new Set(refs)],operations:[ref],conditions,callback:''};
    ports.push(port);
    if(kind==='publisher'&&call.member)add(writers,JSON.stringify([path,owner(e.from),call.member]),port);
  }
  for(const {ref,evidence:e} of ledger){
    const path=e.fromFile;
    const use=e.to.match(/^(?:this->)?(\w+)(?:->|\.)(\w+)$/);
    if(!use)continue;
    const writer=unique(writers.get(JSON.stringify([path,owner(e.from),use[1]])));
    if(writer&&use[2]===(writer.transport==='cyber_rt'?'Write':'publish')){
      writer.refs.push(ref);
      writer.operations.push(ref);
    }
    const derived=unique(classes.get(owner(e.from).split('::').pop()));
    if(!derived)continue;
    const field=c=>c?.members.flatMap(([s,line])=>{
      const m=s.match(/\b(?:shared_ptr|unique_ptr)\s*<\s*([\w:]+)\s*>\s*(\w+)\b/);
      return m&&m[2]===use[1]?[{line,type:m[1].split('::').pop()}]:[];
    });
    const base=field(derived).length?derived:unique(classes.get(derived.base));
    const member=unique(field(base));
    if(!member)continue;
    const target=unique(classes.get(member.type));
    if(!target||target.path===path)continue;
    const operation=unique(target.members.filter(([s])=>/\bvirtual\b/.test(s)&&s.match(/(\w+)\s*\(/)?.[1]===use[2]));
    if(operation)contracts.push({source:ids.get(path),target:ids.get(target.path),ref,expr:e.to,
      operation:member.type+'::'+use[2],support:[cite(derived.path,derived.line),cite(base.path,member.line),cite(target.path,operation[1])]});
  }
  const peers=new Map();
  ports.forEach((p,i)=>{if(p.channel)add(peers,p.channel,i);});
  ports.forEach((a,i)=>{
    const kind={publisher:'subscription',client:'service'}[a.kind];
    if(!kind)return;
    for(const j of peers.get(a.channel)||[]){
      const b=ports[j];
      if(a.transport!==b.transport||a.role===b.role||b.kind!==kind)continue;
      if(a.type.includes('::')&&b.type.includes('::')?a.type!==b.type:a.type.split('::').pop()!==b.type.split('::').pop())continue;
      const guards=new Set([...a.conditions,...b.conditions]);
      if([...guards].some(flag=>guards.has('!'+flag)))continue;
      links.push([i,j]);
    }
  });
  return {ports,links,contracts,extra,packages,config:[],gaps:[],hashes:Object.fromEntries(units.map(u=>[u.path,u.sha])),
    summary:{pairs:links.length,contracts:contracts.length,declarations:ports.length,channels:ports.filter(p=>p.channel).length}};
}
