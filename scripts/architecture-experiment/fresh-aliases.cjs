const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {serviceAliases}=require('./service-aliases.cjs');
const [root,input,output]=process.argv.slice(2);
const scan=JSON.parse(fs.readFileSync(input,'utf8'));
if(!scan.fresh||scan.baseline||scan.abstraction)throw Error('Expected fresh index');
const files=new Map(),io=scan.interfaces;
for(const f of scan.files){
  const file=fs.realpathSync(path.join(root,f.path));
  if(!file.startsWith(fs.realpathSync(root)+path.sep))throw Error('Invalid source path');
  const src=fs.readFileSync(file);
  if(crypto.createHash('sha256').update(src).digest('hex')!==f.sha)throw Error('Changed source');
  files.set(f.path,src.toString().split(/\r?\n/));
}
for(const {i,j,alias} of serviceAliases(files,io)){
  const {file,line,type}=alias;
  const hash=scan.files.find(f=>f.path===file).sha;
  const trace='source-'+crypto.createHash('sha256').update(JSON.stringify([file,line,hash])).digest('hex');
  let ref=io.extra.find(x=>x.evidence.fromFile===file&&x.evidence.lines[0]===line)?.ref;
  if(!ref){
    ref=scan.ledger.length+io.extra.length+1;
    io.extra.push({ref,trace,evidence:{fromFile:file,lines:[line,line],kind:'service alias'},disposition:'supporting evidence'});
  }
  const port=io.ports[i];
  if(!port.refs.includes(ref)){
    port.refs.push(ref);
    port.conditions.push('Class alias '+port.type+' = '+type);
    port.type=type;
  }
  io.links.push([i,j]);
}
io.summary.pairs=io.links.length;
fs.writeFileSync(output,JSON.stringify(scan));
console.log(io.summary);
