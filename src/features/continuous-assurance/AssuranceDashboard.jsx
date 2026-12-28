import {useActivityCenter} from '../../components/activity/ActivityCenter';
import AutomaticProgressDetails,{mergeAutomaticProgress,automaticProgressHeading,UpdateRevisionDetails} from './AutomaticProgressDetails';
import ActionsMenu from '../../components/ActionsMenu';
import RepositoryChangeHistory from './RepositoryHistoryPanel';
import {manualReviewQueue} from './manualReviewQueue';
import {captureRepositoryHistory} from './repositoryChangeHistory';
import './assurance.css';
import {runAutomaticArchitectureUpdate} from './automaticArchitectureUpdate';
import AssuranceSourcePicker, {assuranceSources} from './AssuranceSourcePicker';
import {Network, DraftingCompass, ShieldCheck, GitBranch, RefreshCw, LayoutDashboard, Files, ScanLine, History, Radio, FolderGit2} from 'lucide-react';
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
import AssuranceDocumentHistory from './AssuranceDocumentHistory';
import {assessRepository} from './repositoryAssessment';
import {registerDesktopUpdateSave} from '../../lib/desktopUpdateSave';
import ArchitectureRunCheckpoints from '../code-architecture-context/ArchitectureRunCheckpoints';
import {
  ASSURANCE_PREFERENCES_CHANGED, assurancePreferenceKey, assuranceSourceId, assuranceWorkflowStages, updateAssuranceDownstream, workflowForSource,
} from './assuranceWorkflow';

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

function SourceMonitor({visible,project, repo, sourcePicker, onSourceUpdated, onOpenProject, assuranceRuntime}) {
  const {startActivity,updateActivity,finishActivity}=useActivityCenter();
  const source = assuranceSourceId(project, repo);
  const enrolled = Boolean(workflowForSource(project, repo));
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
  const [area,setArea]=useState('architecture');
  const architecture=area==='architecture';
  const [tab,setTab] = useState('Overview');
  const [repositoryMode,setRepositoryMode]=useState(false);
  const [sha,setSha] = useState(repo.commitSha || '');
  const preferenceKey=assurancePreferenceKey(source);
  const [schedule,setSchedule]=useState(()=>{try{return JSON.parse(localStorage.getItem(preferenceKey)) || {enabled:false,frequency:'nightly'};}catch{return {enabled:false,frequency:'nightly'};}});
  const [nextCheck, setNextCheck] = useState(null);
  const updateModeKey = preferenceKey + ':architecture-updates';
  const [updateMode,setUpdateMode] = useState(() => {
    try {return localStorage.getItem(updateModeKey) === 'automatic' ? 'automatic' : 'manual';} catch {return 'manual';}
  });
  useEffect(() => {
    const refresh = () => {
      try {
        setSchedule(JSON.parse(localStorage.getItem(preferenceKey)) || { enabled:false, frequency:'nightly' });
        setUpdateMode(localStorage.getItem(updateModeKey) === 'automatic' ? 'automatic' : 'manual');
      } catch (error) { setError(error.message); }
    };
    window.addEventListener(ASSURANCE_PREFERENCES_CHANGED, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(ASSURANCE_PREFERENCES_CHANGED, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [preferenceKey, updateModeKey]);
  const [automaticState,setAutomaticState] = useState(() => {
    const workflow = workflowForSource(project,repo);
    return workflow?.pending ? { status:'stopped', phase:'Continuous Assurance progress saved',
      stages:assuranceWorkflowStages(workflow.options), completedStages:1 + Object.keys(workflow.pending.completed).length } : null;
  });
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
  const busyRef=useRef(busy);
  busyRef.current=busy;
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
    if (controller.current || (applyAutomatic && assuranceRuntime?.sourceBusy?.())) return;
    const run = () => runCheck(baseline,version,applyAutomatic);
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request('xhandle:assurance-monitor:' + storageScope, { ifAvailable:true }, lock => lock && run());
    }
    return run();
  }
  async function runCheck(baseline,version,applyAutomatic) {
    const abort=new AbortController();
    const activityId='continuous-assurance:'+crypto.randomUUID();
    const sourceLabel=repo.owner+'/'+repo.repo+' · '+repo.branch;
    startActivity(activityId,{
      title:'Continuous Assurance',
      project:{workspace:'continuous-assurance',id:project.id,name:project.name || repo.repo,repoId:repo.id,branch:repo.branch},
      message:sourceLabel+' · Checking repository changes',
    });
    let failure,progressState={};
    let unregisterUpdateSave, settle;
    const drained = new Promise(resolve => { settle = resolve; });
    controller.current=abort;
    let report, completedRevision, downstreamUpdated = false, savedGeneration = version;
    setBusy(true);setError('');setFileReview(null);
    if (applyAutomatic) {setChunkProgress(null);setReviewProgress([]);setAutomaticState({status:'checking',phase:'Checking repository changes'});}
    const updateDownstream = async resumeOnly => {
      if (!enrolled || !assuranceRuntime) return;
      const result = await updateAssuranceDownstream({
        project, repo, signal: abort.signal, resumeOnly,
        organization: assuranceRuntime.organization?.(project.id), hazardRegistry: assuranceRuntime.hazardRegistry,
        onSafetyState: assuranceRuntime.onSafetyState,
        onProgress: ({ stage, message, step, completed, total, indeterminate, progressLabel, stages, completedStages }) => {
          if (abort.signal.aborted) return;
          progressState = { status:'running', phase:stage, downstream:true, detail:message, stages, completedStages, path:null };
          setAutomaticState(progressState);
          updateActivity(activityId, { message: stage + ' · ' + message, step: completed ?? step ?? 0, total: total || 0, indeterminate, progressLabel });
        },
      });
      downstreamUpdated ||= Boolean(result?.updated);
    };
    try {
      unregisterUpdateSave = registerDesktopUpdateSave({ stop: () => abort.abort(), save: () => drained });
      if (applyAutomatic) await updateDownstream(true);
      report=await assessRepository({owner:repo.owner,repo:repo.repo,branch:repo.branch,baselineSha:baseline || null,savedFiles:baseline?null:await savedFileManifest(storageScope,abort.signal),lastObservedSha:version===generation ? latest?.targetSha : null,token:repo.token || localStorage.getItem('githubToken') || '',signal:abort.signal});
      if(abort.signal.aborted)return;
      // Repository sequence is independent of the net architecture difference.
      // A failed capture retains its cursor and is retried at the next check.
      if(baseline)captureRepositoryHistory({scope:storageScope,repo,baselineSha:checkpoint?.commitSha || baseline,
        targetSha:report.targetSha,signal:abort.signal,monitoring:true,background:true}).catch(()=>{});
      const observed = await recordObservation(report,abort.signal,version);
      if (applyAutomatic) {
        setReviewProgress([{at:Date.now(),reviews:0}]);
        const result = await runAutomaticArchitectureUpdate({scope:storageScope,repo,observation:observed,repositoryMode,
          openObservations:database,signal:abort.signal,onProgress:progress=>{
            if(abort.signal.aborted)return;
            progressState=mergeAutomaticProgress(progressState,progress);
            setAutomaticState(progressState);
            const {completed=0,total=0,path,phase,totalChunks,completedChunks=0}=progressState;
            updateActivity(activityId,{
              step:completed,total,
              message:[sourceLabel,phase,path].filter(Boolean).join(' · '),
              progressLabel:[total && `${completed} / ${total} files`,totalChunks && `${completedChunks} / ${totalChunks} chunks saved`].filter(Boolean).join(' · '),
            });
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
        completedRevision = result.revision;
        await updateDownstream(false);
        setAutomaticState({status:'complete',...result,downstreamUpdated,stages:progressState.stages,completedStages:progressState.stages?.length});
      }

    } catch(e){
      if(!abort.signal.aborted) {
        failure=e;
        setError(e.message);
        if (applyAutomatic) setAutomaticState({...progressState,status:e.code==='ARCHITECTURE_IMPACT_REVIEW_REQUIRED'?'review-required':'error',error:e.message,path:e.sourcePath,deferredFiles:e.deferredFiles,completed:e.completed??progressState.completed,total:e.total??progressState.total});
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
        } catch (error) {failure ||= error;setError(error.message);}
      }
      const outcome=abort.signal.aborted?'canceled':failure?'error':'success';
      const message=abort.signal.aborted?'Check stopped':failure?.code==='ARCHITECTURE_IMPACT_REVIEW_REQUIRED'?
        'File impact needs review':failure?'Check failed. Open Continuous Assurance for details.':
        downstreamUpdated?'Continuous Assurance update complete':completedRevision?'Architecture baseline updated':'Repository check complete';
      finishActivity(activityId,outcome,message);
      controller.current=null;setBusy(false);
      if (abort.signal.aborted) setAutomaticState({...progressState,status:'stopped',phase:'Automatic update stopped. Completed stages are saved.'});
      unregisterUpdateSave?.();
      settle();
      if (completedRevision) onSourceUpdated?.({projectId:project.id,repo,revision:completedRevision});
    }
  }
  async function repair(){
    if(controller.current)return;
    const abort=new AbortController();
    controller.current=abort;
    setBusy(true);setError('');setTab('Overview');setFileReview(null);
    const activityId='continuous-assurance:'+crypto.randomUUID();
    const sourceLabel=repo.owner+'/'+repo.repo+' · '+repo.branch;
    startActivity(activityId,{title:'Architecture repair',
      project:{workspace:'continuous-assurance',id:project.id,name:project.name||repo.repo,repoId:repo.id,branch:repo.branch},
      message:sourceLabel+' · Inspecting saved architecture'});
    let failure;
    const progress=event=>{
      if(abort.signal.aborted)return;
      setAutomaticState({...event,updateStage:'aggregate',status:'running'});
      updateActivity(activityId,{message:sourceLabel+' · '+event.phase});
    };
    progress({phase:'Inspecting saved architecture',path:repo.repo});
    try{
      const {repairArchitecture}=await import('./savedRepositoryUpdate');
      const result=await repairArchitecture({scope:storageScope,repo,signal:abort.signal,onProgress:progress});
      setAutomaticState({...result,status:'complete',repaired:true});
      setGeneration(result.revision.sequence);
      setSha(result.revision.commitSha);
      onSourceUpdated?.({projectId:project.id,repo,revision:result.revision});
    }catch(error){
      failure=error;
      setAutomaticState(null);
      if(!abort.signal.aborted)setError(error.message);
    }finally{
      finishActivity(activityId,abort.signal.aborted?'canceled':failure?'error':'success',
        abort.signal.aborted?'Repair stopped':failure?'Repair failed. Open Continuous Assurance for details.':'Architecture repair complete');
      controller.current=null;setBusy(false);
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
  const scheduledTick=useRef(null);
  const scheduleNext=()=> {
    const now=new Date(Date.now());
    if(schedule.frequency==='nightly')return new Date(now.getFullYear(),now.getMonth(),now.getDate()+1).getTime();
    return now.getTime()+Number(schedule.frequency)*3600000;
  };
  useEffect(()=>{
    if ((!visible && !enrolled) || !schedule.enabled || schedule.frequency === 'manual') {
      setNextCheck(null);
      return;
    }
    let due = Number(localStorage.getItem(dueKey)) || scheduleNext();
    setNextCheck(due);
    localStorage.setItem(dueKey, String(due));
    const tick=()=>{
      if (Date.now() >= due && !busyRef.current && !controller.current && (!enrolled || !assuranceRuntime?.sourceBusy?.())) {
        due = scheduleNext();
        setNextCheck(due);
        localStorage.setItem(dueKey, String(due));
        checkRef.current();
      }
    };
    const timer=setInterval(tick,30000);
    scheduledTick.current=tick;
    return ()=>{scheduledTick.current=null;clearInterval(timer);};
  },[schedule,visible,enrolled]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (enrolled && !busy) scheduledTick.current?.();
  }, [busy, enrolled]);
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
  if(!visible)return null;
  const changeTable = <ChangeTable scope={storageScope} observation={latest} openDatabase={database}
    rows={rows} page={page} setPage={setPage} onReview={reviewFile} busy={busy}/>;
  const tabs=[['Overview',LayoutDashboard],['Changes',Files],['Analysis',ScanLine],['Summary',Files],['History',History]];
  return <section className="assurance">
    <header className="as-heading">
      <div className="as-mark"><ShieldCheck size={26}/></div>
      <div className="as-title"><h2>Continuous Assurance</h2><div className="as-source"><FolderGit2 size={15}/>{sourcePicker}<span className="as-branch"><GitBranch size={13}/>{repo.branch}</span></div></div>
      {architecture && <button className="as-primary" disabled={busy || (!!sha && !/^[a-f0-9]{40}$/i.test(sha.trim()))} onClick={()=>check()}><RefreshCw size={15}/>{busy?'Loading…':'Check for changes'}</button>}
      {architecture && onOpenProject && <ActionsMenu label="Continuous assurance project actions">
        <div className="absolute right-0 top-9 z-50 w-52 rounded-lg border border-gray-200 bg-white py-1 text-left shadow-lg">
          {[['architecture', 'Architecture'], ['table', 'Table']].map(([view, label]) => <button
            key={view} type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-gray-50"
            onClick={event => {
              event.currentTarget.closest('details')?.removeAttribute('open');
              onOpenProject({projectId:project.id, repoId:repo.id, view});
            }}>{label}</button>)}
          {checkpoint&&<button type="button" disabled={busy} className="w-full px-3 py-2 text-left text-sm hover:bg-gray-50"
            title="Review the last two repository updates and refresh the functional model using configured AI"
            onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');repair();}}>Repair architecture</button>}
        </div>
      </ActionsMenu>}
    </header>
    <nav aria-label="Assurance areas" className="as-workspace-tabs">
      {[
        ['architecture','Software Architecture',Network],
        ['safety','Safety Analysis',ShieldCheck],
        ['design','Design Artifacts',DraftingCompass]
      ].map(([id,label,Icon])=><button type="button" key={id} aria-pressed={area===id} onClick={()=>setArea(id)}>
        <Icon size={15} aria-hidden="true"/>{label}
      </button>)}
    </nav>
    {error&&<p className="as-alert" role="alert">{error}</p>}
    {!architecture ? <div className="as-body as-detail">
      {busy ? <p role="status">Waiting for the architecture check to finish…</p> :
        <DownstreamReview key={area+generation} area={area} projectId={project.id} repoId={repo.id}
          scope={storageScope} generation={generation}
          onOpen={onOpenProject && (item=>onOpenProject({projectId:project.id,repoId:repo.id,view:area,item}))}/>}
    </div> : <>
    <nav aria-label="Continuous Assurance views" className="as-tabs">{tabs.map(([name,Icon])=><button key={name} aria-pressed={tab===name} onClick={()=>setTab(name)}><Icon size={15}/>{name}</button>)}</nav>
    <div className={'as-body '+(tab==='Overview'?'as-overview':tab==='History'?'as-detail as-history':'as-detail')}>
    {tab==='Overview'&&<>
      {updateMode==='automatic'&&<label className="as-update-policy"><input type="checkbox" checked={repositoryMode} disabled={busy} onChange={e=>setRepositoryMode(e.target.checked)}/> Analyze changes together · Preview
        <span className="as-automation-help"> Use the saved architecture for repository-wide updates during this session.</span></label>}
      <DriftOverview updateProgress={automaticState} generation={generation} latest={latest} history={history} checkpoint={checkpoint} reviewProgress={reviewProgress} chunkProgress={chunkProgress?.path===automaticState?.path?chunkProgress:null} reviewRunning={automaticState?.status==='running'} sha={sha} busy={busy} setSha={setSha} check={()=>check()} openTab={setTab}/>
    </>}
    {(tab==='Overview' || automaticState?.status==='running' || automaticState?.status==='checking') && <section className="as-update-policy">
      <div className="as-automation-controls">
        <div className="as-automation-setting"><Radio size={16}/><h3>Monitoring</h3>
          <select aria-label="Monitoring frequency" value={schedule.frequency} onChange={e=>configure({...schedule,frequency:e.target.value})}>
            <option value="manual">Manual</option><option value="1">Hourly</option><option value="6">Every 6 hours</option>
            <option value="12">Every 12 hours</option><option value="nightly">Nightly · local midnight</option><option value="168">Weekly</option>
          </select>
          <label className="as-switch"><input type="checkbox" role="switch" aria-label={enrolled ? 'Monitor while the app is open' : 'Monitor while this view is open'} checked={schedule.enabled} disabled={busy}
            onChange={e=>configure({...schedule,enabled:e.target.checked})}/><span aria-hidden="true"/>{schedule.enabled?'On':'Off'}</label>
        </div>
        <div className="as-automation-setting"><ShieldCheck size={16}/><h3>{enrolled ? 'Automatic engineering updates' : 'Automatic architecture updates'}</h3>
          <label className="as-switch"><input type="checkbox" role="switch" aria-label={enrolled ? 'Automatic engineering updates' : 'Automatic architecture updates'} checked={updateMode==='automatic'} disabled={busy}
            onChange={event=>configureUpdates(event.target.checked?'automatic':'manual')}/><span aria-hidden="true"/>{updateMode==='automatic'?'On':'Off'}</label>
        </div>
      </div>
      <p className="as-automation-help">{schedule.enabled && schedule.frequency!=='manual' && nextCheck ?
        'Next check · '+new Date(nextCheck).toLocaleString()+' · ' : ''}{enrolled ? 'Scheduled checks run while xHandle is open.' : 'Scheduled checks start while this view is open. Active checks continue when you navigate away.'}{updateMode==='automatic'?' Automatic updates use configured AI when needed.':''}</p>
      {automaticState && <div className="as-automatic-status" role="status">
        {automaticState.stages && <ArchitectureRunCheckpoints stages={automaticState.stages} completedStages={automaticState.completedStages}
          state={automaticState.status==='stopped' ? 'canceled' : automaticState.status==='review-required' ? 'error' : automaticState.status}/>}
        <strong>{automaticState.repaired?'Architecture repaired at the saved baseline':automaticState.status==='complete' ? automaticState.downstreamUpdated ? 'Continuous Assurance update complete' : automaticState.files ? 'Architecture baseline updated' : (automaticState.plan?.excludedTests || automaticState.plan?.excludedNonProduction) ? 'Only excluded files changed · baseline updated' : 'No outstanding source changes' :
          automaticState.status==='review-required' ? automaticState.deferredFiles?.length ? 'Independent work finished · unresolved files need review' : 'File impact needs review' : automaticState.status==='error' ? 'Automatic update needs attention' : automaticProgressHeading(automaticState)}</strong>
        {automaticState.status==='review-required'&&<button disabled={busy} onClick={()=>setTab('Changes')}>Review file impact</button>}
        {automaticState.path && automaticState.status!=='review-required' && <p>{automaticState.path} · {automaticState.updateStage?automaticState.phase:`${automaticState.completed || 0} / ${automaticState.total || '…'} files`}</p>}
        {automaticState.deferredFiles?.length>0 && <details><summary>{automaticState.deferredFiles.length} unresolved files</summary>
          <ul>{automaticState.deferredFiles.map(file=><li key={file.path}><strong>{file.path}</strong> — {file.reason}</li>)}</ul>
        </details>}
        {automaticState.functional&&<p>Functional architecture verified · {automaticState.functional.active} active relationships · {automaticState.functional.processed} refreshed</p>}
        <UpdateRevisionDetails progress={automaticState}/>
        <AutomaticProgressDetails progress={automaticState}/>
        {automaticState.downstream && <p>{automaticState.phase} · {automaticState.detail}</p>}
        {automaticState.impactedFiles>0 && <p>{automaticState.impactedFiles} connected source files assessed for architecture impact.</p>}
        {automaticState.counts && <dl>{[['new','New'],['modified','Modified'],['impacted','Impacted'],['removed','Removed'],['unchangedFiles','Unchanged files']].map(([key,label]) =>
          <div key={key}><dt>{label}</dt><dd>{automaticState.counts[key]?.toLocaleString()??'—'}</dd></div>)}</dl>}
        {['error','review-required','stopped'].includes(automaticState.status)&&updateMode==='automatic'&&<button disabled={busy} onClick={()=>check(sha.trim(),generation,true)}>Retry automatic update</button>}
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
    {tab==='Summary'&&<AssuranceSummary projectId={project.id} repoId={repo.id} scope={storageScope} source={source} openObservations={database} generation={generation}/>}
    {tab==='History'&&<AssuranceDocumentHistory key={storageScope} projectId={project.id} repoId={repo.id} scope={storageScope} source={source} openObservations={database} generation={generation}/>}
    {tab==='History'&&<section className="as-history-tools" aria-label="History tools">
      <details>
        <summary>Compare or restore versions</summary>
        {checkpoint?<p>Original source checkpoint · {checkpoint.rowCount} relationships · {new Date(checkpoint.createdAt).toLocaleString()}</p>:
          <button disabled={busy} onClick={protect} className="as-secondary">Protect original source checkpoint</button>}
        {checkpoint&&<SourceVersionHistory scope={storageScope} onRestored={async revision=>{configureUpdates('manual');setAutomaticState(null);await reconcileVersion(revision);}}/>}
      </details>
      {generation>0&&<details>
        <summary>Review linked hazard analyses and design items</summary>
        <DownstreamReview key={generation} projectId={project.id} repoId={repo.id} scope={storageScope} generation={generation}/>
      </details>}
      <details>
        <summary>Repository check log</summary>
        <ObservationHistory source={source} reports={history}/>
      </details>
    </section>}
    </div></>} </section>;
}
function monitorKey({key,repo}) {
  return JSON.stringify([key,repo.owner,repo.repo,repo.branch]);
}

export default function AssuranceDashboard({projects,onSourceUpdated,initialProjectId,initialRepoId,initialBranch,onOpenProject,visible=true,onSelectSource,assuranceRuntime}) {
  const {activities}=useActivityCenter();
  const [selection,setSelection]=useState(null);
  const [,refreshPreferences]=useState(0);
  useEffect(() => {
    const refresh = () => refreshPreferences(value => value + 1);
    window.addEventListener(ASSURANCE_PREFERENCES_CHANGED, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(ASSURANCE_PREFERENCES_CHANGED, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  const running=[...activities.values()].filter(item=>item.status==='running' && item.project?.workspace==='continuous-assurance');
  const entries=assuranceSources(projects).filter(item=>!item.reason);
  function resolve(projectId,repoId,branch){
    const entry=entries.find(item=>item.project.id===projectId && item.repo.id===repoId);
    if(!entry || !(branch || entry.repo.branch))return null;
    return branch ? {...entry,repo:{...entry.repo,branch}} : entry;
  }
  const selected=visible && (resolve(selection?.projectId ?? initialProjectId,selection?.repoId ?? initialRepoId,selection?.branch ?? initialBranch) ||
    entries.find(item=>(!initialProjectId || item.project.id===initialProjectId) && item.repo.branch));
  const select=item=>(onSelectSource || setSelection)({projectId:item.project.id,repoId:item.repo.id,branch:item.repo.branch});
  const sourcePicker=<AssuranceSourcePicker projects={projects} selected={selected} onSelect={select}/>;

  // Keep scheduled sources and active checks mounted across workspace changes.
  const monitors=new Map();
  if (assuranceRuntime) for (const entry of entries) {
    if (entry.repo.branch && workflowForSource(entry.project,entry.repo)) monitors.set(monitorKey(entry),entry);
  }
  for(const {project} of running){
    const entry=resolve(project.id,project.repoId,project.branch);
    if(entry)monitors.set(monitorKey(entry),entry);
  }
  const currentKey=selected && monitorKey(selected);
  if(selected)monitors.set(currentKey,selected);
  return <>
    {[...monitors].map(([key,item])=><SourceMonitor key={key} visible={key===currentKey}
      project={item.project} repo={item.repo} sourcePicker={sourcePicker}
      onSourceUpdated={onSourceUpdated} onOpenProject={onOpenProject} assuranceRuntime={assuranceRuntime}/>)}
    {visible && !selected && <section className="assurance"><header className="as-heading">
    <div className="as-mark"><ShieldCheck size={26}/></div><div className="as-title"><h2>Continuous Assurance</h2></div>
  </header><div className="as-body"><section className="as-card as-setup"><FolderGit2 size={26}/>
    <h4>Choose an architecture source</h4><p>Explore saved code-based projects and choose a repository revision to monitor.</p>{sourcePicker}
  </section></div></section>}
  </>;
}
