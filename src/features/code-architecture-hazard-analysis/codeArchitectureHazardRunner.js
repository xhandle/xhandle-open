import {isOrdinalHazard} from './boundedHazardRunAdapter';
import {runFastCodeArchitectureHazardAnalysis} from './fastHazardRunner';
import {isClaudeCodeEnabled} from '../../lib/claudeCodeConnection';
import {prepareStpaCliReview,reviewCompletedStpaRun} from './claudeCodeStpaReview';
import {fastMethod} from './fastHazardSchema';
import { organizationProfileContextIdentity } from '../organization-profile/organizationProfile';
import { screenCodeHazardApplicability } from './codeHazardApplicabilityScreening';
import { createCodeHazardCheckpoint } from './codeHazardGenerationCheckpoint';
import { getStoredActiveAIProvider, getStoredAIProviderModelPreference, getStoredAIProviderEffortPreference } from '../../lib/aiProviderConfig';
import { functionalModelIsReady } from '../code-architecture-context/functionalModel';
import { fillNotApplicableHazardSummary } from '../project-hazard-analysis/hazardNotApplicableCells';
import { prepareCodeHazardPreprocessing, reconcileCodeHazardPreprocessing, hazardPreprocessingIdentitySheet, unselectedHazardPreprocessing } from './codeArchitectureHazardPreprocessing';
import { ensureHazardAnalysisRowIds } from '../project-hazard-analysis/classificationResolutionStatus';
import { runLiteAIAnalysis } from "../../components/aiAnalysisLite";
import { saveCodeArchitectureHazardRun, resolveCodeArchitectureHazardRun } from "./codeArchitectureHazardStore";
import { enrichHazardTableRowsWithSourceContent } from "./codeArchitectureHazardSourceAudit";
import {
  buildCodeArchitectureHazardInput,
  ensureHazardSummaryEvidenceColumns,
  ensureHazardSummaryTraceColumns,
  makeCodeArchitectureHazardId,
  normalizeCodeArchitectureHazardRun,
  normalizeRepoId,
  isCodeArchitectureHazardAnalysisStale,
} from "./codeArchitectureHazardUtils";

// Keep the legacy implementation callable for comparison and rollback.
export async function runCodeArchitectureHazardAnalysis(options = {}) {
  const stpa=fastMethod(options.method || 'STPA-Textbook')==='STPA';
  const combinations=(options.cbaRows?.length || 0)*7*Math.max(1,options.selectedOperationalContextId==='all' || !options.selectedOperationalContextId ? options.operationalContexts?.length || 1 : 1);
  if(stpa && options.boundedPipeline!==false && (isOrdinalHazard(options.previousRun) || combinations>=4096))options={...options,boundedPipeline:options.boundedPipeline || {}};
  if(options.boundedPipeline){
    options={...options,boundedPipeline:{...options.boundedPipeline,cliReview:isClaudeCodeEnabled()}};
    return runFastCodeArchitectureHazardAnalysis(options);
  }
  if(options.previousRun?.__xhandleHazardWorkingSet || options.previousRun?.__xhandlePagedHazard) options={...options,previousRun:await resolveCodeArchitectureHazardRun(options.previousRun,{signal:options.signal})};
  const reviewEnabled=fastMethod(options.method || 'STPA-Textbook')==='STPA' && isClaudeCodeEnabled();
  const pending=fastMethod(options.method || 'STPA-Textbook')==='STPA' && options.previousRun?.runState==='reviewing' && !options.regenerate;
  if(pending){
    if(isCodeArchitectureHazardAnalysisStale({...options,run:options.previousRun}))throw new Error('The STPA inputs changed. Generate an analysis from the current architecture before review.');
    return reviewCompletedStpaRun(options.previousRun,options);
  }
  const generationOptions=reviewEnabled?{...options,prepareCompletedRun:prepareStpaCliReview,
    setProgress:patch=>options.setProgress?.({...patch,step:Math.min(80,(patch.step||0)*0.8),total:100}),
    onActivityUpdate:patch=>options.onActivityUpdate?.({...patch,step:Math.min(80,(patch.step||0)*0.8),total:100}),
  }:options;
  const run=await (fastMethod(options.method || 'STPA-Textbook')
    ? runFastCodeArchitectureHazardAnalysis(generationOptions)
    : runLegacyCodeArchitectureHazardAnalysis(generationOptions));
  return reviewEnabled?reviewCompletedStpaRun(run,options):run;
}

export async function runLegacyCodeArchitectureHazardAnalysis({
  previousRun = null,
  regenerate = false,
  cbaRows = [],
  method = "STPA-Textbook",
  repoMeta = {},
  projectId = "",
  operationalContexts = [],
  selectedOperationalContextId = "all",
  organizationContext = "",
  organizationProfileProvenance = null,
  setProgress = () => {},
  onActivityUpdate = () => {},
  onPartialRunUpdate = () => {},
  signal = null,
} = {}) {
  if (organizationContext && !['STPA-Textbook', 'STPA_TEXTBOOK', 'STPA_TEXTBOOK_APPROACH', 'HARA', 'FHA', 'FMEA', 'FMEA-Textbook', 'FMEA_TEXTBOOK', 'FMEA_TEXTBOOK_APPROACH', 'WhatIf', 'WhatIf-Textbook', 'WHATIF_TEXTBOOK', 'WHAT_IF_TEXTBOOK', 'WHAT_IF_TEXTBOOK_APPROACH'].includes(method)) {
    throw new Error("This legacy method does not support organization profiles. Select STPA or HARA from the Code-Based Architecture method menu.");
  }
  organizationProfileProvenance = { ...organizationProfileProvenance,
    effectiveContextIdentity: organizationProfileContextIdentity(organizationContext),
    effectiveEnabled: Boolean(organizationContext),
  };
  const checkCancelled = () => { if (signal?.aborted) throw new DOMException('Hazard analysis cancelled.', 'AbortError'); };
  checkCancelled();
  if (!Array.isArray(cbaRows) || cbaRows.length === 0) {
    throw new Error("Generate or load a code-based functional architecture before running hazard analysis.");
  }

  if (!functionalModelIsReady(cbaRows) && (cbaRows.some(row => row.functionalAbstraction) || repoMeta.functionalProcessingError)) {
    throw new Error('Generate an up-to-date Functional model before running hazard analysis. The existing functional model is incomplete or stale.');
  }
  // Preprocessing belongs to the method that produced it; do not reinterpret STPA phrases as HARA/FHA rows.
  if (previousRun?.hazardMethod && previousRun.hazardMethod !== method &&
      [previousRun.hazardMethod, method].some(value => /^(HARA|FHA)$/i.test(value))) previousRun = null;
  let input = prepareCodeHazardPreprocessing(buildCodeArchitectureHazardInput({
    cbaRows,
    repoMeta,
    projectId,
    method,
    operationalContexts,
    selectedOperationalContextId,
  }), previousRun);
  if (!input.tableRows.length) {
    throw new Error("No Code-Based Architecture rows are marked Include for hazard analysis. Review or override the eligibility classifications in the functional decomposition table.");
  }
  const eligibilityMessage = `${input.analysisAbstraction} model: ${input.eligibilitySummary.include} included, ${input.eligibilitySummary.exclude} excluded, ${input.eligibilitySummary.needsReview} need review`;
  onActivityUpdate({ step: 0, message: `Preparing code architecture hazard analysis (${eligibilityMessage})...` });
  const sourceAuditedTableRows = await enrichHazardTableRowsWithSourceContent(
    input.sourceTableRows || input.tableRows,
    repoMeta,
  );

  const modelContext = {
    provider: getStoredActiveAIProvider(),
    model: getStoredAIProviderModelPreference(getStoredActiveAIProvider(), {includeDefault: true}),
    effort: getStoredAIProviderEffortPreference(getStoredActiveAIProvider()),
  };
  const generationCheckpoint = await createCodeHazardCheckpoint({
    projectId, repoId: input.repoId, method,
    ...modelContext,
    preprocessing: previousRun?.userPreprocessing || null,
  }, {regenerate, signal, onProgress: setProgress});
  if (['STPA-Textbook', 'STPA_TEXTBOOK', 'STPA_TEXTBOOK_APPROACH'].includes(method)) {
    input = await screenCodeHazardApplicability(input, {organizationContext, sourceRows: sourceAuditedTableRows,
      checkpoint: generationCheckpoint, modelContext, signal, onProgress: setProgress});
    const counts = input.applicabilityScreening.counts;
    setProgress({phase: 'hazard-generation', message: `Applicability screened: ${counts.yes} applicable, ${counts.no} excluded, ${counts.unresolved} need review. Generating applicable hazards...`});
  }

  const id = makeCodeArchitectureHazardId("cba-hazard-run");
  const sourceRunId = id;
  const currentFolder = "CodeBasedArchitecture";
  let currentGeneratedSheets = input.sheets;
  const buildRun = (generatedSheets) => normalizeCodeArchitectureHazardRun({analysisScope: repoMeta.analysisScope || null,
    id,
    sourceRunId,
    projectId,
    repoId: input.repoId,
    repoName: repoMeta.repoName || normalizeRepoId(repoMeta),
    repoUrl: repoMeta.repoUrl || "",
    repoPath: repoMeta.repoPath || "",
    branch: repoMeta.branch || "",
    architectureModelId: `${input.repoId || "repo"}:${input.architectureSnapshotHash}`,
    architectureSnapshotHash: input.architectureSnapshotHash,
    analysisAbstraction: input.analysisAbstraction,
    functionalModelSnapshotHash: input.functionalModelSnapshotHash,
    architectureRowsSnapshot: input.architectureRowsSnapshot,
    traceabilityMap: input.traceabilityMap,
    hazardEligibilitySummary: input.eligibilitySummary,
    excludedArchitectureRows: input.excludedArchitectureRows,
    needsReviewArchitectureRows: input.needsReviewArchitectureRows,
    hazardMethod: method,
    hazardGenerationMode: "standard",
    fhaGenerationMode: method === "FHA" ? "standard" : undefined,
    operationalContext: input.operationalContext,
    operationalContexts: input.configuredOperationalContexts,
    analysisOperationalContexts: input.analysisOperationalContexts,
    selectedOperationalContextId: input.selectedOperationalContextId,
    organizationProfileProvenance,
    contextSources: input.contextSources,
    applicabilityScreening: input.applicabilityScreening || null,
    generatedSheets,
  }, {
    projectId,
    repoMeta,
    repoId: input.repoId,
    architectureSnapshotHash: input.architectureSnapshotHash,
    hazardMethod: method,
    hazardGenerationMode: "standard",
    fhaGenerationMode: method === "FHA" ? "standard" : undefined,
    operationalContext: input.operationalContext,
    operationalContexts: input.configuredOperationalContexts,
    analysisOperationalContexts: input.analysisOperationalContexts,
    selectedOperationalContextId: input.selectedOperationalContextId,
    organizationProfileProvenance,
    contextSources: input.contextSources,
  });
  const setFolders = async (updater) => {
    checkCancelled();
    const prev = { [currentFolder]: currentGeneratedSheets };
    const nextFolders = typeof updater === "function" ? await updater(prev) : prev;
    checkCancelled();
    currentGeneratedSheets = nextFolders?.[currentFolder] || currentGeneratedSheets;
    const reviewedSheets = ensureHazardSummaryEvidenceColumns(
      ensureHazardSummaryTraceColumns(currentGeneratedSheets, sourceAuditedTableRows),
      sourceAuditedTableRows
    );
    // Intermediate sheets can omit assessed rows or identity columns. Keep the
    // authoritative imported table visible until the final preservation pass
    // succeeds. Progress reporting continues independently of table updates.
    if (!input.tableRows.some(row => row.userPreprocessing)) {
      onPartialRunUpdate(buildRun(reviewedSheets));
    }
    return nextFolders;
  };

  onActivityUpdate({ step: 1, message: `Generating code architecture hazard analysis from ${input.eligibilitySummary.include} eligible interface${input.eligibilitySummary.include === 1 ? "" : "s"}...` });
  const generatedSheetsRaw = await runLiteAIAnalysis({
    codeArchitectureWorkflow: true,
    generationCheckpoint,
    tableRows: input.tableRows,
    sheets: input.sheets,
    setFolders,
    currentFolder,
    setChatPrompt: () => {},
    setChatResponse: () => {},
    setProgress,
    hazardMethod: method,
    hazardGenerationMode: "standard",
    fhaGenerationMode: "standard",
    operationalContext: input.operationalContext,
    organizationContext,
    analysisContext: input.analysisContext,
    contextSources: input.contextSources,
    signal,
  });
  checkCancelled();
  const summary = generatedSheetsRaw?.Summary;
  const resultColumns = (Array.isArray(summary?.[0]) ? summary[0] : []).map(value => String(value).trim().toLowerCase());
  const assessmentColumns = resultColumns.map((name, index) =>
    /^(hazards?|loss(?:es)?|unsafe control actions?|failure mode|what.if scenario|causal (?:factor|scenario)s?|mitigation strateg(?:y|ies)|security loss|unacceptable security condition|vulnerable control action|security control)$/.test(name) ? index : -1).filter(index => index >= 0);
  const applicabilityColumn = resultColumns.indexOf('guide phrase applicable');
  const incomplete = !Array.isArray(summary) || summary.length < 2 || summary.slice(1).some(row =>
    !Array.isArray(row) || (!assessmentColumns.some(index => String(row[index] || '').trim()) &&
    String(row[applicabilityColumn] || '').trim().toLowerCase() !== 'no'));
  if (incomplete) throw new Error('Hazard analysis did not produce completed assessment rows. Previous saved results were preserved; check the generation error before retrying.');
  let generatedSheets = ensureHazardSummaryEvidenceColumns(
    ensureHazardSummaryTraceColumns(generatedSheetsRaw, sourceAuditedTableRows),
    sourceAuditedTableRows
  );

  const unselected = unselectedHazardPreprocessing(input, previousRun);
  const rawIdColumn = generatedSheets.Summary?.[0]?.indexOf('Raw Analysis Row ID') ?? -1;
  if (rawIdColumn >= 0 && Object.keys(unselected).length) {
    generatedSheets = {...generatedSheets, Summary:generatedSheets.Summary.map((row,index)=>{
      if (!index || !unselected[row[rawIdColumn]]) return row;
      const next = [...row]; next[rawIdColumn] = `${sourceRunId}:${row[rawIdColumn]}`; return next;
    })};
  }

  const hasPreprocessing = input.tableRows.some(row => row.userPreprocessing);
  if (hasPreprocessing && generatedSheets.Summary) generatedSheets = { ...generatedSheets, Summary: ensureHazardAnalysisRowIds(generatedSheets.Summary) };
  const reconciled = reconcileCodeHazardPreprocessing(generatedSheets, input.tableRows);
  generatedSheets = { ...reconciled.sheets, Summary: fillNotApplicableHazardSummary(reconciled.sheets.Summary) };
  if (hasPreprocessing && input.tableRows.some(row => row.userPreprocessing && !reconciled.ownership[row.userPreprocessingId])) {
    throw new Error('Generated results could not be matched uniquely to the user assessments. The prior saved run remains available.');
  }
  const run = normalizeCodeArchitectureHazardRun({analysisScope: repoMeta.analysisScope || null,
    id,
    sourceRunId,
    projectId,
    repoId: input.repoId,
    repoName: repoMeta.repoName || normalizeRepoId(repoMeta),
    repoUrl: repoMeta.repoUrl || "",
    repoPath: repoMeta.repoPath || "",
    branch: repoMeta.branch || "",
    architectureModelId: `${input.repoId || "repo"}:${input.architectureSnapshotHash}`,
    architectureSnapshotHash: input.architectureSnapshotHash,
    analysisAbstraction: input.analysisAbstraction,
    functionalModelSnapshotHash: input.functionalModelSnapshotHash,
    architectureRowsSnapshot: input.architectureRowsSnapshot,
    traceabilityMap: input.traceabilityMap,
    hazardMethod: method,
    hazardGenerationMode: "standard",
    fhaGenerationMode: method === "FHA" ? "standard" : undefined,
    operationalContext: input.operationalContext,
    operationalContexts: input.configuredOperationalContexts,
    analysisOperationalContexts: input.analysisOperationalContexts,
    selectedOperationalContextId: input.selectedOperationalContextId,
    organizationProfileProvenance,
    contextSources: input.contextSources,
    applicabilityScreening: input.applicabilityScreening || null,
    generatedSheets,
  }, {
    projectId,
    repoMeta,
    repoId: input.repoId,
    architectureSnapshotHash: input.architectureSnapshotHash,
    hazardMethod: method,
    hazardGenerationMode: "standard",
    fhaGenerationMode: method === "FHA" ? "standard" : undefined,
    operationalContext: input.operationalContext,
    operationalContexts: input.configuredOperationalContexts,
    analysisOperationalContexts: input.analysisOperationalContexts,
    selectedOperationalContextId: input.selectedOperationalContextId,
    organizationProfileProvenance,
    contextSources: input.contextSources,
  });

  run.archivedUserPreprocessing = input.archivedUserPreprocessing || previousRun?.archivedUserPreprocessing || {};
  if (hasPreprocessing || Object.keys(unselected).length) {
    run.userPreprocessing = { ...unselected, ...reconciled.ownership };
    run.preprocessingIdentitySheet = hazardPreprocessingIdentitySheet(previousRun);
    run.userPreprocessingConflicts = reconciled.conflicts;
  }
  checkCancelled();
  await saveCodeArchitectureHazardRun(run);
  // Cleanup must not turn an already-published result into a failed run.
  try { await generationCheckpoint?.prune(); } catch (error) { console.warn('[hazard-checkpoint] Cleanup deferred', error); }
  onActivityUpdate({ step: 9, message: input.applicabilityScreening?.counts.unresolved ? `Applicable rows analyzed; ${input.applicabilityScreening.counts.unresolved} guide-phrase decisions need review.` : "Code architecture hazard analysis complete." });
  return run;
}
