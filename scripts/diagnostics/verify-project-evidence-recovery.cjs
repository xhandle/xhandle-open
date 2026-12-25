// Isolated Electron/production-worker regression. Synthetic inputs; no AI calls.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http');
const assert = require('node:assert/strict');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'xhandle-evidence-recovery-'));
app.setPath('userData', profile);
let server;
app.whenReady().then(async () => {
  const build = path.resolve(process.env.XHANDLE_AUDIT_BUILD_DIR || path.join(__dirname, '../../build'));
  const worker = fs.readdirSync(path.join(build, 'static/js')).find(name => name.endsWith('.js') && fs.readFileSync(path.join(build, 'static/js', name), 'utf8').includes('Unknown artifact background operation.'));
  assert(worker);
  server = http.createServer((req, res) => {
    if (req.url === '/') { res.end('<!doctype html><title>Evidence recovery validation</title>'); return; }
    const file = path.resolve(build, '.' + req.url.split('?')[0]);
    if (!file.startsWith(build + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', 'text/javascript'); fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
  const result = await win.webContents.executeJavaScript(`(async () => {
    const storage = {
      'xhandle.codeArchitectureProjects': JSON.stringify([{id:'p',name:'Synthetic system'}]),
      'xhandle:req-projects': JSON.stringify([{id:'f',name:'Synthetic folder',modules:[]}])
    };
    const config = {projectId:'p',workspaceType:'code-architecture',ownerProjects:[{id:'p',workspaceType:'code-architecture'}],programId:'program',folderId:'f',system:'Synthetic system',title:'System specification',templateId:'system-spec',requirementDerivation:'code-first',architectureSources:[],sources:[],notes:'Synthetic source context.',projectNotes:{}};
    const run = (operation,payload,cancel=false) => new Promise((resolve,reject) => {
      const thread=new Worker('/static/js/${worker}');const progress=[];let ticks=0,maxGap=0,last=performance.now();const start=last;
      const timer=setInterval(()=>{const now=performance.now();maxGap=Math.max(maxGap,now-last);last=now;ticks++},20);
      const finish=(error,value)=>{clearInterval(timer);thread.terminate();error?reject(error):resolve({value,progress,ticks,maxGapMs:Math.round(maxGap),durationMs:Math.round(performance.now()-start)})};
      thread.onerror=e=>finish(new Error(e.message));
      thread.onmessage=({data})=>{if(data.progress){progress.push(data.progress);if(cancel&&data.progress.percent===40)finish(null,{cancelled:true});return;}finish(data.error?new Error(data.error.message):null,data.result)};
      thread.postMessage({operation,payload});
    });
    const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?'{'+Object.keys(value).filter(key=>value[key]!==undefined).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}':JSON.stringify(value);
    const makeLegacy=async config=>{
      const base=(await run('sources',{config,storage})).value;
      const manifest={...base,baseHash:base.hash,dependencies:[]};delete manifest.hash;
      const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(manifest))))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
      return {...manifest,hash};
    };
    const open=indexedDB.open('xhandle-design-artifacts',2);
    open.onupgradeneeded=()=>{for(const name of ['metadata','jobs','revisions','baselines','presentations'])if(!open.result.objectStoreNames.contains(name)){const s=open.result.createObjectStore(name,{keyPath:'id'});s.createIndex('projectId','projectId');if(name!=='metadata')s.createIndex('artifactId','artifactId')}};
    const db=await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)});
    const get=(s,id)=>new Promise((resolve,reject)=>{const q=db.transaction(s).objectStore(s).get(id);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
    const members=['conops','software1','software2','software3','system'].map(id=>({id,config:{...config,templateId:id==='conops'?'conops':id==='system'?'system-spec':'software-spec'},dependsOn:id==='system'?['conops','software1','software2','software3']:[]}));
    const program={id:'program',recordType:'systems-engineering-project',version:1,runToken:'run',state:'paused',members,config};
    const graph={id:'implementation',sourceType:'architecture-element',element:{relationships:Array.from({length:140000},(_,i)=>({id:'r'+i,csci:'CSCI '+(i%560),details:'Synthetic implementation context. '.repeat(8)}))}};
    const legacySourcesById=new Map();
    for(const member of members.filter(item=>item.id!=='system'))legacySourcesById.set(member.id,await makeLegacy(member.config));
    const tx=db.transaction(['metadata','jobs'],'readwrite');tx.objectStore('metadata').put(program);
    for(const member of members){
      const meta={id:member.id,programId:program.id,projectId:'p',workspaceType:'code-architecture',revision:0,title:member.id,templateId:member.config.templateId,config:member.config,dependsOn:member.dependsOn};
      if(member.id!=='system'){
        const sections=Object.fromEntries(Array.from({length:6},(_,i)=>['s'+(i+1),[{id:member.id+':s'+(i+1),sectionId:'s'+(i+1),kind:'section',title:'Section',text:'',sourceIds:[]}]]));
        sections.s1.push({id:member.id+':item',sectionId:'s1',parentId:member.id+':s1',title:'Recorded obligation',text:'The software shall reject stale commands.',kind:member.id==='conops'?'narrative':'requirement',sourceIds:[graph.id],sourceEvidence:member.id==='conops'?[graph]:[],attributes:{'Safety Significant':'Yes'}});
        tx.objectStore('jobs').put({id:member.id,artifactId:member.id,token:'token-'+member.id,version:1,baseRevision:0,state:'ready',sections,sources:legacySourcesById.get(member.id),programRunToken:'run'});
        meta.draftCheckpoint={token:'token-'+member.id,version:1};
      }
      tx.objectStore('metadata').put(meta);
    }
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error)});
    const legacyResumes=[];
    for(const member of members.filter(item=>item.id!=='system')){
      const result=await run('project-prepare-document',{program,artifactId:member.id,storage});
      const saved=await get('jobs',member.id);
      legacyResumes.push({state:result.value.state,completedSections:result.value.completedSections,hashPreserved:saved.sources.hash===legacySourcesById.get(member.id).hash,formatPreserved:saved.sources.projectEvidenceVersion===undefined});
    }
    const payload={program,artifactId:'system',storage};
    const cancelled=await run('project-prepare-document',payload,true);
    const absentAfterCancel=!(await get('jobs','system'));
    const prepared=await run('project-prepare-document',payload);
    const job=await get('jobs','system');const original=await get('jobs','conops');
    const report={legacyResumes,cancelled:cancelled.value.cancelled,absentAfterCancel,durationMs:prepared.durationMs,maxGapMs:prepared.maxGapMs,ticks:prepared.ticks,progressEvents:prepared.progress.length,resultBytes:JSON.stringify(prepared.value).length,sourceBytes:JSON.stringify(job.sources).length,evidenceVersion:job.sources.projectEvidenceVersion,sourceCount:job.sources.entries.length,upstreamRelationships:original.sections.s1[1].sourceEvidence[0].element.relationships.length,upstreamVersion:original.version,safetyRequirements:job.sources.entries.filter(e=>e.templateId==='software-spec'&&e.attributes['Safety Significant']==='Yes').length};
    // Exercise final verification after a synthetic generator completes the last
    // document. This is separate from checking resume preparation alone.
    const complete=db.transaction('jobs','readwrite');
    complete.objectStore('jobs').put({...job,state:'ready',sections:Object.fromEntries(Array.from({length:6},(_,i)=>['s'+(i+1),[{id:'system:s'+(i+1),kind:'section',title:'Synthetic section'}]]))});
    await new Promise((resolve,reject)=>{complete.oncomplete=resolve;complete.onabort=()=>reject(complete.error)});
    const finished=await run('project-finish-generation',{program,storage});
    report.finalState=(await get('metadata','program')).state;
    report.verifiedDocuments=finished.progress.filter(event=>event.stage==='Verifying completed document sources').length;
    db.close();return report;
  })()`);
  assert(result.cancelled && result.absentAfterCancel); assert.equal(result.evidenceVersion,3);
  assert.equal(result.upstreamRelationships,140000);assert.equal(result.upstreamVersion,2);assert.equal(result.legacyResumes.length,4);assert(result.legacyResumes.every(item=>item.state==='ready'&&item.completedSections===6&&item.hashPreserved&&item.formatPreserved));assert.equal(result.safetyRequirements,3);
  assert(result.sourceBytes<10000);assert(result.resultBytes<1000);assert(result.ticks>0);assert(result.maxGapMs<1000);
  assert.equal(result.finalState,'ready');assert.equal(result.verifiedDocuments,5);
  console.log('PASS Electron evidence recovery',JSON.stringify(result));
  win.destroy();server.close();app.exit(0);
}).catch(error=>{console.error(error);server?.close();app.exit(1)});
app.on('quit',()=>{try{fs.rmSync(profile,{recursive:true,force:true})}catch{}});
