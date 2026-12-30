import HazardAnalysisStart from './HazardAnalysisStart';
import ScenarioStpaRecovery from './ScenarioStpaRecovery';
import ScenarioStpaProgress from './ScenarioStpaProgress';
import {Settings,Sparkles,X,Download,Trash2,PanelLeftOpen,ChevronsDown,ChevronsUp} from 'lucide-react';
import FunctionalDiagramWorkspace from '../../components/FunctionalDiagramWorkspace';
import ProjectTabSideToolbar,{ProjectTabToolbarSection,ProjectTabToolbarField,ProjectTabToolbarButton,ProjectTabToolbarStatus} from '../../components/ProjectTabSideToolbar';
import {beginArtifactStorageWork} from '../code-architecture-assurance/artifactUtils';
import useOrdinalHazardFreshness from './useOrdinalHazardFreshness';
import {CODE_ARCHITECTURE_HAZARD_METHOD_OPTIONS,SCENARIO_STPA,unfinishedLegacyMethod} from './codeArchitectureHazardTypes';
import React,{useEffect,useMemo,useState,useRef} from 'react';
import CodeArchitectureHazardSummaryTable from './CodeArchitectureHazardSummaryTable';
import {openBoundedHazardStore} from './boundedHazardStore';
import {ordinalRunDescriptor,notifyOrdinalRun,ORDINAL_HAZARD} from './boundedHazardRunAdapter';
import {createCompressedDiskArchiveSink} from '../code-architecture-transfer/diskArchiveSink';
import {hazardResultCell,hazardResultSheet} from './hazardCsvStream';
const controlClass='rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 disabled:cursor-not-allowed disabled:opacity-50';
const fields=['Safety Constraint','Software Safety Requirement','Verification','Assumptions','Safety Significance Rationale','Guide Phrase Applicability Rationale'];
const encode=row=>row.map(value=>'"'+String(value??'').replace(/"/g,'""')+'"').join(',')+'\r\n';
export default function OrdinalHazardPanel(props){
 const resumeMethod=unfinishedLegacyMethod(props.latestRun);
 const collapsed=!!props.toolbarCollapsed;
 const [showResults,setShowResults]=useState(true),[collapseAllRequest,setCollapseAllRequest]=useState({version:0,collapsed:false});
 const [editedRun,setEditedRun]=useState(null),[search,setSearch]=useState(''),[filters,setFilters]=useState({}),[sort,setSort]=useState(''),[direction,setDirection]=useState('asc'),[offset,setOffset]=useState(0),[query,setQuery]=useState(null),[page,setPage]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0),[progress,setProgress]=useState(null);
 const [options,setOptions]=useState([]),[optionsLoading,setOptionsLoading]=useState(false),[optionsTruncated,setOptionsTruncated]=useState(false);
 const [editOrdinal,setEditOrdinal]=useState(''),[field,setField]=useState(fields[0]),[value,setValue]=useState('');
 const run=editedRun?.id===props.latestRun.id && editedRun[ORDINAL_HAZARD].revision>=props.latestRun[ORDINAL_HAZARD].revision && editedRun.validatedAssessments>=props.latestRun.validatedAssessments?editedRun:props.latestRun;
 const freshness=useOrdinalHazardFreshness(run,props);
 const revision=run[ORDINAL_HAZARD].revision,context=props.selectedOperationalContextId || 'all';
 const key=JSON.stringify([run.id,revision,run.validatedAssessments,search,filters,sort,direction,context,attempt]);
 useEffect(()=>{
  const controller=new AbortController();setBusy(true);setError('');setQuery(null);setOffset(0);
  let store;
  const timer=setTimeout(async()=>{try{store=await openBoundedHazardStore();const result=await store.prepareQuery(run.id,{search,filters,sort,direction,context,signal:controller.signal,onProgress:setProgress});if(!controller.signal.aborted)setQuery(result);}catch(e){if(!controller.signal.aborted)setError(e.message);}finally{store?.close();if(!controller.signal.aborted)setBusy(false);}},150);
  return()=>{controller.abort();clearTimeout(timer);};
 // Query identity includes all inputs; do not restart for unrelated application renders.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[key]);
 useEffect(()=>{if(!query)return;const controller=new AbortController();let store;setBusy(true);setError('');
  (async()=>{try{store=await openBoundedHazardStore();const result=await store.queryPage(query,offset,{signal:controller.signal});if(!controller.signal.aborted)setPage({...result,query,offset});}catch(e){if(!controller.signal.aborted)setError(e.message);}finally{store?.close();if(!controller.signal.aborted)setBusy(false);}})();return()=>controller.abort();
 },[query,offset]);
 useEffect(()=>{if(props.highlightedRowIndex==null)return;setShowResults(true);setSearch('');setFilters({});setSort('');setDirection('asc');if(context!=='all')props.onSelectedOperationalContextChange?.('all');},[props.highlightedRowIndex,props.forceSummaryOpenKey]); // eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>{if(query?.direct && props.highlightedRowIndex!=null)setOffset(Math.floor(props.highlightedRowIndex/256)*256);},[query,props.highlightedRowIndex,props.forceSummaryOpenKey]);
 const visiblePage=page?.query===query && page?.offset===offset?page:null;
 // Keep the table schema mounted while a new filter query loads.
 const headers=visiblePage?.headers || query?.headers || page?.headers || run.headers || [];
 const rows=useMemo(()=>visiblePage?.rows.map(row=>headers.map(header=>row.cells[header]??'')) || [],[visiblePage,headers]);
 const optionAbort=useRef(null),[optionsRequest,setOptionsRequest]=useState(null),optionsSourceKey=`${run.id}:${revision}`;
 const cancelOptions=React.useCallback(()=>{optionAbort.current?.abort();},[]);
 useEffect(()=>()=>cancelOptions(),[cancelOptions,optionsSourceKey]);
 const requestOptions=React.useCallback(async(column,needle)=>{optionAbort.current?.abort();const controller=new AbortController();optionAbort.current=controller;setOptionsRequest({column,search:needle,sourceKey:optionsSourceKey});setOptions([]);setOptionsLoading(true);let store;try{store=await openBoundedHazardStore();const result=await store.filterOptions(run.id,headers[column],{search:needle,signal:controller.signal});if(!controller.signal.aborted){setOptions(result.options);setOptionsTruncated(result.truncated);}}catch(e){if(!controller.signal.aborted)setError(e.message);}finally{store?.close();if(!controller.signal.aborted)setOptionsLoading(false);}},[run.id,headers,optionsSourceKey]);
 const save=async()=>{if(!visiblePage?.rowIndices.includes(Number(editOrdinal))){setError('Select an assessment from the loaded page before editing.');return;}const finish=beginArtifactStorageWork(run.projectId,run.repoId);let store;setBusy(true);try{store=await openBoundedHazardStore();const updated=await store.editCells(run.id,Number(editOrdinal),{[field]:value},{expectedRevision:revision});setEditedRun(ordinalRunDescriptor(updated));notifyOrdinalRun(updated);setEditOrdinal('');}catch(e){setError(e.message);}finally{store?.close();finish();setBusy(false);}};
 const exportCsv=async()=>{if(!query)return;setBusy(true);setError('');const finish=beginArtifactStorageWork(run.projectId,run.repoId);let store,sink;
  try{
   store=await openBoundedHazardStore();
   sink=await createCompressedDiskArchiveSink('hazard-assessments.csv.gz');
   const [exportHeaders]=hazardResultSheet([query.headers]);
   await sink.write('\uFEFF'+encode(exportHeaders));
   for(let start=0;start<query.count;start+=256){
    const batch=await store.queryPage(query,start);
    const [, ...exportRows]=hazardResultSheet([query.headers,...batch.rows.map(row=>query.headers.map(header=>row.cells[header]))]);
    for(const row of exportRows)await sink.write(encode(row));
   }
   const file=await sink.finish();const anchor=document.createElement('a');anchor.href=file.url;anchor.download=file.name;anchor.click();
  }catch(e){await sink?.abort().catch(()=>{});setError(e.message);}finally{store?.close();finish();setBusy(false);}
 };
 const copy=async columns=>{try{if(!query || !visiblePage)throw Error('Wait for the matching rows to finish loading.');if(query.count>256)throw Error('Use streaming export for more than one page of matching rows.');await navigator.clipboard.writeText([columns.map(i=>headers[i]).join('\t'),...rows.map(row=>columns.map(i=>hazardResultCell(row[i])).join('\t'))].join('\n'));}catch(e){setError(e.message);}};
 const remotePage={loading:!visiblePage,total:query?.count || 0,unfilteredTotal:run.validatedAssessments,rowIndices:visiblePage?.rowIndices || [],filters:Object.fromEntries(Object.entries(filters).map(([name,values])=>[headers.indexOf(name),values])),setFilter:(column,values)=>setFilters(old=>{const next={...old};if(values.length)next[headers[column]]=values;else delete next[headers[column]];return next;}),clearFilters:()=>{setFilters({});setSearch('');},options,optionsLoading,optionsTruncated,requestOptions,cancelOptions,optionsRequest,optionsSourceKey,copy};
 return <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden"><FunctionalDiagramWorkspace showControls={false} viewMode={props.splitView && props.diagram?'split':'table'} diagram={props.splitView?props.diagram:null} tableLabel="Code architecture hazard analysis table" onDiagramResize={()=>window.dispatchEvent(new Event('resize'))} table={
 <section className="flex h-full min-h-0 min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label="Saved paged STPA results" data-run-id={run.id}>
  <ProjectTabSideToolbar label="Code Architecture Hazard Analysis tools" collapsed={collapsed} onCollapsedChange={props.onToolbarCollapsedChange} className="h-full rounded-none border-0 border-r border-slate-200">
   <ProjectTabToolbarSection title="Analysis setup" collapsed={collapsed}>
    {collapsed && <ProjectTabToolbarButton icon={<Settings size={17}/>} label="Show analysis setup" collapsed onClick={()=>props.onToolbarCollapsedChange?.(false)}/>}
    {!collapsed && <fieldset disabled={props.isRunning || props.reviewMode}>{props.analysisScopeControl}</fieldset>}
    <ProjectTabToolbarField label="Method" collapsed={collapsed}>
     <select className={`${controlClass} w-full`} aria-label="Hazard method" disabled={props.isRunning || props.reviewMode} value={SCENARIO_STPA} onChange={e=>props.onMethodChange?.(e.target.value)}>{CODE_ARCHITECTURE_HAZARD_METHOD_OPTIONS.map(({value,label})=><option key={value} value={value}>{label}</option>)}</select>
    </ProjectTabToolbarField>
    {!collapsed && <p className="text-xs">Seven guide phrases per control action. Large scenarios use multiple requests with local validation.</p>}
    <ProjectTabToolbarField label={run.scenarioSelectionScope==='run'?'Saved scenarios':'Project scenario'} collapsed={collapsed}>
     <select className={`${controlClass} w-full`} aria-label="Operational context" disabled={props.isRunning || props.reviewMode} value={context} onChange={e=>props.onSelectedOperationalContextChange?.(e.target.value)}><option value="all">All contexts</option>{(props.operationalContexts || []).map(item=><option key={item.id} value={item.id}>{item.scenario}</option>)}</select>
    </ProjectTabToolbarField>
    <ProjectTabToolbarButton icon={<Settings size={17}/>} label="Project scenario catalog" collapsed={collapsed} disabled={props.isRunning || props.reviewMode || !props.onManageOperationalContexts} onClick={props.onManageOperationalContexts}/>
   </ProjectTabToolbarSection>
   <ProjectTabToolbarSection title="Actions" collapsed={collapsed}>
    {!props.reviewMode && <>
     <HazardAnalysisStart start={props.analysisStart} onRunAnalysis={props.onRunAnalysis} collapsed={collapsed}
       disabled={props.isRunning} blocked={props.analysisBlocked}/>
     {resumeMethod && <ProjectTabToolbarButton icon={<Sparkles size={17}/>} label="Continue hazard analysis" collapsed={collapsed} disabled={props.isRunning || props.analysisBlocked || !props.onRunAnalysis} onClick={()=>props.onRunAnalysis?.(resumeMethod)}/>}
     {props.isRunning && <ProjectTabToolbarButton icon={<X size={17}/>} label="Stop analysis" tone="danger" collapsed={collapsed} disabled={!props.onCancelAnalysis} onClick={props.onCancelAnalysis}/>}
    </>}
    {props.diagram && <ProjectTabToolbarButton icon={<PanelLeftOpen size={17}/>} label={props.splitView?'Table only':'Split view'} collapsed={collapsed} onClick={()=>props.onSplitViewChange?.(!props.splitView)}/>}
    <ProjectTabToolbarButton icon={<Download size={17}/>} label="Export matching CSV.gz" tone="success" collapsed={collapsed} disabled={busy || !query} onClick={exportCsv}/>
    <ProjectTabToolbarButton icon={collapseAllRequest.collapsed?<ChevronsDown size={17}/>:<ChevronsUp size={17}/>} label={collapseAllRequest.collapsed?'Expand all groups':'Collapse all groups'} collapsed={collapsed} disabled={!visiblePage || !showResults} onClick={()=>setCollapseAllRequest(old=>({version:old.version+1,collapsed:!old.collapsed}))}/>
    <ProjectTabToolbarButton icon={showResults?<ChevronsUp size={17}/>:<ChevronsDown size={17}/>} label={showResults?'Hide results':'Show results'} collapsed={collapsed} onClick={()=>setShowResults(value=>!value)}/>
    {!props.reviewMode && <ProjectTabToolbarButton icon={<Trash2 size={17}/>} label="Clear analysis…" tone="danger" collapsed={collapsed} disabled={props.isRunning || props.isResetting || !props.onClearContents} onClick={props.onClearContents}/>}
    <ProjectTabToolbarStatus collapsed={collapsed}>{run.validatedAssessments.toLocaleString()} of {run.totalAssessments.toLocaleString()} assessments durable · {run.runState}</ProjectTabToolbarStatus>
   </ProjectTabToolbarSection>
  </ProjectTabSideToolbar>
  <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
  {!props.analysisBlocked && freshness.checking && <p role="status" className="p-3">Checking saved source freshness…</p>}
  {props.sourceFreshnessUnknown && <p className="p-3">Saved scope results. Freshness against the current architecture has not been checked.</p>}
  {!props.analysisBlocked && !props.sourceFreshnessUnknown && freshness.stale && <p role="alert" className="p-3">Saved results refer to earlier source or context inputs. Generate current assessments before using them downstream. {freshness.error}</p>}
  {props.isRunning && ((props.progress?.method || props.method || SCENARIO_STPA) === SCENARIO_STPA
    ? <ScenarioStpaProgress progress={props.progress} />
    : <p role="status">{props.progress?.message}</p>)}
  {props.progress?.error && <p role="alert">{props.progress.message}</p>}
  {!props.isRunning && props.method === SCENARIO_STPA && !props.reviewMode &&
    <ScenarioStpaRecovery projectId={props.csvProjectId} repoId={props.csvRepoId} contextId={props.selectedOperationalContextId}
      recovery={props.progress?.scenarioRecovery} onRunAnalysis={props.onRunAnalysis} disabled={props.analysisBlocked || !props.onRunAnalysis} />}
  {run.pendingAttempt && <p role="status">An incomplete replacement is saved. Published results remain authoritative.</p>}
  <div className="flex flex-wrap items-center gap-2 p-3">
   <input className={controlClass} aria-label="Search all saved hazard rows" placeholder="Search all saved rows" value={search} onChange={e=>setSearch(e.target.value)}/>
   <select className={controlClass} aria-label="Sort hazard rows" value={sort} onChange={e=>setSort(e.target.value)}><option value="">Assessment order</option>{headers.map(header=><option key={header}>{header}</option>)}</select>
   <select className={controlClass} aria-label="Sort direction" value={direction} onChange={e=>setDirection(e.target.value)}><option value="asc">Ascending</option><option value="desc">Descending</option></select>
   <button className={controlClass} disabled={busy || offset===0} onClick={()=>setOffset(old=>Math.max(0,old-256))}>Previous page</button>
   <button className={controlClass} disabled={busy || !query || offset+256>=query.count} onClick={()=>setOffset(old=>old+256)}>Next page</button>
   <span>Rows {query?.count?offset+1:0}–{Math.min(offset+256,query?.count || 0)} of {query?.count || 0}</span>
  </div>
  {busy && <p role="status">Loading saved rows{progress?` (${progress.completed} / ${progress.total})`:''}…</p>}
  {error && <p role="alert">{error} <button className={controlClass} onClick={()=>setAttempt(old=>old+1)}>Retry rows</button></p>}
  {visiblePage?.rows.some(row=>row.analystBasisChanged) && <p role="alert">This page includes preserved analyst values from earlier source inputs. Review their assumptions against the current source.</p>}
  {headers.length>0 && showResults && <CodeArchitectureHazardSummaryTable collapseAllRequest={collapseAllRequest} summarySheet={[headers,...rows]} highlightedRowIndex={props.highlightedRowIndex} focusRequestKey={props.forceSummaryOpenKey} onRowFocusResolved={props.onRowFocusResolved} remotePage={remotePage} hazardMethod="STPA-Textbook" className="min-h-0 flex-1" showReview={false} onOpenArchitectureTarget={props.onOpenArchitectureTarget} functionalTraceIds={new Set((visiblePage?.rows || []).map(row=>row.cells['Trace ID']))} onCollaboratorSelectionChange={props.onCollaboratorSelectionChange} selectedOperationalContextId={context} storageKey={`ordinal-hazard:${run.id}`} />}
  {!props.reviewMode && <div className="flex flex-wrap items-center gap-2 border-t p-3">
   <select className={controlClass} aria-label="Assessment to edit" value={editOrdinal} onChange={e=>{setEditOrdinal(e.target.value);setValue(visiblePage?.rows[visiblePage.rowIndices.indexOf(Number(e.target.value))]?.cells[field] || '');}}><option value="">Select assessment to edit</option>{visiblePage?.rows.map((row,index)=><option key={row.id} value={visiblePage.rowIndices[index]}>{row.id}</option>)}</select>
   <select className={controlClass} aria-label="Assessment field" value={field} onChange={e=>{setField(e.target.value);setValue(visiblePage?.rows[visiblePage.rowIndices.indexOf(Number(editOrdinal))]?.cells[e.target.value] || '');}}>{fields.map(item=><option key={item}>{item}</option>)}</select>
   {editOrdinal!=='' && <><textarea className={controlClass} aria-label="Analyst value" value={value} onChange={e=>setValue(e.target.value)}/><button className={controlClass} disabled={busy || !visiblePage} onClick={save}>Save analyst edit</button></>}
  </div>}
 </div>
 </section>}/></div>;
}
