import './assurance.css';
import {ShieldCheck, GitBranch, RefreshCw, LayoutDashboard, Files, ScanLine, History, Radio, FolderGit2} from 'lucide-react';
import React, {useEffect, useRef, useState} from 'react';
import {openDB} from 'idb';
import {codeArchitectureRowsKey} from '../code-architecture-assurance/codeArchitectureStorage';
import {originalSourceCheckpoint,protectSourceCheckpoint} from './sourceCheckpoints';
import {activeSourceRevision,savedFileManifest} from './sourceVersions';
import FileUpdateReview from './FileUpdateReview';
import DownstreamReview from './DownstreamReview';
import DriftOverview from './DriftOverview';
import RunnerSettings from './RunnerSettings';
import ChangeTable from './ChangeTable';
import ScopeAssessment from './ScopeAssessment';
import SourceVersionHistory from './SourceVersionHistory';
import {assessRepository} from './repositoryAssessment';

const database = () => openDB('xhandle-assurance-observations', 1, {
  upgrade(db) {
    db.createObjectStore('observations', {keyPath:'id', autoIncrement:true}).createIndex('source', 'source');
    db.createObjectStore('changes');
  }
});

async function recent(source, before=Infinity) {
  const db = await database();
  try {
    const records = [];
    let cursor = await db.transaction('observations').store.index('source').openCursor(source, 'prev');
    if(cursor && cursor.primaryKey>=before) cursor=await cursor.continuePrimaryKey(source,before-1);
    while (cursor && records.length < 50) {
      records.push(cursor.value);
      cursor = await cursor.continue();
    }
    return records.sort((a,b)=>b.at-a.at || b.id-a.id);
  } finally { db.close(); }
}

function ObservationHistory({source,reports}) {
  const [pages,setPages]=useState([]),[error,setError]=useState(''),[loading,setLoading]=useState(false);
  const rows=pages.at(-1) || reports;
  async function older(){
    setLoading(true);
    try{setPages([...pages,await recent(source,Math.min(...rows.map(r=>r.id)))]);}
    catch(e){setError(e.message);}finally{setLoading(false);}
  }
  return <section><h3 className="font-semibold">Repository checks</h3>
    {rows.map(item=><p key={item.id}>{new Date(item.at).toLocaleString()} · {item.origin==='runner'?'Runner observed':'Observed'} {item.targetSha.slice(0,12)} · {item.total ?? 'Unknown'} outstanding changes</p>)}
    {!rows.length&&<p>No checks on this page.</p>}
    {error&&<p role="alert">{error}</p>}
    {pages.length>0&&<button onClick={()=>setPages(pages.slice(0,-1))}>Newer checks</button>}
    {rows.length===50&&<button disabled={loading} onClick={older}>Older checks</button>}
  </section>;
}

function SourceMonitor({project, repo, sourcePicker}) {
  const source = JSON.stringify([project.id, repo.id, repo.branch]);
  const storageScope=codeArchitectureRowsKey(project.id,repo.id);
  const [checkpoint,setCheckpoint]=useState(null);
  useEffect(()=>{
    let active=true;
    originalSourceCheckpoint(storageScope).then(value=>{if(active)setCheckpoint(value);}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[storageScope]);
  async function protect(){
    setBusy(true);setError('');
    try{setCheckpoint(await protectSourceCheckpoint(storageScope,{baselineSha:sha}));}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  const [fileReview,setFileReview]=useState(null);
  const [tab,setTab] = useState('Overview');
  const [sha,setSha] = useState(repo.commitSha || '');
  const preferenceKey='xhandle:continuous-assurance:schedule:'+source;
  const [schedule,setSchedule]=useState(()=>{try{return JSON.parse(localStorage.getItem(preferenceKey)) || {enabled:false,frequency:'nightly'};}catch{return {enabled:false,frequency:'nightly'};}});
  const [nextCheck, setNextCheck] = useState(null);
  const dueKey=preferenceKey+':next:'+schedule.frequency;
  const [history,setHistory] = useState([]);
  const [rows,setRows] = useState([]);
  const [page,setPage] = useState(0);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState('');
  const controller = useRef(null);
  const [generation,setGeneration]=useState(0);
  const latest = history.find(item=>(item.generation || 0)===generation);
  useEffect(() => {
    let active = true;
    Promise.all([recent(source),activeSourceRevision(storageScope)]).then(([records,activeVersion]) => {
      if (active) {
        setHistory(records);setGeneration(activeVersion.sequence);
        const observation=records.find(item=>(item.generation || 0)===activeVersion.sequence);
        setSha(observation?.baselineSha || (activeVersion.commitSha || (!activeVersion.sequence && repo.commitSha)) || '');
      }
    }).catch(e=>active && setError(e.message)).finally(()=>active && setBusy(false));
    return () => { active=false; controller.current?.abort(); };
  }, [source,repo.commitSha,storageScope]);
  useEffect(() => {
    let active=true;
    setRows([]);
    if (latest && tab==='Changes') {
      (async () => {
        const db=await database();
        try {
          const records=await db.get('changes',[latest.id,page]);
          if(active)setRows(records || []);
        } finally {db.close();}
      })().catch(e=>active && setError(e.message));
    }
    return ()=>{active=false;};
  }, [latest,page,tab]);
  async function recordObservation(report,signal,version=generation) {
      const db=await database();
      try {
        const tx=db.transaction(['observations','changes'],'readwrite');
        const changes=report.outstanding;
        const counts=changes && {added:0,modified:0,deleted:0,renamed:0};
        for(const change of changes || []) counts[change.kind]++;
        const record={source,generation:version,coverage:report.coverage,counts,targetSha:report.targetSha,baselineSha:report.baselineSha,origin:report.origin || 'repository',at:report.at || Date.now(),total:changes?.length ?? null,newCount:report.sinceLastCheck?.length ?? null};
        if (report.origin==='runner') {
          const store=tx.objectStore('observations');
          let cursor=await store.index('source').openCursor(source,'prev');
          while(cursor){const old=cursor.value;if(old.origin==='runner' && old.at===record.at && old.targetSha===record.targetSha && old.generation===generation){await tx.done;return;}cursor=await cursor.continue();}
        }
        const id=await tx.objectStore('observations').add(record);
        for(let i=0;i<(changes?.length || 0);i+=50)await tx.objectStore('changes').put(changes.slice(i,i+50),[id,i/50]);
        await tx.done;
        if(!signal?.aborted){setHistory(await recent(source));setPage(0);}
      } finally {db.close();}
  }
  async function check(baseline=sha.trim(),version=generation) {
    if(controller.current)return;
    const abort=new AbortController();
    controller.current=abort;
    setBusy(true);setError('');
    try {
      const report=await assessRepository({owner:repo.owner,repo:repo.repo,branch:repo.branch,baselineSha:baseline || null,savedFiles:baseline?null:await savedFileManifest(storageScope,abort.signal),lastObservedSha:version===generation ? latest?.targetSha : null,token:localStorage.getItem('githubToken') || '',signal:abort.signal});
      if(abort.signal.aborted)return;
      await recordObservation(report,abort.signal,version);
    } catch(e){if(!abort.signal.aborted)setError(e.message);}
    finally {controller.current=null;if(!abort.signal.aborted)setBusy(false);}
  }
  async function reconcileVersion(revision) {
    const active=await activeSourceRevision(storageScope);
    const baseline=revision ?? active.commitSha;
    setGeneration(active.sequence);setSha(baseline);setPage(0);setFileReview(null);
    if(baseline)await check(baseline,active.sequence);
    else setError('Identify the baseline commit before checking repository drift.');
  }
  const checkRef=useRef(check);
  checkRef.current=check;
  const scheduleNext=()=> {
    const now=new Date();
    if(schedule.frequency==='nightly')return new Date(now.getFullYear(),now.getMonth(),now.getDate()+1).getTime();
    return now.getTime()+Number(schedule.frequency)*3600000;
  };
  useEffect(()=>{
    if (!schedule.enabled || schedule.frequency === 'manual') {
      setNextCheck(null);
      return;
    }
    let due = Number(localStorage.getItem(dueKey)) || scheduleNext();
    setNextCheck(due);
    localStorage.setItem(dueKey, String(due));
    const tick=()=>{
      if (Date.now() >= due && !controller.current) {
        due = scheduleNext();
        setNextCheck(due);
        localStorage.setItem(dueKey, String(due));
        checkRef.current();
      }
    };
    const timer=setInterval(tick,30000);
    return ()=>clearInterval(timer);
  },[schedule]); // eslint-disable-line react-hooks/exhaustive-deps
  function configure(next){
    try{localStorage.setItem(preferenceKey,JSON.stringify(next));setSchedule(next);}
    catch(e){setError(e.message);return;}
    if(next.enabled&&!schedule.enabled)check();
  }
  const tabs=[['Overview',LayoutDashboard],['Changes',Files],['Analysis',ScanLine],['History',History]];
  return <section className="assurance">
    <header className="as-heading">
      <div className="as-mark"><ShieldCheck size={26}/></div>
      <div className="as-title"><h2>Continuous Assurance</h2><div className="as-source"><FolderGit2 size={15}/>{sourcePicker}<span className="as-branch"><GitBranch size={13}/>{repo.branch}</span></div></div>
      <button className="as-primary" disabled={busy || (!!sha && !/^[a-f0-9]{40}$/i.test(sha.trim()))} onClick={()=>check()}><RefreshCw size={15}/>{busy?'Loading…':'Check for changes'}</button>
    </header>
    <nav aria-label="Continuous Assurance views" className="as-tabs">{tabs.map(([name,Icon])=><button key={name} aria-pressed={tab===name} onClick={()=>setTab(name)}><Icon size={15}/>{name}</button>)}</nav>
    {error&&<p className="as-alert" role="alert">{error}</p>}
    <div className={'as-body '+(tab==='Overview'?'':'as-detail')}>
    {tab==='Overview'&&<>
      <DriftOverview generation={generation} latest={latest} history={history} checkpoint={checkpoint} sha={sha} busy={busy} setSha={setSha} check={()=>check()} openTab={setTab}/>
      <section className="as-monitor"><div className="as-monitor-title"><Radio size={19}/><div><h3>Monitoring</h3><p>{schedule.enabled && schedule.frequency!=='manual' && nextCheck?'Next check · '+new Date(nextCheck).toLocaleString():'Schedule checks while this view is open.'}</p></div></div>
        <select aria-label="Monitoring frequency" value={schedule.frequency} onChange={e=>configure({...schedule,frequency:e.target.value})}><option value="manual">Manual</option><option value="1">Hourly</option><option value="6">Every 6 hours</option><option value="12">Every 12 hours</option><option value="nightly">Nightly · local midnight</option><option value="168">Weekly</option></select>
        <label className="as-switch"><input type="checkbox" aria-label="Monitor while this view is open" checked={schedule.enabled} disabled={busy} onChange={e=>configure({...schedule,enabled:e.target.checked})}/><span aria-hidden="true"/>{schedule.enabled?'On':'Off'}</label>
      </section>
    </>}
    {tab==='Overview'&&<RunnerSettings job={{format:1,source,generation,owner:repo.owner,repo:repo.repo,branch:repo.branch,baselineSha:sha.trim(),frequency:schedule.frequency==='manual'?'nightly':schedule.frequency,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone}}
      receive={report=>recordObservation({...report,outstanding:report.changes,origin:'runner'})}/>}
    {tab==='Changes'&&latest?.origin==='runner'&&<p>Runner observation. Check for changes to verify the files before merging.</p>}
    {tab==='Changes'&&<ChangeTable scope={storageScope} observation={latest} openDatabase={database} rows={rows} page={page} setPage={setPage} onReview={change=>{setFileReview({observationId:latest.id,change});setTab('Analysis');}}/>}
    {tab==='Analysis'&&<ScopeAssessment key={latest?.id} storageScope={storageScope} observation={latest} openObservations={database}/>}
    {tab==='Analysis'&&fileReview && fileReview.observationId===latest?.id && (checkpoint ?
      <FileUpdateReview key={fileReview.change.path} scope={storageScope} repo={repo} observation={latest} change={fileReview.change}
        onMerged={async()=>{setTab('History');await reconcileVersion();}}/> :
      <button disabled={busy} onClick={protect}>Protect original source checkpoint to review this update</button>)}
    {tab==='History'&&<div>{checkpoint?<p>Original source checkpoint · {checkpoint.rowCount} relationships · {new Date(checkpoint.createdAt).toLocaleString()}</p>:<button disabled={busy} onClick={protect} className="rounded border px-3 py-1">Protect original source checkpoint</button>}</div>}
    {tab==='History'&&checkpoint&&<SourceVersionHistory scope={storageScope} onRestored={reconcileVersion}/>}
    {tab==='History'&&generation>0&&<DownstreamReview key={generation} projectId={project.id} repoId={repo.id} scope={storageScope} generation={generation}/>}
    {tab==='History'&&<ObservationHistory source={source} reports={history}/>}
    </div></section>;
}
export default function AssuranceDashboard({projects}) {
  const connections=projects.flatMap(project=>(project.repos || []).filter(repo=>repo.owner && repo.repo && repo.branch).map(repo=>({project,repo,key:JSON.stringify([project.id,repo.id,repo.branch])})));
  const [selection,setSelection]=useState('');
  const connection=connections.find(c=>c.key===selection) || connections[0];
  if(!connection)return <section className="assurance"><header className="as-heading">
    <div className="as-mark"><ShieldCheck size={26}/></div><div className="as-title"><h2>Continuous Assurance</h2></div>
  </header><div className="as-body"><section className="as-card as-setup"><FolderGit2 size={26}/>
    <h4>Connect a repository</h4><p>Choose a GitHub repository and branch in Code-Based Architecture to start tracking changes.</p>
  </section></div></section>;
  const sourcePicker=<select aria-label="Project and repository" value={connection.key} onChange={e=>setSelection(e.target.value)}>{connections.map(c=><option key={c.key} value={c.key}>{c.project.name} · {c.repo.owner}/{c.repo.repo} · {c.repo.branch}</option>)}</select>;
  return <SourceMonitor key={connection.key} project={connection.project} repo={connection.repo} sourcePicker={sourcePicker}/>;
}
