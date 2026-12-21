import HazardGroups from './HazardGroups';
import useHazardGroups from './useHazardGroups';
import HazardAnalysisStart from './HazardAnalysisStart';
import {sheetReadOptions} from './hazardSheetProjection';
import {downloadHazardFile} from './downloadHazardFile';
import {hazardCsvParts} from './hazardCsvStream';
import {hazardJsonParts} from './hazardJson';
import {resolveCodeArchitectureHazardRun} from './codeArchitectureHazardStore';
import {profileLabel} from './scenarioStpaProfile';
import ScenarioLineItems from './ScenarioLineItems';
import ScenarioStpaRecovery from './ScenarioStpaRecovery';
import ScenarioStpaProgress from './ScenarioStpaProgress';
import HazardRestorationNotice from './HazardRestorationNotice';
import HazardClearRecoveryNotice from './HazardClearRecoveryNotice';
import useHazardCsvImport from './useHazardCsvImport';
import XHandleWorkingMark from '../../components/XHandleWorkingMark';
import { HAZARD_SOURCE_INCOMPLETE } from './hazardSourceIntegrity';
import TablePreparationProgress from '../code-architecture-assurance/TablePreparationProgress';
import HazardRunRecoveryNotice from './HazardRunRecoveryNotice';
import { SHOW_TABLE_REVIEW_NOTICES } from "../../components/tablePresentation";
import { fillNotApplicableHazardSummary } from '../project-hazard-analysis/hazardNotApplicableCells';
import {scenarioReport} from './scenarioStpaCsv';
import { buildFunctionalModelRows, functionalModelIsReady } from '../code-architecture-context/functionalModel';
import FunctionalDiagramWorkspace from '../../components/FunctionalDiagramWorkspace';
import { filterCodeArchitectureHazardRowsByContext } from './codeArchitectureHazardGrouping';
import HazardCsvIssuesModal from '../project-hazard-analysis/HazardCsvIssuesModal';
import { ensureHazardAnalysisRowIds } from '../project-hazard-analysis/classificationResolutionStatus';
import { applyHazardAnalysisCsvImport, planHazardAnalysisCsvImport, describeHazardCsvPlan } from '../project-hazard-analysis/hazardAnalysisCsv';
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronsDown,
  ChevronsUp,
  Download,
  PanelLeftOpen,
  Upload,
  RotateCcw,
  Settings,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import ProjectTabSideToolbar, {
  ProjectTabToolbarButton,
  ProjectTabToolbarField,
  ProjectTabToolbarSection,
  ProjectTabToolbarStatus,
} from "../../components/ProjectTabSideToolbar";
import {
  getEffectiveHazardOperationalContexts,
  getHazardOperationalContextLabel,
} from "../project-hazard-analysis/hazardOperationalContexts";
import {
  CODE_ARCHITECTURE_HAZARD_METHOD_OPTIONS, SCENARIO_STPA, unfinishedLegacyMethod,
} from "./codeArchitectureHazardTypes";
import { effectiveCodeArchitectureHazardRows, isCodeArchitectureHazardAnalysisStale } from "./codeArchitectureHazardUtils";
import { summarizeCodeArchitectureHazardEligibility } from "./codeArchitectureHazardEligibility";
import CodeArchitectureHazardSummaryTable from "./CodeArchitectureHazardSummaryTable";



export function PreparedCodeArchitectureHazardPanel({
  analysisScopeControl,
  analysisStart,
  hazardScope,
  analysisBlocked = false,
  preparedView,
  tablePage,
  cbaRows = [],
  latestRun,
  restoration,
  draftRun,
  csvProjectId, csvRepoId,
  draftLoading=false, draftProgress=0, draftError=null, onRetryDraft, onPrepareDraft, onCancelDraft,
  diagram,
  splitView = false,
  onSplitViewChange,
  onImportSummary,
  method = SCENARIO_STPA,
  onMethodChange,
  onRunAnalysis,
  onRetrySave,
  onCancelAnalysis,
  isRunning = false,
  progress,
  operationalContexts = [],
  selectedOperationalContextId = "all",
  onSelectedOperationalContextChange,
  onManageOperationalContexts,
  toolbarCollapsed = false,
  onToolbarCollapsedChange,
  reviewItems = [],
  reviewByRow,
  reviewDrawerOptions,
  forceSummaryOpenKey,
  highlightedRowIndex,
  onRowFocusResolved,
  onOpenArchitectureTarget,
  onClearContents,
  clearStatus,
  isResetting = false,
  onRestoreCleared,
  onDeleteSummaryRow,
  onCollaboratorSelectionChange,
  collaboratorSelection,
  importInputRef,
  reviewMode = false,
  sourceFreshnessUnknown = false,
  organizationContext,
  streamingCsvImport = false,
}) {
  const summarySheet = useMemo(() => preparedView?.summarySheet || fillNotApplicableHazardSummary(ensureHazardAnalysisRowIds(
    latestRun?.generatedSheets?.Summary || draftRun?.generatedSheets?.Summary || []
  )), [latestRun?.generatedSheets?.Summary, draftRun?.generatedSheets?.Summary, preparedView]);
  const unresolvedApplicabilityCount = useMemo(() => {
    const header = summarySheet[0] || [];
    const valueIndex = header.indexOf('Guide Phrase Applicable');
    const originIndex = header.indexOf('Guide Phrase Applicability Origin');
    return summarySheet.slice(1).filter(row => row[valueIndex] === 'Needs Review' && row[originIndex] === 'Automatic screening').length;
  }, [summarySheet]);
  const functionalTraceIds = useMemo(() => preparedView?.functionalTraceIds || (functionalModelIsReady(cbaRows)
    ? new Set(buildFunctionalModelRows(cbaRows).map(row => row.traceId)) : new Set()), [cbaRows, preparedView]);
  const csvInputRef = useRef(null);
  const visibleSummaryRef = useRef(null);
  const [csvIssues, setCsvIssues] = useState([]);
  const [legacyImporting, setImporting] = useState(false);
  const csvSource = latestRun || draftRun;
  const csvImport = useHazardCsvImport(csvProjectId ?? csvSource?.projectId, csvRepoId ?? csvSource?.repoId, operationalContexts);
  const importing = legacyImporting || (streamingCsvImport && csvImport.active);
  const [pendingImport, setPendingImport] = useState(null);
  const [importStatus, setImportStatus] = useState("");
  const handleVisibleSummary = useCallback((sheet) => {
    visibleSummaryRef.current = { sheet, source: summarySheet, context: selectedOperationalContextId };
  }, [summarySheet, selectedOperationalContextId]);
  const [auditError,setAuditError] = useState('');
  const downloadSummaryCsv = (sheet,repoName,project) => {
    if (!Array.isArray(sheet?.[0]) || sheet.length<2) return;
    setAuditError('');
    const safeName=String(repoName || 'code_architecture').replace(/[^a-z0-9._-]+/gi,'_');
    const name=`${safeName}_hazard_analysis_${new Date().toISOString().slice(0,10)}.csv`;
    return downloadHazardFile(name,'text/csv;charset=utf-8;',hazardCsvParts(sheet,project)).catch(error=>setAuditError(error.message));
  };
  const exportAudit = async () => {
    setAuditError('');
    try {
      const {generatedSheets,organizationProfileProvenance} = await resolveCodeArchitectureHazardRun(latestRun,sheetReadOptions(latestRun,true));
      const audit = generatedSheets?.['Scenario Audit'];
      if (!audit?.length) throw new Error('This run has no generation audit.');
      function* parts() {
        yield '{"scenarios":[';
        for (let i=1;i<audit.length;i++) {
          const [id,json]=audit[i];
          if (i>1) yield ',';
          yield* hazardJsonParts({id,...JSON.parse(json)});
        }
        yield ']';
        const other={organizationProfileProvenance,sources:generatedSheets['Functional Decomposition'],guideDecisions:generatedSheets['Guide Phrase Decisions']};
        for (const [key,value] of Object.entries(other)) {
          if (value===undefined) continue;
          yield ','+JSON.stringify(key)+':';
          yield* hazardJsonParts(value);
        }
        yield '}';
      }
      await downloadHazardFile('scenario-stpa-audit.json','application/json',parts());
    } catch (error) { setAuditError(error.message); }
  };
  const exportCsv = (report = false) => {
    if(tablePage){tablePage.exportCsv(report ? scenarioReport : undefined);return;}
    const visible = visibleSummaryRef.current;
    const sheet = visible?.source === summarySheet && visible?.context === selectedOperationalContextId
      ? visible.sheet
      : [summarySheet[0], ...filterCodeArchitectureHazardRowsByContext(summarySheet[0],
        summarySheet.slice(1).map(row => ({ row })), selectedOperationalContextId).map(({ row }) => row)];
    downloadSummaryCsv(sheet, report ? 'scenario_stpa' : latestRun?.repoName || draftRun?.repoName, report ? scenarioReport : undefined);
  };
  const importCsv = async (file) => {
    if (!file || isRunning || importing || reviewMode) return;
    if (streamingCsvImport) { await csvImport.prepare(file,csvSource); return; }
    setImporting(true);
    setPendingImport(null);
    setImportStatus('Reading and validating CSV…');
    try {
      const source = tablePage ? await tablePage.loadSummary() : summarySheet;
      const plan = planHazardAnalysisCsvImport(source, await file.text());
      if (plan.errors.length) {
        setCsvIssues(plan.errors);
        setImportStatus(`Import blocked: ${plan.errors[0]}`);
        return;
      }
      if (!plan.changedRowCount) {
        setImportStatus('Every row already matches. Nothing was changed.');
        return;
      }
      setPendingImport({plan, source, view:summarySheet, run: latestRun});
      setImportStatus('CSV validated. Review the changes below and apply the import.');
    } catch (error) { setImportStatus(`Import failed: ${error.message || 'The file could not be read.'}`); }
    finally { setImporting(false); }
  };
  const applyPendingImport = async () => {
    if (streamingCsvImport) { if(!isRunning && !reviewMode && csvSource && !draftLoading)await csvImport.apply(csvSource,onImportSummary,latestRun); return; }
    if (!pendingImport || importing || isRunning || reviewMode) return;
    if (pendingImport.view !== summarySheet || pendingImport.run !== latestRun) {
      setPendingImport(null);
      setImportStatus('The analysis changed. Select the CSV again to review it against the current table.');
      return;
    }
    setImporting(true);
    setImportStatus('Saving CSV updates…');
    try {
      const {plan, source, run} = pendingImport;
      await onImportSummary(applyHazardAnalysisCsvImport(source, plan.updates), run);
      setPendingImport(null);
      setImportStatus(`Imported updates to ${plan.changedRowCount} rows.${plan.conflicts.length ? ` ${plan.conflicts.length} classification/significance conflicts need review.` : ''}`);
    } catch (error) { setImportStatus(`Import failed: ${error.message || 'Updates could not be saved.'}`); }
    finally { setImporting(false); }
  };
  const hasSummary = tablePage ? tablePage.unfilteredTotal > 0 : Array.isArray(summarySheet) && summarySheet.length >= 2;
  const [showSummary, setShowSummary] = useState(hasSummary);
  const [resultView,setResultView] = useState(null);
  const hasLineItems = latestRun?.hazardMethod === SCENARIO_STPA &&
    ['scenario-stpa-v4','scenario-stpa-v5','scenario-stpa-v6'].includes(latestRun.pipelineVersion) && !reviewMode && !tablePage?.partial;
  const selectedView = hasLineItems && resultView?.id === latestRun.id ? resultView : null;
  const showItems = Boolean(selectedView?.items && highlightedRowIndex == null);

  const [allGroupsCollapsed, setAllGroupsCollapsed] = useState(false);
  const [collapseAllRequest, setCollapseAllRequest] = useState({ version: 0, collapsed: false });
  const effectiveContexts = useMemo(
    () => getEffectiveHazardOperationalContexts(operationalContexts),
    [operationalContexts],
  );
  const eligibilitySummary = useMemo(
    () => preparedView?.eligibilitySummary || summarizeCodeArchitectureHazardEligibility(effectiveCodeArchitectureHazardRows(cbaRows)),
    [cbaRows, preparedView],
  );
  const isStale = useMemo(
    () => typeof preparedView?.isStale === "boolean" ? preparedView.isStale : latestRun ? isCodeArchitectureHazardAnalysisStale({
      run: latestRun,
      organizationContext,
      cbaRows,
      operationalContexts,
      selectedOperationalContextId,
    }) : false,
    [latestRun, cbaRows, operationalContexts, selectedOperationalContextId, organizationContext, preparedView]
  );
  const resumeMethod = unfinishedLegacyMethod(latestRun);
  const savedProfile = latestRun?.organizationProfileProvenance;
  const eligibilityLabel = method === SCENARIO_STPA
    ? (eligibilitySummary.needsReview ? ' · '+eligibilitySummary.needsReview+' without an eligibility decision' : '')
    : ' · '+eligibilitySummary.needsReview+' need review';
  const summaryCount = tablePage?.unfilteredTotal ?? Math.max(0, (Array.isArray(summarySheet) ? summarySheet.length : 1) - 1);
  const reviewPending=latestRun?.runState==='reviewing';
  const headers = summarySheet?.[0] || [];
  const canGroup = hasLineItems && hasSummary && !reviewPending && !isRunning && latestRun.runState !== 'incomplete'
    && headers.includes('Scenario ID') && (headers.includes('Hazard') || headers.includes('System-Level Hazard(s)'));
  const grouping=useHazardGroups(canGroup,latestRun,summarySheet);
  // Direct row links always open the original finding. Older summaries without
  // scenario and hazard columns remain accessible through Detailed Findings.
  const showGroups = canGroup && highlightedRowIndex == null && (!selectedView || selectedView.groups === true);
  const groupFocus=resultView?.id===latestRun?.id && resultView?.source===grouping.data?.identity ? resultView?.focus : null;
  const openFinding=index=>{
    tablePage?.clearFilters();
    if(selectedOperationalContextId!=='all')onSelectedOperationalContextChange?.('all');
    setResultView({id:latestRun.id,items:false,focus:index,source:grouping.data.identity});
  };
  const statusMessage = sourceFreshnessUnknown ? 'Saved scope results. Freshness against the current architecture has not been checked.' : reviewPending ? 'Automatic Claude Code review is pending. Final results will appear after review.' : isStale ? "Architecture, operational context or organization guidance changed since this run. Re-run before generating new remediation findings." : hasLineItems ? `${summaryCount} saved findings. Line items are counted separately.` : tablePage ? `${summaryCount} saved rows. Scroll to explore the complete table.` : latestRun?.runState === 'incomplete' ? 'Incomplete analysis; validated rows are available for inspection. Continue to finish.' : latestRun
    ? isStale
      ? "Architecture, operational context or organization guidance changed since this run. Re-run before generating new remediation findings."
      : `Latest ${latestRun.hazardMethod === SCENARIO_STPA ? "STPA" : latestRun.hazardMethod || "hazard"} run has ${summaryCount} summary row${summaryCount === 1 ? "" : "s"}.`
    : "Run hazard analysis first for grounded remediation recommendations.";
  const statusTone = !sourceFreshnessUnknown && latestRun && latestRun.runState !== 'incomplete' && !reviewPending && !isStale ? "success" : "default";

  useEffect(() => {
    if (forceSummaryOpenKey) setShowSummary(true);
  }, [forceSummaryOpenKey]);

  useEffect(() => {
    if (hasSummary) setShowSummary(true);
    setAllGroupsCollapsed(false);
    setCollapseAllRequest((current) => ({ version: current.version + 1, collapsed: false }));
  }, [hasSummary, latestRun?.id]);

  useEffect(() => {
    if (hasLineItems && highlightedRowIndex != null) setResultView({id:latestRun.id,items:false});
  }, [hasLineItems,highlightedRowIndex,latestRun?.id]);

  const toggleAllGroups = () => {
    const collapsed = !allGroupsCollapsed;
    setAllGroupsCollapsed(collapsed);
    setCollapseAllRequest((current) => ({ version: current.version + 1, collapsed }));
  };
  const handleGroupStateChange = useCallback(({ allCollapsed }) => {
    setAllGroupsCollapsed(allCollapsed);
  }, []);

  const restorationNotice = <HazardRestorationNotice restoration={restoration} latestRun={latestRun} isRunning={isRunning} showLoading={!latestRun} />;
  const upgradingSavedResults = !isRunning && restoration?.status === 'upgrading';
  const loadingScope = hazardScope?.loading && !isRunning;
  const showScopeLoader = loadingScope && !reviewPending && !(showSummary && hasSummary);
  const loadingMessage = hazardScope?.loadingMessage || 'Loading saved project architecture…';
  const showDraftPreparation = draftLoading && !isRunning && !upgradingSavedResults;
  // Do not present a draft or generation controls as an absent saved analysis
  // until the authoritative read has completed successfully.
  if (!latestRun && !isRunning && restoration && ['loading', 'failed', 'upgrade-required', 'upgrading'].includes(restoration.status)) {
    // Storage restoration and table preparation are one opening flow. Keep a
    // single primary, inline indicator as the saved result advances through
    // both stages instead of introducing a second centered loader.
    if (restoration.status === 'loading') return <div className="flex h-full min-h-0 flex-col">
      <TablePreparationProgress label="Loading saved results" progress={restoration.progress} />
    </div>;
    return <div className="flex h-full min-h-0 flex-col">
      {restorationNotice}
      {restoration.errorCode === HAZARD_SOURCE_INCOMPLETE && !reviewMode && <div className="p-3">
        <button type="button" className="rounded bg-blue-600 px-3 py-2 text-sm text-white disabled:opacity-50"
          disabled={analysisBlocked || !onRunAnalysis || eligibilitySummary.include === 0}
          onClick={() => onRunAnalysis?.(SCENARIO_STPA, {regenerate:true})}>Start a new hazard analysis</button>
        <p className="mt-2 text-sm text-slate-600">This creates a new analysis from the current architecture. Existing saved records are retained.</p>
      </div>}
    </div>;
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
    {loadingScope && !showScopeLoader && (
      <div role="status" className="flex shrink-0 items-center gap-2 border-b bg-slate-50 px-3 py-2 text-sm text-slate-700">
        <XHandleWorkingMark src="/x_Logo.PNG" className="h-6 w-6" />
        {loadingMessage}
      </div>
    )}
    {!loadingScope && !hazardScope?.awaitingSelection && (
      <div className="border-b bg-slate-50 px-3 py-2 text-sm">
        {(preparedView?.functionalReady ?? functionalModelIsReady(cbaRows))
          ? 'New hazard analyses use the processed Functional model. Existing runs retain their original inputs.'
          : 'No current Functional model. Generate it in Architecture Diagram → Functional to analyze responsibilities instead of detailed calls.'}
      </div>
    )}
    {restorationNotice}
    {(streamingCsvImport ? csvImport.message : importStatus) && <div role={csvImport.status==='error'?'alert':'status'} className="shrink-0 border border-slate-200 bg-slate-50 p-3 text-sm">
      {streamingCsvImport && csvImport.busy && <XHandleWorkingMark className="mr-2 inline-block h-5 w-5 align-middle" />}
      {streamingCsvImport ? csvImport.message : importStatus}
      {streamingCsvImport && csvImport.sourceFile && <div className="mt-1 break-words text-slate-600">
        Selected file: {csvImport.sourceFile.name}
        {Number.isFinite(csvImport.sourceFile.bytes) && ` (${(csvImport.sourceFile.bytes/1000000).toLocaleString(undefined,{maximumFractionDigits:1})} MB)`}
      </div>}
      {streamingCsvImport && csvImport.progress?.total>0 && <span> {Math.min(100,Math.floor(csvImport.progress.completed*100/csvImport.progress.total))}%</span>}
      {streamingCsvImport && csvImport.active && <button className="ml-3 underline" disabled={csvImport.status==='canceling'} onClick={()=>csvImport.cancel()}>Cancel import</button>}
    </div>}
    {streamingCsvImport && csvImport.status==='ready' && <div className="shrink-0 border border-blue-200 bg-blue-50 p-3 text-sm">
      <p className="whitespace-pre-line">{describeHazardCsvPlan(csvImport.plan)}</p>
      <button type="button" className="mt-2 rounded bg-blue-600 px-3 py-2 text-white" disabled={isRunning || reviewMode || draftLoading || !csvSource} onClick={applyPendingImport}>Apply CSV import</button>
    </div>}
    {pendingImport && <div className="shrink-0 border border-blue-200 bg-blue-50 p-3 text-sm">
      <p className="whitespace-pre-line">{describeHazardCsvPlan(pendingImport.plan)}</p>
      <div className="mt-2 flex gap-2">
        <button type="button" className="rounded bg-blue-600 px-3 py-2 text-white" disabled={importing || isRunning || reviewMode} onClick={applyPendingImport}>Apply CSV import</button>
        <button type="button" className="rounded border px-3 py-2" disabled={importing} onClick={() => {setPendingImport(null); setImportStatus('CSV import canceled. No changes were saved.');}}>Cancel import</button>
      </div>
    </div>}
    <FunctionalDiagramWorkspace
      showControls={false}
      viewMode={splitView ? 'split' : 'table'}
      tableLabel="Code architecture hazard analysis table"
      onDiagramResize={() => window.dispatchEvent(new Event('resize'))}
      diagram={splitView ? diagram : null}
      table={(
    <div className="flex h-full min-h-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
      <HazardCsvIssuesModal issues={csvIssues} onClose={() => setCsvIssues([])} />
      <ProjectTabSideToolbar
        label="Code Architecture Hazard Analysis tools"
        collapsed={toolbarCollapsed}
        onCollapsedChange={onToolbarCollapsedChange}
        className="h-full rounded-none border-0 border-r border-slate-200"
      >
        <ProjectTabToolbarSection title="Analysis setup" collapsed={toolbarCollapsed}>
          {toolbarCollapsed && (
            <ProjectTabToolbarButton
              icon={<Settings size={17} />}
              label="Show analysis setup"
              collapsed
              onClick={() => onToolbarCollapsedChange?.(false)}
            />
          )}
          {!toolbarCollapsed && <fieldset disabled={isRunning || importing || reviewMode}>{analysisScopeControl}</fieldset>}
          <ProjectTabToolbarField label="Method" collapsed={toolbarCollapsed}>
            <select
              aria-label="Hazard method"
              value={SCENARIO_STPA}
              onChange={(event) => onMethodChange?.(event.target.value)}
              className="w-full rounded-md border border-slate-200 bg-white px-2 py-2 text-xs font-medium text-slate-700"
              disabled={isRunning || importing || reviewMode}
            >
              {CODE_ARCHITECTURE_HAZARD_METHOD_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </ProjectTabToolbarField>
          {method === SCENARIO_STPA && !toolbarCollapsed && (
            <p className="max-w-xs text-xs text-slate-600">Organization profile — {profileLabel(organizationContext)}. Seven guide phrases per control action. Large scenarios use multiple requests. Hazard Groups compares scenarios. Detailed Findings shows individual results. Coverage lists cited and uncited source records.</p>
          )}
          <ProjectTabToolbarField label="Project scenario" collapsed={toolbarCollapsed}>
            <select
              value={selectedOperationalContextId}
              onChange={(event) => onSelectedOperationalContextChange?.(event.target.value)}
              className="w-full rounded-md border border-slate-200 bg-white px-2 py-2 text-xs text-slate-700"
              disabled={isRunning || importing || reviewMode}
              title="Filter results and scope the next analysis run to an operational scenario and mode"
            >
              <option value="all">All contexts ({effectiveContexts.length})</option>
              {effectiveContexts.map((context) => (
                <option key={context.id} value={context.id}>{getHazardOperationalContextLabel(context)}</option>
              ))}
            </select>
          </ProjectTabToolbarField>
          <ProjectTabToolbarButton
            icon={<Settings size={16} />}
            label="Project scenario catalog"
            collapsed={toolbarCollapsed}
            onClick={onManageOperationalContexts}
            disabled={isRunning || importing || reviewMode}
          />
        </ProjectTabToolbarSection>

        <ProjectTabToolbarSection title="Actions" collapsed={toolbarCollapsed}>
          {!loadingScope && <ProjectTabToolbarStatus
            collapsed={toolbarCollapsed}
            tone={eligibilitySummary.needsReview > 0 ? "warning" : "success"}
            title={`${eligibilitySummary.include} included, ${eligibilitySummary.exclude} excluded${eligibilityLabel}`}
          >
            {hazardScope?.awaitingSelection ? 'Eligibility checked when you run' :
              <>{eligibilitySummary.include} included · {eligibilitySummary.exclude} excluded{eligibilityLabel}</>}
            {eligibilitySummary.needsReview > 0 ? " (unresolved rows will not be analyzed)" : ""}
          </ProjectTabToolbarStatus>}
          {hazardScope?.deferredEntire && !loadingScope && !reviewMode && !isRunning && (
            <ProjectTabToolbarButton icon={<Sparkles size={17}/>} label="Check eligibility"
              collapsed={toolbarCollapsed} disabled={importing || !!hazardScope.error}
              onClick={hazardScope.prepareEntire} />
          )}
          {!reviewMode && <HazardAnalysisStart start={analysisStart} onRunAnalysis={onRunAnalysis}
            collapsed={toolbarCollapsed} disabled={loadingScope || reviewPending || isRunning || importing}
            blocked={analysisBlocked || eligibilitySummary.include === 0} />}
          {latestRun?.hazardMethod===SCENARIO_STPA && method === SCENARIO_STPA && !isRunning && !reviewMode &&
            process.env.REACT_APP_SEMANTIC_STPA==='true' && process.env.REACT_APP_STPA_FOCUSED_EVIDENCE!=='true' && (
            <ProjectTabToolbarButton icon={<Sparkles size={17} />} label="Reuse unchanged STPA parts"
              collapsed={toolbarCollapsed} onClick={() => onRunAnalysis?.(method, {incremental:true})}
              disabled={analysisBlocked || reviewPending || importing || eligibilitySummary.include === 0} />
          )}
          {resumeMethod && !isRunning && !reviewMode && (
            <ProjectTabToolbarButton icon={<Sparkles size={17} />} label="Continue hazard analysis"
              collapsed={toolbarCollapsed} onClick={() => onRunAnalysis?.(resumeMethod)}
              disabled={analysisBlocked || importing || !onRunAnalysis || eligibilitySummary.include === 0} />
          )}
          {isRunning && !reviewMode && (
            <ProjectTabToolbarButton
              icon={<X size={17} />}
              label="Stop analysis"
              collapsed={toolbarCollapsed}
              tone="danger"
              onClick={onCancelAnalysis}
            />
          )}
          {diagram && <ProjectTabToolbarButton
            icon={<PanelLeftOpen size={17} />}
            label={splitView ? "Table only" : "Split view"}
            collapsed={toolbarCollapsed}
            onClick={() => onSplitViewChange?.(!splitView)}
            title={splitView ? "Show only the hazard table" : "Show the code architecture diagram beside the hazard table"}
          />}
          {method !== SCENARIO_STPA && !latestRun && !draftRun && onPrepareDraft && !reviewMode && <ProjectTabToolbarButton
            icon={draftLoading ? <X size={17}/> : <Download size={17}/>}
            label={draftLoading ? 'Cancel CSV preparation' : 'Prepare blank CSV template'}
            collapsed={toolbarCollapsed} onClick={draftLoading ? onCancelDraft : onPrepareDraft}
            disabled={analysisBlocked || isRunning || importing || eligibilitySummary.include === 0}
          />}
          <ProjectTabToolbarButton
            icon={<Download size={17} />}
            label={hasLineItems ? "Export findings CSV" : "Export CSV"}
            collapsed={toolbarCollapsed}
            tone="success"
            onClick={() => exportCsv()}
            disabled={!hasSummary || reviewPending}
          />
          {['scenario-stpa-v4','scenario-stpa-v5','scenario-stpa-v6'].includes(latestRun?.pipelineVersion) && <ProjectTabToolbarButton
            icon={<Download size={17} />} label="Export generation audit"
            collapsed={toolbarCollapsed} onClick={exportAudit} disabled={isRunning}
          />}
          {latestRun?.hazardMethod === SCENARIO_STPA && <ProjectTabToolbarButton
            icon={<Download size={17} />} label="Export 35-column STPA report"
            collapsed={toolbarCollapsed} onClick={() => exportCsv(true)} disabled={!hasSummary || isRunning}
          />}
          {!reviewMode && <>
            <ProjectTabToolbarButton
              icon={<Upload size={17} />} label="Import CSV…" collapsed={toolbarCollapsed}
              tone="success" onClick={() => csvInputRef.current?.click()}
              disabled={!hasSummary || reviewPending || isRunning || importing || !onImportSummary}
            />
            <input ref={element => { csvInputRef.current = element; if (importInputRef) importInputRef.current = element; }} type="file" accept=".csv,text/csv" className="hidden"
              disabled={!hasSummary || reviewPending || isRunning || importing || !onImportSummary}
              aria-label="Import code architecture hazard CSV"
              onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; importCsv(file); }} />
            {(latestRun?.csvImportPreviousSummary || tablePage?.hasCsvUndo) && <ProjectTabToolbarButton
              icon={<RotateCcw size={17} />} label="Undo CSV import" collapsed={toolbarCollapsed}
              disabled={isRunning || importing}
              onClick={async () => {
                if (!window.confirm('Restore the hazard table from before the last CSV import?')) return;
                if(streamingCsvImport){const plan=await csvImport.prepare(null,csvSource,true);if(plan)await csvImport.apply(csvSource,onImportSummary,latestRun);return;}
                setImporting(true);
                try { await onImportSummary(tablePage ? await tablePage.loadUndo() : latestRun.csvImportPreviousSummary, latestRun, true); }
                catch (error) { setCsvIssues([error.message]); }
                finally { setImporting(false); }
              }}
            />}
          </>}
          <ProjectTabToolbarButton
            icon={allGroupsCollapsed ? <ChevronsDown size={17} /> : <ChevronsUp size={17} />}
            label={allGroupsCollapsed ? "Expand all groups" : "Collapse all groups"}
            collapsed={toolbarCollapsed}
            onClick={toggleAllGroups}
            disabled={!hasSummary || reviewPending || showItems || showGroups}
          />
          {latestRun && !reviewPending && (
            <ProjectTabToolbarButton
              icon={showSummary ? <ChevronsUp size={17} /> : <ChevronsDown size={17} />}
              label={showSummary ? "Hide results" : "Show results"}
              collapsed={toolbarCollapsed}
              onClick={() => setShowSummary((value) => !value)}
            />
          )}
          {!reviewMode && (
            <ProjectTabToolbarButton
              icon={<Trash2 size={17} />}
              label="Clear analysis…"
              collapsed={toolbarCollapsed}
              tone="danger"
              onClick={onClearContents}
              disabled={isRunning || isResetting || importing || !latestRun}
            />
          )}
          {!isRunning && !loadingScope && (
            <ProjectTabToolbarStatus collapsed={toolbarCollapsed} tone={statusTone} title={statusMessage}>
              {statusMessage}
            </ProjectTabToolbarStatus>
          )}
        </ProjectTabToolbarSection>
      </ProjectTabSideToolbar>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {auditError && <div role="alert">{auditError}</div>}
        <HazardClearRecoveryNotice status={clearStatus} busy={isResetting} onRestore={onRestoreCleared} />
        {hasLineItems && showSummary && !reviewPending && !isRunning && (
          <div className="flex flex-wrap shrink-0 gap-2 border-b p-3 text-sm" role="group" aria-label="Scenario results view">
            {canGroup && <button type="button" aria-pressed={showGroups} onClick={()=>setResultView({id:latestRun.id,items:false,groups:true})}
              className={'rounded border px-3 py-1 '+(showGroups?'bg-blue-700 text-white':'')}>Hazard Groups{grouping.data?' ('+grouping.data.register.length.toLocaleString()+')':''}</button>}
            <button type="button" aria-pressed={!showItems && !showGroups} onClick={()=>setResultView({id:latestRun.id,items:false})}
              className={'rounded border px-3 py-1 '+(!showItems && !showGroups?'bg-blue-700 text-white':'')}>Detailed Findings ({summaryCount.toLocaleString()})</button>
            <button type="button" aria-pressed={showItems} onClick={()=>setResultView({id:latestRun.id,items:true})}
              className={'rounded border px-3 py-1 '+(showItems?'bg-blue-700 text-white':'')}>Coverage</button>
            {savedProfile?.profileChecksEnabled && <span className="self-center text-xs">
              Saved profile — {savedProfile.profileIdentity}
            </span>}
          </div>
        )}
        {!reviewPending && (showItems || showGroups ? tablePage?.otherViewControls : tablePage?.controls)}
        {showDraftPreparation && <TablePreparationProgress label="Preparing blank CSV template" progress={draftProgress} />}
        {draftError && <div role="alert" className="p-3">Unable to prepare blank CSV template: {draftError} <button onClick={onRetryDraft}>Retry preparation</button></div>}
        <HazardRunRecoveryNotice run={latestRun} onExport={tablePage ? tablePage.exportCsv : downloadSummaryCsv} onRetrySave={onRetrySave} isRunning={isRunning} />
        {!isRunning && progress?.error && (method === SCENARIO_STPA || (!latestRun?.pendingAttempt && latestRun?.runState !== 'incomplete')) && <div role="alert" className="m-3 text-red-700">{progress.message}</div>}
        {!isRunning && method === SCENARIO_STPA && !reviewMode &&
          <ScenarioStpaRecovery projectId={csvProjectId} repoId={csvRepoId} contextId={selectedOperationalContextId}
            recovery={progress?.scenarioRecovery} onRunAnalysis={onRunAnalysis} disabled={analysisBlocked || importing || !onRunAnalysis} />}
        {SHOW_TABLE_REVIEW_NOTICES && latestRun?.userPreprocessingConflicts?.length > 0 && <details className="m-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm">
          <summary>User preprocessing needs review ({latestRun.userPreprocessingConflicts.length})</summary>
          {latestRun.userPreprocessingConflicts.map((message, index) => <p key={index}>{message}</p>)}
        </details>}
        {operationalContexts.length === 0 && !reviewMode && (
          <button
            type="button"
            onClick={onManageOperationalContexts}
            className="m-3 mb-0 flex shrink-0 items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm text-amber-900 hover:bg-amber-100"
          >
            <span><strong>Generic operational context.</strong> Add scenarios and modes to generate context-specific hazards.</span>
            <span className="shrink-0 font-semibold text-amber-800">Add context</span>
          </button>
        )}
        {reviewPending ? <div role="status" className="m-3 rounded border border-blue-200 p-4 text-sm">
          <p>{isRunning ? progress?.message || 'Reviewing STPA with Claude Code…' : latestRun.reviewMessage || 'Automatic STPA review is pending and will resume automatically.'}</p>
          {isRunning && progress?.progressLabel && <p className="mt-2 text-slate-500">{progress.progressLabel}</p>}
          <p className="mt-2 text-slate-500">Corrections are applied automatically. Final results will appear when review and validation finish.</p>
        </div> : showScopeLoader ? (
          <div role="status" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-slate-600">
            <XHandleWorkingMark src="/x_Logo.PNG" className="mb-2 h-12 w-12" />
            <p className="text-base font-semibold text-slate-800">Preparing hazard analysis</p>
            <p>{loadingMessage}</p>
            {Number.isFinite(hazardScope?.loadingPercent) &&
              <progress aria-label="Architecture rows loaded" className="w-64 max-w-full" max={100} value={hazardScope.loadingPercent} />}
            <p className="text-xs text-slate-500">Large projects can take a minute or more to load.</p>
          </div>
        ) : (isRunning || showSummary) ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-3">
            {isRunning && ((progress?.method || method) === SCENARIO_STPA
              ? <ScenarioStpaProgress progress={progress} />
              : <TablePreparationProgress label={progress?.message || "Running code architecture hazard analysis"} />)}
            {SHOW_TABLE_REVIEW_NOTICES && !hasLineItems && unresolvedApplicabilityCount > 0 && (
              <div role="status" className="text-sm text-amber-800">
                {unresolvedApplicabilityCount} guide-phrase decisions need review. Hazard generation was deferred for these rows; applicable rows were analyzed.
              </div>
            )}
            {!latestRun && hasSummary && <div className="text-sm text-slate-600">{streamingCsvImport ? 'Hazard analysis draft. Import your completed CSV, then click Apply CSV import to save its results.' : 'Incomplete hazard analysis draft. Export these rows, complete them externally, then import the CSV results.'}</div>}
            {showSummary && showItems && !isRunning &&
              <ScenarioLineItems key={latestRun.id} run={latestRun} contextId={selectedOperationalContextId} onExport={downloadSummaryCsv}
                onOpenArchitectureTarget={onOpenArchitectureTarget} functionalTraceIds={functionalTraceIds} />}
            {showSummary && showGroups && <HazardGroups key={latestRun.id} state={grouping} run={latestRun} sheet={summarySheet}
              context={selectedOperationalContextId} fromRow={selectedView?.source===grouping.data?.identity?selectedView?.linked:null} onOpen={openFinding}/>}
            {showSummary && !showItems && !showGroups && !isRunning && (
              <CodeArchitectureHazardSummaryTable
                suppressLoadingIndicator={showDraftPreparation || upgradingSavedResults || isRunning}
                summarySheet={summarySheet}
                remotePage={tablePage}
                hazardMethod={latestRun?.hazardMethod || method}
                className="min-h-0 flex-1"
                reviewItems={reviewItems}
                reviewByRow={reviewByRow}
                reviewDrawerOptions={reviewDrawerOptions}
                showReview={Boolean(latestRun)}
                onVisibleSummaryChange={handleVisibleSummary}
                highlightedRowIndex={highlightedRowIndex??groupFocus}
                onOpenHazardGroups={grouping.data?index=>setResultView({id:latestRun.id,items:false,groups:true,linked:index,source:grouping.data.identity}):undefined}
                focusRequestKey={forceSummaryOpenKey}
                onRowFocusResolved={groupFocus!=null && highlightedRowIndex==null?undefined:onRowFocusResolved}
                onSelectedOperationalContextChange={onSelectedOperationalContextChange}
                storageKey={`code-architecture-hazard-summary:${latestRun?.repoId || "repo"}:${latestRun?.id || "latest"}`}
                onOpenArchitectureTarget={onOpenArchitectureTarget}
                functionalTraceIds={functionalTraceIds}
                onDeleteRow={reviewMode || !latestRun ? undefined : onDeleteSummaryRow}
                onCollaboratorSelectionChange={onCollaboratorSelectionChange}
                collaboratorSelection={collaboratorSelection}
                selectedOperationalContextId={selectedOperationalContextId}
                collapseAllRequest={collapseAllRequest}
                onGroupStateChange={handleGroupStateChange}
                readOnly={reviewMode || importing}
              />
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-sm text-slate-500">
            {hazardScope?.awaitingSelection ? 'Run hazard analysis for the entire project or choose specific CSCIs.' : eligibilitySummary.include === 0
              ? `No eligible interfaces are available: ${eligibilitySummary.exclude} excluded${eligibilityLabel}. Open Architecture Diagram → Table to review Hazard Analysis Eligibility and its rationale, or generate the Functional model. Adding a scenario does not change eligibility.`
              : 'Run the code architecture hazard analysis to populate reviewable results.'}
          </div>
        )}
      </div>
    </div>
      )}
    />
    </div>
  );
}

export { default } from './SavedHazardPanelLoader';
