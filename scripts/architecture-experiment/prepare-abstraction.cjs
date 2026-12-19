const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const [root,bundle,report,out]=process.argv.slice(2);
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const scan=read(bundle),r=read(report);
assert.deepEqual(scan.interfaces,r.interfaces);
assert.deepEqual(scan.callers,r.callers);
assert.deepEqual([...scan.ledger,...scan.interfaces.extra].map(x=>[x.trace,x.evidence]),r.ledger.map(x=>[x.trace,x.evidence]));
const files=new Map();
for(const f of scan.files){
  const file=fs.realpathSync(path.join(root,f.path));
  assert(file.startsWith(fs.realpathSync(root)+path.sep));
  const data=fs.readFileSync(file);
  assert.equal(crypto.createHash('sha256').update(data).digest('hex'),f.sha);
  files.set(f.path,data.toString().split(/\r?\n/));
}
const byKey=new Map(r.roles.map(x=>[x.key,x]));
for(const [i,j] of scan.interfaces.links){
  const a=scan.interfaces.ports[i],b=scan.interfaces.ports[j];
  assert(a.channel&&a.channel===b.channel&&a.type.split('::').pop()===b.type.split('::').pop());
  assert(r.edges.some(e=>e.from===(a.useRole||a.role)&&e.to===(b.useRole||b.role)&&e.channel===a.channel&&[...a.refs,...b.refs].every(n=>e.refs.includes(n))));
}
require("./service-aliases.cjs").addCandidates(scan,r,files);
const rows=new Map(r.decisions.map(row=>[row[0],row]));
const probes=[];
for(const g of scan.interfaces.gaps){
  const {ref,source,caller,expr}=g;
  const code=rows.get(ref)[1],ev=r.ledger[ref-1].evidence;
  const siblings=scan.interfaces.gaps.filter(x=>x.source===source&&x.caller===caller&&rows.get(x.ref)[2]==='NEW').map(x=>rows.get(x.ref)[4]);
  const allowLocal=g.reason.startsWith('Distinct local operation')&&g.support.length>0;
  if(code!=='R'&&!(code==='I'&&allowLocal&&siblings.length))continue;
  const line=ev.lines[0],lines=files.get(ev.fromFile);
  const declaration=g.support.map(id=>r.ledger[id-1].evidence).map(x=>files.get(x.fromFile)[x.lines[0]-1]);
  const context=lines.slice(Math.max(0,line-4),line+3).join(' ').slice(0,600);
  probes.push({ref,source:byKey.get(source).name,caller,expr,allowLocal,declaration,siblings,context});
}
const {roles,edges,decisions,ledger,scorecard,deferred}=r;
scan.abstraction={prior:{roles,edges,decisions,ledger,scorecard,deferred},probes};
delete scan.domainCatalog;
fs.writeFileSync(out,JSON.stringify(scan));
console.log(probes.length,'probes',scan.interfaces.links.length,'verified endpoint pairs');
