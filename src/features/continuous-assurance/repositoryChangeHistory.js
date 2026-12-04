import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {rawRecord,putRawRecord,requestValue,transactionDone} from '../code-architecture-storage/chunkedRecord';
import {fetchGitHubJson,listGitHubSnapshot,resolveGitHubRevision} from '../code-architecture-context/codeSourceAcquisition';
import {compareInventories} from './repositoryAssessment';

const sha = value => /^[a-f0-9]{40}$/i.test(value || '');
const pad = value => String(value).padStart(12,'0');
const queues = new Map();
export const CHANGE_HISTORY_UPDATED = 'xhandle:repository-history-updated';
export const historyKey = (scope,repo) => scope + ':assurance:history:' + JSON.stringify([repo.owner,repo.repo,repo.branch]);
const cancelled = signal => {if(signal?.aborted)throw new DOMException('History capture stopped','AbortError');};
function notify(key) {if(typeof window !== 'undefined')window.dispatchEvent(new CustomEvent(CHANGE_HISTORY_UPDATED,{detail:{key}}));}
async function serialized(key,work) {
  const run = () => typeof navigator !== 'undefined' && navigator.locks?.request ? navigator.locks.request(key,work) : work();
  const previous = queues.get(key) || Promise.resolve();
  const next = previous.catch(()=>{}).then(run);
  queues.set(key,next);
  try {return await next;} finally {if(queues.get(key)===next)queues.delete(key);}
}

async function append(db,key,event,patch={}) {
  const tx = db.transaction(STORE,'readwrite'),done = transactionDone(tx),store = tx.objectStore(STORE);
  const request = store.get(key);
  let failure;
  request.onsuccess = () => {
    try {
      const root = request.result?.value;
      if(!root)throw Error('Repository history has no starting revision.');
      const index = root.entries || 0;
      store.put({key:key + ':entry:' + pad(index),value:{...event,index,recordedAt:Date.now()}});
      store.put({key,value:{...root,...patch,entries:index + 1}});
    } catch(error) {failure=error;tx.abort();}
  };
  try {await done;} catch(error) {throw failure || error;}
  notify(key);
}

async function patchRoot(db,key,patch) {
  const tx=db.transaction(STORE,'readwrite'),done=transactionDone(tx),store=tx.objectStore(STORE),request=store.get(key);
  let result,failure;
  request.onsuccess=()=>{try{if(!request.result)throw Error('Repository history was removed during capture.');result={...request.result.value,...patch};store.put({key,value:result});}catch(error){failure=error;tx.abort();}};
  try{await done;}catch(error){throw failure || error;}notify(key);return result;
}

async function ensure(db,key,repo,baselineSha) {
  if(!sha(baselineSha))throw Error('A pinned original revision is required to recover change history.');
  const tx=db.transaction(STORE,'readwrite'),done=transactionDone(tx),store=tx.objectStore(STORE),request=store.get(key);
  request.onsuccess=()=>{
    if(!request.result)store.put({key,value:{version:1,owner:repo.owner,repo:repo.repo,branch:repo.branch,
      anchorSha:baselineSha,cursor:baselineSha,entries:0,createdAt:Date.now(),gaps:0}});
  };
  await done;
}

function orderedCommits(commits) {
  const pending=new Map(commits.map(commit=>[commit.sha,commit])),result=[],done=new Set();
  const visit=commit=>{
    if(done.has(commit.sha))return;
    // Git parents form a DAG. Explicit frames avoid recursion on a long analysis.
    const stack=[{commit,expanded:false}],visiting=new Set();
    while(stack.length){
      const frame=stack.pop(),item=frame.commit;
      if(done.has(item.sha))continue;
      if(frame.expanded){visiting.delete(item.sha);done.add(item.sha);result.push(item);continue;}
      if(visiting.has(item.sha))throw Error('Invalid cyclic repository history.');
      visiting.add(item.sha);stack.push({commit:item,expanded:true});
      for(const parent of [...(item.parents || [])].reverse())if(pending.has(parent.sha)&&!done.has(parent.sha))stack.push({commit:pending.get(parent.sha),expanded:false});
    }
  };
  for(const commit of commits)visit(commit);
  return result;
}

export async function captureRepositoryHistory({scope,repo,baselineSha,targetSha,signal,monitoring=false,background=false,json=fetchGitHubJson,tree=listGitHubSnapshot}) {
  const key=historyKey(scope,repo);
  return serialized(key+':capture',async()=>{
    const db=await openCbaIndexedDB();
    try{
      await ensure(db,key,repo,baselineSha);cancelled(signal);
      let root=await rawRecord(db,STORE,key);
      if(monitoring&&!root.monitoringStartedAt){
        await append(db,key,{type:'monitoring-started'}, {monitoringStartedAt:Date.now()});
        root=await rawRecord(db,STORE,key);
      }
      const token=repo.token || localStorage.getItem('githubToken') || '';
      const head=targetSha || await resolveGitHubRevision(repo.owner,repo.repo,token,repo.branch,signal,undefined,{background});
      if(!sha(head))throw Error('History capture did not resolve a pinned branch revision.');
      if(root.cursor===head){
        return patchRoot(db,key,{capturePending:false,lastCapturedAt:Date.now(),lastError:null});
      }
      await patchRoot(db,key,{capturePending:true,requestedThrough:head});
      const base='https://api.github.com/repos/'+[repo.owner,repo.repo].map(encodeURIComponent).join('/');
      let commits=[],status,total;
      try{
        for(let page=1;;page++){
          cancelled(signal);
          const result=await json(base+'/compare/'+root.cursor+'...'+head+'?per_page=100&page='+page,token,signal,undefined,{background});
          if(!Array.isArray(result.commits)||!Number.isSafeInteger(result.total_commits)||result.total_commits<0)throw Error('Repository history response is incomplete.');
          if(page===1){
            status=result.status;total=result.total_commits;
            if(!['ahead','behind','diverged'].includes(status))throw Error('Repository history comparison has an invalid status.');
          }
          if(result.total_commits!==total)throw Error('Repository comparison changed during history capture.');
          for(const commit of result.commits){
            if(!sha(commit.sha)||!Array.isArray(commit.parents)||commit.parents.some(parent=>!sha(parent.sha)))throw Error('Repository history contains an invalid commit.');
            commits.push(commit);
          }
          if(commits.length>=total)break;
          if(!result.commits.length)throw Error('Repository history pagination ended before all commits were read.');
          await new Promise(resolve=>setTimeout(resolve,0));
        }
        if(status!=='behind'&&!commits.some(commit=>commit.sha===head))throw Error('Repository history did not include the requested branch revision.');
        if(new Set(commits.map(commit=>commit.sha)).size!==total)throw Error('Repository history pagination contains missing or duplicate commits.');
      }catch(error){
        if(error.status!==404&&error.status!==409&&error.status!==422)throw error;
        if(root.lastGap?.fromSha!==root.cursor || root.lastGap?.toSha!==head){
          await append(db,key,{type:'history-gap',fromSha:root.cursor,toSha:head,
            message:'Connecting history is unavailable or inaccessible. Earlier events and the retry cursor are retained.'},
            {gaps:(root.gaps || 0)+1,lastGap:{fromSha:root.cursor,toSha:head},capturePending:true});
        }
        throw error;
      }
      const cache=new Map();
      async function inventory(revision){
        if(!revision)return [];
        if(!cache.has(revision)){
          const rows=await tree(repo.owner,repo.repo,token,revision,signal,undefined,{background});
          cache.set(revision,rows);
          while(cache.size>2)cache.delete(cache.keys().next().value);
        }
        return cache.get(revision);
      }
      for(const commit of orderedCommits(commits)){
        cancelled(signal);
        const commitKey=key+':commit:'+commit.sha;
        if(await rawRecord(db,STORE,commitKey))continue;
        const parents=commit.parents.length?commit.parents.map(parent=>parent.sha):[null];
        const comparisons=[];
        for(const parentSha of parents){
          const before=await inventory(parentSha),after=await inventory(commit.sha);
          const beforeIndex=new Map(before.map(file=>[file.path,file.sha])),afterIndex=new Map(after.map(file=>[file.path,file.sha]));
          const changes=compareInventories(before,after,{includeEntryEvidence:true}).map(change=>({...change,
            beforeBlobSha:beforeIndex.get(change.previousPath || change.path) || null,afterBlobSha:afterIndex.get(change.path) || null}));
          for(let offset=0;offset<changes.length;offset+=50){
            cancelled(signal);
            await putRawRecord(db,STORE,commitKey+':'+(parentSha || 'root')+':'+offset/50,changes.slice(offset,offset+50));
          }
          comparisons.push({parentSha,total:changes.length,pages:Math.ceil(changes.length/50)});
        }
        const event={type:'commit',sha:commit.sha,parents:parents.filter(Boolean),comparisons,
          committedAt:commit.commit?.committer?.date || null,message:String(commit.commit?.message || '').slice(0,1000)};
        // Publish the commit marker and timeline entry together. Partial file pages
        // are invisible until this transaction commits and may be safely retried.
        const tx=db.transaction(STORE,'readwrite'),done=transactionDone(tx),store=tx.objectStore(STORE);
        const current=(await requestValue(store.get(key))).value;
        store.put({key:commitKey,value:event});
        store.put({key:key+':entry:'+pad(current.entries),value:{...event,index:current.entries,recordedAt:Date.now()}});
        store.put({key,value:{...current,entries:current.entries+1}});
        await done;notify(key);
      }
      const rewritten=status==='diverged'||status==='behind';
      await append(db,key,{type:rewritten?'branch-rewrite':'branch-observed',fromSha:root.cursor,toSha:head,
        commits:commits.length,message:rewritten?'The branch history changed direction. Previously captured commits remain in this journal.':''},
        {cursor:head,lastCapturedAt:Date.now(),lastError:null,capturePending:false});
      return rawRecord(db,STORE,key);
    }catch(error){
      const current=await rawRecord(db,STORE,key).catch(()=>null);
      if(current&&!signal?.aborted){await patchRoot(db,key,{lastError:error.message,capturePending:true});}
      throw error;
    }finally{db.close();}
  });
}

export async function beginAnalysisHistory({scope,repo,baselineSha,sessionId,startedAt=Date.now(),captureHistory=captureRepositoryHistory}) {
  const key=historyKey(scope,repo);
  const session=await serialized(key,async()=>{
    const db=await openCbaIndexedDB();
    try{
      await ensure(db,key,repo,baselineSha);
      const id=sessionId || crypto.randomUUID(),sessionKey=key+':analysis:'+id;
      const prior=await rawRecord(db,STORE,sessionKey);
      const value={...prior,id,baselineSha,startedAt:prior?.startedAt || startedAt,status:'analyzing',resumedAt:prior?Date.now():null};
      await putRawRecord(db,STORE,sessionKey,value);
      await append(db,key,{type:prior?'analysis-resumed':'analysis-started',sessionId:id,baselineSha,
        startedAt:value.startedAt}, {activeAnalysis:id});
      return value;
    }finally{db.close();}
  });
  let pending=null,closed=false;
  const capture=()=>{
    if(pending)return pending;
    pending=captureHistory({scope,repo,baselineSha,background:true}).finally(()=>{pending=null;});
    pending.catch(()=>{});return pending;
  };
  // Every commit can be backfilled later, including add/modify/delete sequences.
  // Minute polling can exhaust an unauthenticated user's entire hourly quota.
  const timer=setInterval(capture,15*60000);
  return {
    id:session.id,startedAt:session.startedAt,
    async finish(status){
      if(closed)return;closed=true;clearInterval(timer);
      await serialized(key,async()=>{
        const db=await openCbaIndexedDB();
        try{
          const sessionKey=key+':analysis:'+session.id,current=await rawRecord(db,STORE,sessionKey);
          await putRawRecord(db,STORE,sessionKey,{...current,status,finishedAt:Date.now()});
          await append(db,key,{type:'analysis-'+status,sessionId:session.id,baselineSha,startedAt:session.startedAt,finishedAt:Date.now()},{activeAnalysis:null,capturePending:true});
        }finally{db.close();}
      });
      // Capture any commits accumulated during the analysis, including those
      // that cancel each other out. The saved cursor resumes after app closure.
      if(pending)pending.catch(()=>{}).then(capture).catch(()=>{});else capture();
    },
  };
}

export async function readChangeHistory(scope,repo,before=Infinity) {
  const key=historyKey(scope,repo),db=await openCbaIndexedDB();
  try{
    const root=await rawRecord(db,STORE,key),prefix=key+':entry:';
    if(before<=0)return {root,entries:[]};
    const upper=Number.isFinite(before)?prefix+pad(Math.max(0,before-1)):prefix+'\uffff';
    const tx=db.transaction(STORE),done=transactionDone(tx),store=tx.objectStore(STORE);
    const entries=[];
    await new Promise((resolve,reject)=>{
      const request=store.openCursor(IDBKeyRange.bound(prefix,upper),'prev');
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{const cursor=request.result;if(!cursor||entries.length===25){resolve();return;}entries.push(cursor.value.value);cursor.continue();};
    });
    await done;
    return {root,entries};
  }finally{db.close();}
}

export async function readCommitChanges(scope,repo,commitSha,parentSha,page) {
  const db=await openCbaIndexedDB();
  try{return await rawRecord(db,STORE,historyKey(scope,repo)+':commit:'+commitSha+':'+(parentSha || 'root')+':'+page) || [];}
  finally{db.close();}
}
