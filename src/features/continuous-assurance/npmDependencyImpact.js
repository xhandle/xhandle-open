import {digestText,readGitHubSnapshotFile} from '../code-architecture-context/codeSourceAcquisition';

const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
const record=value=>value!==null && typeof value==='object' && !Array.isArray(value);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const without=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));

// Recognize a narrow npm v3 change: an existing registry package becomes
// directly required, without changing the installed code or its dependency
// edges. Production eligibility is recorded separately from code changes.
export function dependencyPromotion(before,after) {
  const [oldManifest,oldLock]=before,[manifest,lock]=after;
  for(const [pkg,tree] of [before,after]){
    if(!record(pkg)||!record(pkg.dependencies)||tree?.lockfileVersion!==3||!record(tree.packages))return null;
    const root=tree.packages[''];
    if(!record(root)||!['dependencies','devDependencies','optionalDependencies','peerDependencies']
      .every(key=>same(root[key],pkg[key])))return null;
  }
  if(!same(without(oldManifest,['dependencies']),without(manifest,['dependencies']))||
     !same(without(oldLock,['packages']),without(lock,['packages']))||
     !same(without(oldLock.packages[''],['dependencies']),without(lock.packages[''],['dependencies'])))return null;
  const prior=oldManifest.dependencies,next=manifest.dependencies;
  if(Object.keys(prior).some(name=>!own(next,name)||next[name]!==prior[name]))return null;
  const direct=Object.keys(next).filter(name=>!own(prior,name));
  if(!direct.length || direct.length>100 || Object.keys(oldLock.packages).length!==Object.keys(lock.packages).length)return null;
  const reachable=new Set(direct.map(name=>'node_modules/'+name));
  for(const name of direct){
    const entry=lock.packages['node_modules/'+name];
    if(!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name)||!/^\d+\.\d+\.\d+$/.test(next[name])||
       entry?.version!==next[name]||entry.dev||!entry.integrity||!entry.resolved||entry.link||entry.hasInstallScript)return null;
  }
  for(const path of reachable){
    const entry=lock.packages[path];
    for(const name of Object.keys(entry?.dependencies || {})){
      const nested=path+'/node_modules/'+name;
      const target=own(lock.packages,nested)?nested:'node_modules/'+name;
      if(!own(lock.packages,target))return null;
      reachable.add(target);
    }
  }
  const promoted=[];
  for(const [path,old] of Object.entries(oldLock.packages)){
    if(!path)continue;
    const current=lock.packages[path];
    if(!own(lock.packages,path)||!record(old)||!record(current))return null;
    if(same(old,current))continue;
    if(!reachable.has(path)||old.dev!==true||own(current,'dev')||current.hasInstallScript||current.link||
       !current.integrity||!current.resolved||!same(without(old,['dev','license']),without(current,['license'])))return null;
    promoted.push(path);
  }
  return {direct:direct.map(name=>({name,version:next[name]})),promoted};
}

export async function assessNpmPair({repo,observation,change,jobs,signal,readFile=readGitHubSnapshotFile}) {
  if(!/(^|\/)package(-lock)?\.json$/.test(change.path))return null;
  const folder=change.path.slice(0,change.path.lastIndexOf('/')+1);
  const paths=['package.json','package-lock.json'].map(name=>folder+name);
  if(!paths.every(path=>{
    const job=jobs.get(path);
    return job?.kind==='modified' && !job.referenced && !job.impacted &&
      job.beforeMode==='100644' && job.afterMode==='100644' && job.beforeEntryKind==='file' && job.afterEntryKind==='file';
  }))return null;
  const read=async(ref,path)=>{
    const {content}=await readFile({owner:repo.owner,repo:repo.repo,token:repo.token || localStorage.getItem('githubToken') || '',
      path,ref,signal,maxBytes:4*1024*1024});
    return {data:JSON.parse(content),digest:await digestText(content)};
  };
  const {baselineSha,targetSha}=observation;
  let pair;
  try{
    pair=await Promise.all([baselineSha,targetSha].map(ref=>Promise.all(paths.map(path=>read(ref,path)))));
  }catch(error){
    if(signal?.aborted||error.name==='AbortError')throw error;
    if(error instanceof SyntaxError||error.code==='SOURCE_FILE_TOO_LARGE')return null;
    throw error;
  }
  const delta=dependencyPromotion(...pair.map(files=>files.map(file=>file.data)));
  if(!delta)return null;
  const evidence=paths.map((path,i)=>({path,beforeDigest:pair[0][i].digest,afterDigest:pair[1][i].digest}));
  return new Map(evidence.map(file=>[file.path,{decision:'no-impact',evidence:{
    ...file,baselineSha,targetSha,version:1,method:'npm-dependency-promotion-v1',classification:'configuration',
    decision:'no-impact',impact:'none',delta,files:evidence,
    reason:'Existing locked dependencies became direct production dependencies. No package code, resolution, integrity, scripts or saved architecture references changed. Source edits are assessed separately.'
  }}]));
}
