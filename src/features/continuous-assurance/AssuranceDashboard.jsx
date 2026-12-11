import AutomaticProgressDetails,{mergeAutomaticProgress,automaticProgressHeading,UpdateRevisionDetails} from './AutomaticProgressDetails';
import ActionsMenu from '../../components/ActionsMenu';
import RepositoryChangeHistory from './RepositoryHistoryPanel';
import {manualReviewQueue} from './manualReviewQueue';
import {captureRepositoryHistory} from './repositoryChangeHistory';
import './assurance.css';
import {runAutomaticArchitectureUpdate} from './automaticArchitectureUpdate';
import AssuranceSourcePicker, {assuranceSources} from './AssuranceSourcePicker';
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
import AssuranceSummary from './AssuranceSummaryPanel';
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

function SourceMonitor({project, repo, sourcePicker, onSourceUpdated, onOpenProject}) {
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
    try{setCheckpoint(await originalSourceCheckpoint(storageScope) || await protectSourceCheckpoint(storageScope,{baselineSha:sha}));}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  const [fileReview,setFileReview]=useState(null);
  const [tab,setTab] = useState('Overview');
  const [sha,setSha] = useState(repo.commitSha || '');
  const preferenceKey='xhandle:continuous-assurance:schedule:'+source;
  const [schedule,setSchedule]=useState(()=>{try{return JSON.parse(localStorage.getItem(preferenceKey)) || {enabled:false,frequency:'nightly'};}catch{return {enabled:false,frequency:'nightly'};}});
  const [nextCheck, setNextCheck] = useState(null);
  const updateModeKey = preferenceKey + ':architecture-updates';
  const [updateMode,setUpdateMode] = useState(() => {
    try {return localStorage.getItem(updateModeKey) === 'automatic' ? 'automatic' : 'manual';} catch {return 'manual';}
  });
  const [automaticState,setAutomaticState] = useState(null);
  const [reviewProgress,setReviewProgress]=useState([]);
  const [chunkProgress,setChunkProgress]=useState(null);
  function configureUpdates(mode) {
    try {localStorage.setItem(updateModeKey,mode);setUpdateMode(mode);}
    catch (error) {setError(error.message);}
  }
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
    if (latest && (tab==='Changes' || tab==='Analysis')) {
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
        return {...record,id};
      } finally {db.close();}
  }
  async function check(baseline=sha.trim(),version=generation,applyAutomatic=updateMode==='automatic') {
    if(controller.current)return;
    const abort=new AbortController();
    controller.current=abort;
    let report, completedRevision, savedGeneration = version;
    setBusy(true);setError('');setFileReview(null);
    if (applyAutomatic) {setChunkProgress(null);setReviewProgress([]);setAutomaticState({status:'checking',phase:'Checking repository changes'});}
    try {
      report=await assessRepository({owner:repo.owner,repo:repo.repo,branch:repo.branch,baselineSha:baseline || null,savedFiles:baseline?null:await savedFileManifest(storageScope,abort.signal),lastObservedSha:version===generation ? latest?.targetSha : null,token:repo.token || localStorage.getItem('githubToken') || '',signal:abort.signal});
      if(abort.signal.aborted)return;
      // Repository sequence is independent of the net architecture difference.
      // A failed capture retains its cursor and is retried at the next check.
      if(baseline)captureRepositoryHistory({scope:storageScope,repo,baselineSha:checkpoint?.commitSha || baseline,
        targetSha:report.targetSha,signal:abort.signal,monitoring:true,background:true}).catch(()=>{});
      const observed = await recordObservation(report,abort.signal,version);
      if (applyAutomatic) {
        setReviewProgress([{at:Date.now(),reviews:0}]);
        const result = await runAutomaticArchitectureUpdate({scope:storageScope,repo,observation:observed,
          openObservations:database,signal:abort.signal,onProgress:progress=>{
            setAutomaticState(previous=>mergeAutomaticProgress(previous,progress));
            if(Number.isFinite(progress.completedChunks))setChunkProgress(previous=>{
              const points=previous?.path===progress.path?previous.points:[];
              if(points.at(-1)?.reviews===progress.completedChunks)return previous;
              const bounded=points.length>=256?points.filter((_,index)=>index===0 || index%2===1):points;
              return {path:progress.path,total:progress.totalChunks,points:[...bounded,{at:Date.now(),reviews:progress.completedChunks}]};
            });
            if(progress.phase==='Architecture updated')setReviewProgress(previous=>{
              const points=previous.length>=256?previous.filter((_,index)=>index===0 || index%2===1):previous;
              return [...points,{at:Date.now(),reviews:(previous.at(-1)?.reviews || 0)+1}];
            });
          }});
        if (abort.signal.aborted) return;
        setCheckpoint(await originalSourceCheckpoint(storageScope));
        setGeneration(result.revision.sequence);setSha(result.revision.commitSha);
        await recordObservation({...report,baselineSha:result.revision.commitSha,outstanding:[],sinceLastCheck:[]},abort.signal,result.revision.sequence);
        savedGeneration = result.revision.sequence;
        setAutomaticState({status:'complete',...result});
        completedRevision = result.revision;
      } else if (applyAutomatic) setAutomaticState({status:'complete',files:0});

    } catch(e){
      if(!abort.signal.aborted) {
        setError(e.message);
        if (applyAutomatic) setAutomaticState({status:e.code==='ARCHITECTURE_IMPACT_REVIEW_REQUIRED'?'review-required':'error',error:e.message,path:e.sourcePath});
      }
    } finally {
      if (applyAutomatic && report) {
        try {
          const live = await activeSourceRevision(storageScope);
          setCheckpoint(await originalSourceCheckpoint(storageScope));
          setGeneration(live.sequence);setSha(live.commitSha || baseline);
          if (live.sequence !== savedGeneration && (!live.commitSha || live.commitSha === report.baselineSha || live.commitSha === report.targetSha)) {
            const synchronized = live.commitSha === report.targetSha;
            await recordObservation({...report,baselineSha:live.commitSha || baseline,
              outstanding:synchronized ? [] : report.outstanding},undefined,live.sequence);
          }
        } catch (error) {setError(error.message);}
      }
      controller.current=null;setBusy(false);
      if (abort.signal.aborted) setAutomaticState({status:'stopped',phase:'Automatic update stopped. Completed file updates are saved in History.'});
      else if (completedRevision) onSourceUpdated?.({projectId:project.id,repo,revision:completedRevision});
    }
  }
  async function reconcileVersion(revision) {
    const active=await activeSourceRevision(storageScope);
    const baseline=revision ?? active.commitSha;
    setGeneration(active.sequence);setSha(baseline);setPage(0);setFileReview(null);
    if(baseline) {
      await check(baseline,active.sequence,false);
      onSourceUpdated?.({projectId:project.id,repo,revision:{...active,commitSha:baseline}});
    }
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
  async function reviewFile(change) {
    try {
      await captureRepositoryHistory({scope:storageScope,repo,baselineSha:checkpoint?.commitSha || latest.baselineSha,targetSha:latest.targetSha,monitoring:true});
      const queue=await manualReviewQueue(storageScope,repo);
      if(queue.root){setTab('Changes');setFileReview(null);return;}
    }catch(e){setError(e.message);return;}
    setFileReview({observationId:latest.id,change});
    setTab('Analysis');
    if (!checkpoint) await protect();
  }
  const changeTable = <ChangeTable scope={storageScope} observation={latest} openDatabase={database}
    rows={rows} page={page} setPage={setPage} onReview={reviewFile} busy={busy}/>;
  const tabs=[['Overview',LayoutDashboard],['Changes',Files],['Analysis',ScanLine],['Summary',Files],['History',History]];
  return <section className="assurance">
    <header className="as-heading">
      <div className="as-mark"><ShieldCheck size={26}/></div>
      <div className="as-title"><h2>Continuous Assurance</h2><div className="as-source"><FolderGit2 size={15}/>{sourcePicker}<span className="as-branch"><GitBranch size={13}/>{repo.branch}</span></div></div>
      <button className="as-primary" disabled={busy || (!!sha && !/^[a-f0-9]{40}$/i.test(sha.trim()))} onClick={()=>check()}><RefreshCw size={15}/>{busy?'Loading…':'Check for changes'}</button>
      {onOpenProject && <ActionsMenu label="Continuous assurance project actions">
        <div className="absolute right-0 top-9 z-50 w-52 rounded-lg border border-gray-200 bg-white py-1 text-left shadow-lg">
          {[['architecture', 'Architecture'], ['table', 'Table']].map(([view, label]) => <button
            key={view} type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-gray-50"
            onClick={event => {
              event.currentTarget.closest('details')?.removeAttribute('open');
              onOpenProject({projectId:project.id, repoId:repo.id, view});
            }}>{label}</button>)}
        </div>
      </ActionsMenu>}
    </header>
    <nav aria-label="Continuous Assurance views" className="as-tabs">{tabs.map(([name,Icon])=><button key={name} aria-pressed={tab===name} onClick={()=>setTab(name)}><Icon size={15}/>{name}</button>)}</nav>
    {error&&<p className="as-alert" role="alert">{error}</p>}
    <div className={'as-body '+(tab==='Overview'?'as-overview':'as-detail')}>
    {tab==='Overview'&&<>
      <DriftOverview generation={generation} latest={latest} history={history} checkpoint={checkpoint} reviewProgress={reviewProgress} chunkProgress={chunkProgress?.path===automaticState?.path?chunkProgress:null} reviewRunning={automaticState?.status==='running'} sha={sha} busy={busy} setSha={setSha} check={()=>check()} openTab={setTab}/>
    </>}
    {(tab==='Overview' || automaticState?.status==='running' || automaticState?.status==='checking') && <section className="as-update-policy">
      <div className="as-automation-controls">
        <div className="as-automation-setting"><Radio size={16}/><h3>Monitoring</h3>
          <select aria-label="Monitoring frequency" value={schedule.frequency} onChange={e=>configure({...schedule,frequency:e.target.value})}>
            <option value="manual">Manual</option><option value="1">Hourly</option><option value="6">Every 6 hours</option>
            <option value="12">Every 12 hours</option><option value="nightly">Nightly · local midnight</option><option value="168">Weekly</option>
          </select>
          <label className="as-switch"><input type="checkbox" role="switch" aria-label="Monitor while this view is open" checked={schedule.enabled} disabled={busy}
            onChange={e=>configure({...schedule,enabled:e.target.checked})}/><span aria-hidden="true"/>{schedule.enabled?'On':'Off'}</label>
        </div>
        <div className="as-automation-setting"><ShieldCheck size={16}/><h3>Automatic architecture updates</h3>
          <label className="as-switch"><input type="checkbox" role="switch" aria-label="Automatic architecture updates" checked={updateMode==='automatic'} disabled={busy}
            onChange={event=>configureUpdates(event.target.checked?'automatic':'manual')}/><span aria-hidden="true"/>{updateMode==='automatic'?'On':'Off'}</label>
        </div>
      </div>
      <p className="as-automation-help">{schedule.enabled && schedule.frequency!=='manual' && nextCheck ?
        'Next check · '+new Date(nextCheck).toLocaleString()+' · ' : ''}Checks run while this view is open.{updateMode==='automatic'?' Automatic updates use configured AI when needed.':''}</p>
      {automaticState && <div className="as-automatic-status" role="status">
        <strong>{automaticState.status==='complete' ? automaticState.files ? 'Architecture baseline updated' : 'No outstanding source changes' :
          automaticState.status==='review-required' ? 'File impact needs review' : automaticState.status==='error' ? 'Automatic update needs attention' : automaticProgressHeading(automaticState)}</strong>
        {automaticState.status==='review-required'&&<button disabled={busy} onClick={()=>setTab('Changes')}>Review file impact</button>}
        {automaticState.path && automaticState.status!=='review-required' && <p>{automaticState.path} · {automaticState.updateStage?automaticState.phase:`${automaticState.completed || 0} / ${automaticState.total || '…'} files`}</p>}
        <UpdateRevisionDetails progress={automaticState}/>
        <AutomaticProgressDetails progress={automaticState}/>
        {automaticState.impactedFiles>0 && <p>{automaticState.impactedFiles} connected source files assessed for architecture impact.</p>}
        {automaticState.counts && <dl>{[['new','New'],['modified','Modified'],['impacted','Impacted'],['removed','Removed'],['unchangedFiles','Unchanged files']].map(([key,label]) =>
          <div key={key}><dt>{label}</dt><dd>{automaticState.counts[key].toLocaleString()}</dd></div>)}</dl>}
        {['error','review-required'].includes(automaticState.status)&&updateMode==='automatic'&&<button disabled={busy} onClick={()=>check(sha.trim(),generation,true)}>Retry automatic update</button>}
        {busy && <button onClick={()=>controller.current?.abort()}>Stop automatic update</button>}
      </div>}
    </section>}
    {tab==='Overview'&&<RunnerSettings job={{format:1,source,generation,owner:repo.owner,repo:repo.repo,branch:repo.branch,baselineSha:sha.trim(),frequency:schedule.frequency==='manual'?'nightly':schedule.frequency,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone}}
      receive={report=>recordObservation({...report,outstanding:report.changes,origin:'runner'})}/>}
    {tab==='Changes'&&latest?.origin==='runner'&&<p>Runner observation. Check for changes to verify the files before merging.</p>}
    {tab==='Changes'&&<><RepositoryChangeHistory scope={storageScope} repo={repo} onMerged={reconcileVersion}/><details><summary>Net file changes</summary>{changeTable}</details></>}
    {tab==='Analysis'&&<>
      {fileReview && fileReview.observationId===latest?.id ? <section className="as-file-workspace">
        <header><div><h3>Review architecture update</h3><p>{fileReview.change.path}</p></div>
          <button className="as-secondary" onClick={()=>setFileReview(null)}>Choose another file</button></header>
        {checkpoint ? <><p className="as-review-checkpoint"><ShieldCheck size={15}/>Recovery checkpoint saved · {checkpoint.rowCount.toLocaleString()} relationships</p><FileUpdateReview key={fileReview.change.path} scope={storageScope} repo={repo} observation={latest} change={fileReview.change}
          onMerged={async()=>{setTab('History');await reconcileVersion();}}/></> :
          <div className="as-checkpoint">
            <h3>{busy?'Saving a recovery checkpoint…':'Recovery checkpoint required'}</h3>
            <p>Keep the current architecture available in History before applying this file update.</p>
            {busy ? <p role="status">Preparing the original architecture for review…</p> :
              <button className="as-primary" onClick={protect}>Retry checkpoint and continue</button>}
          </div>}
      </section> : <section className="as-file-workspace"><h3>Choose a file to review</h3>
        <p>Inspect the proposed relationship changes for each file, then approve its architecture update.</p>{changeTable}</section>}
      <ScopeAssessment key={latest?.id} storageScope={storageScope} observation={latest} openObservations={database}/>
    </>}
    {tab==='Summary'&&<AssuranceSummary scope={storageScope} source={source} openObservations={database} generation={generation}/>}
    {tab==='History'&&<div>{checkpoint?<p>Original source checkpoint · {checkpoint.rowCount} relationships · {new Date(checkpoint.createdAt).toLocaleString()}</p>:<button disabled={busy} onClick={protect} className="rounded border px-3 py-1">Protect original source checkpoint</button>}</div>}
    {tab==='History'&&checkpoint&&<SourceVersionHistory scope={storageScope} onRestored={async revision=>{configureUpdates('manual');setAutomaticState(null);await reconcileVersion(revision);}}/>}
    {tab==='History'&&generation>0&&<DownstreamReview key={generation} projectId={project.id} repoId={repo.id} scope={storageScope} generation={generation}/>}
    {tab==='History'&&<RepositoryChangeHistory scope={storageScope} repo={repo} onMerged={reconcileVersion}/>}
    {tab==='History'&&<ObservationHistory source={source} reports={history}/>}
    </div></section>;
}
export default function AssuranceDashboard({projects,onSourceUpdated,initialProjectId,initialRepoId,onOpenProject}) {
  const entries = assuranceSources(projects);
  const [selection, setSelection] = useState(null);
  const connection = entries.find(item => item.key === selection?.key && !item.reason);
  const selected = connection ? {...connection, repo:{...connection.repo, branch:selection.repo.branch}} :
    entries.find(item => item.project.id === initialProjectId && item.repo?.id === initialRepoId && !item.reason && item.repo.branch) ||
    entries.find(item => (!initialProjectId || item.project.id === initialProjectId) && !item.reason && item.repo.branch);
  const sourcePicker = <AssuranceSourcePicker projects={projects} selected={selected} onSelect={setSelection}/>;
  if (!selected) return <section className="assurance"><header className="as-heading">
    <div className="as-mark"><ShieldCheck size={26}/></div><div className="as-title"><h2>Continuous Assurance</h2></div>
  </header><div className="as-body"><section className="as-card as-setup"><FolderGit2 size={26}/>
    <h4>Choose an architecture source</h4><p>Explore saved code-based projects and choose a repository revision to monitor.</p>{sourcePicker}
  </section></div></section>;
  return <SourceMonitor key={JSON.stringify([selected.key,selected.repo.owner,selected.repo.repo,selected.repo.branch])} project={selected.project} repo={selected.repo} sourcePicker={sourcePicker} onSourceUpdated={onSourceUpdated} onOpenProject={onOpenProject}/>;
}
