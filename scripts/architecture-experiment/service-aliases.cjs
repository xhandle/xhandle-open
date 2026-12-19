const crypto=require('node:crypto');

// A class-scoped using declaration can name the same service as a fully
// qualified server type. This static check cannot establish runtime dispatch.
function serviceAliases(files,interfaces){
  const aliases=new Map();
  for(const [file,lines] of files){
    const pkg=interfaces.packages[file];
    if(!pkg)continue;
    const text=lines.join('\n');
    for(const m of text.matchAll(/\b(?:class|struct)\s+(\w+)\s*\{([^{}]*)/g)){
      for(const a of m[2].matchAll(/^\s*using\s+(\w+)\s*=\s*([\w:]+)\s*;/gm)){
        const key=pkg+'/'+m[1]+'::'+a[1];
        const offset=m.index+m[0].length-m[2].length+a.index+a[0].indexOf('using');
        const line=text.slice(0,offset).split('\n').length;
        aliases.set(key,aliases.has(key)?null:{file,line,type:a[2]});
      }
    }
  }
  const candidates=[];
  for(const [i,p] of interfaces.ports.entries()){
    const a=aliases.get(interfaces.packages[p.path]+'/'+p.type);
    if(!a||p.kind!=='client'||!p.channel?.startsWith('/'))continue;
    for(const [j,s] of interfaces.ports.entries()){
      if(s.kind!=='service'||s.channel!==p.channel||a.type!==s.type||
        interfaces.links.some(([x,y])=>x===i&&y===j))continue;
      const from=p.useRole||p.role,to=s.useRole||s.role;
      if(from!==to)candidates.push({i,j,from,to,alias:a});
    }
  }
  return candidates;
}
function addCandidates(scan,prior,files){
  const io=scan.interfaces;
  for(const {i,j,from,to,alias} of serviceAliases(files,io)){
    const a=io.ports[i],b=io.ports[j];
    const {file,line,type}=alias;
    const hash=scan.files.find(f=>f.path===file).sha;
    const trace='source-'+crypto.createHash('sha256').update(JSON.stringify([file,line,hash])).digest('hex');
    let ref=prior.ledger.find(x=>x.evidence.fromFile===file&&x.evidence.lines[0]===line&&x.evidence.lines[1]===line)?.ref;
    if(!ref){
      ref=prior.ledger.length+1;
      const row={ref,trace,evidence:{fromFile:file,lines:[line,line],kind:'service alias'},disposition:'supporting evidence',interactions:[]};
      io.extra.push(row);prior.ledger.push(row);
    }
    io.links.push([i,j]);
    const refs=[...new Set([...a.refs,...b.refs,ref])].sort((x,y)=>x-y);
    for(const e of prior.edges){
      if(e.basis==='unpaired interface'&&(e.refs.includes(a.refs[0])||e.refs.includes(b.refs[0])))
        e.details='Endpoint declaration. A conditional peer is identified via a class alias. Deployment unconfirmed.';
    }
    prior.edges.push({from,to,refs,kind:'service',channel:a.channel,basis:'conditional channel',
      action:'Request '+type.split('::').pop()+' via '+a.channel,
      details:['Candidate via '+a.type+' = '+type,...new Set([...a.conditions,...b.conditions]),'Runtime delivery unverified'].join(' · ')});
  }
  io.summary.pairs=io.links.length;
}
module.exports={serviceAliases,addCandidates};
