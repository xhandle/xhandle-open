import {createHazardAssessmentPlan,assertEagerHazardCapacity} from './hazardAssessmentPlan';
import { WORKING_SET } from './hazardWorkingSet';
import {createHazardTaskYield} from './hazardTaskYield';
import {stableSnapshotHash,stableSnapshotHashSteps} from './stableSnapshotHash';
import { organizationProfileContextIdentity } from '../organization-profile/organizationProfile';
import { buildFunctionalModelRows, buildFunctionalModelRowsAsync, functionalModelIsReady } from '../code-architecture-context/functionalModel';
import { codeSourceProvenance } from '../code-architecture-context/codeSourceIdentity';
import { maskPython } from '../code-architecture-context/codeRelationshipEvidence';
import {
  CODE_ARCHITECTURE_HAZARD_REVIEW_STATUSES,
  CODE_ARCHITECTURE_HAZARD_SOURCE_TYPE,
} from "./codeArchitectureHazardTypes";
import {
  buildHazardOperationalContextPrompt,
  getEffectiveHazardOperationalContexts,
  normalizeHazardOperationalContexts,
} from "../project-hazard-analysis/hazardOperationalContexts";
import {
  ensureCodeArchitectureHazardEligibility,
  isCodeArchitectureHazardEligible,
  summarizeCodeArchitectureHazardEligibility,
} from "./codeArchitectureHazardEligibility";

export const CODE_ARCHITECTURE_STPA_GUIDE_PHRASES = Object.freeze([
  "Not providing the control action causes a hazard",
  "Providing the control action causes a hazard",
  "The control action is provided too early",
  "The control action is provided too late",
  "The control action is provided in the wrong order",
  "The control action is stopped too soon",
  "The control action is applied too long",
]);

export function getCodeArchitectureHazardGuidePhrases(method = "STPA-Textbook") {
  const normalized = String(method || "").trim().toUpperCase();
  return ["STPA", "STPA-TEXTBOOK", "STPA_TEXTBOOK", "HARA", "FHA"].includes(normalized)
    ? CODE_ARCHITECTURE_STPA_GUIDE_PHRASES
    : [""];
}

export function makeCodeArchitectureHazardId(prefix = "cba-hazard") {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function makeCodeArchitectureTraceId(prefix = "cba-trace") {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeFunctionIdentity(value) {
  return normalizeText(value).toLowerCase();
}

function functionIdentityKey(row = {}, side = "from") {
    if ([1, 2, 3].includes(row.classificationPolicyVersion)) return JSON.stringify([row.relationshipEvidence?.[`${side}File`] || row[`${side}File`], row.relationshipEvidence?.[side] || row[side]]);
  const functionName = side === "to"
    ? (row.to ?? row.toFunction ?? "")
    : (row.from ?? row.fromFunction ?? "");
  const fileName = side === "to"
    ? (row.toFile ?? "")
    : (row.fromFile ?? "");
  return [
    normalizeFunctionIdentity(functionName),
    normalizeText(fileName).toLowerCase(),
  ].filter(Boolean).join("|") || makeCodeArchitectureTraceId("cba-node-key");
}

function* prepareCodeArchitectureTraceIds(rows) {
  rows = Array.isArray(rows) ? rows : [];
  const result = [];
  const nodeIdsByIdentity = new Map();
  for (const value of rows) {
    const row = value === undefined ? {} : value;
    if (row.fromNodeId) nodeIdsByIdentity.set(functionIdentityKey(row, "from"), row.fromNodeId);
    if (row.toNodeId) nodeIdsByIdentity.set(functionIdentityKey(row, "to"), row.toNodeId);
    yield;
  }

  for (const [index, row = {}] of rows.entries()) {
    const fromKey = functionIdentityKey(row, "from");
    const toKey = functionIdentityKey(row, "to");
    const fromNodeId = row.fromNodeId || nodeIdsByIdentity.get(fromKey) || makeCodeArchitectureTraceId("cba-node");
    const toNodeId = row.toNodeId || nodeIdsByIdentity.get(toKey) || makeCodeArchitectureTraceId("cba-node");
    nodeIdsByIdentity.set(fromKey, fromNodeId);
    nodeIdsByIdentity.set(toKey, toNodeId);

    const traceId = row.traceId || makeCodeArchitectureTraceId("cba-trace");
    result.push(ensureCodeArchitectureHazardEligibility([{
      ...row,
      rowRef: row.rowRef || index + 1,
      traceId,
      fromNodeId,
      toNodeId,
      edgeId: row.edgeId || makeCodeArchitectureTraceId("cba-edge"),
    }])[0]);
    yield;
  }
  return result;
}

export function ensureCodeArchitectureTraceIds(rows = []) {
  const work = prepareCodeArchitectureTraceIds(rows);
  let step;
  do { step = work.next(); } while (!step.done);
  return step.value;
}

export async function ensureCodeArchitectureTraceIdsAsync(rows = [], { onProgress = () => {}, isCancelled = () => false } = {}) {
  const work = prepareCodeArchitectureTraceIds(rows);
  let completed = 0, lastYield = Date.now();
  onProgress(0);
  while (true) {
    if (isCancelled()) return null;
    const step = work.next();
    if (step.done) { onProgress(100); return step.value; }
    completed++;
    if (completed % 32 === 0 || completed === rows.length * 2) onProgress(completed / Math.max(1, rows.length * 2) * 100);
    if (Date.now() - lastYield >= 8) {
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = Date.now();
    }
  }
}

export function normalizeRepoId(repoMeta = {}) {
  return repoMeta.repoId || repoMeta.repoName || [repoMeta.owner, repoMeta.repo].filter(Boolean).join("/") || "";
}

// Optional portable provenance. Missing columns retain legacy lookup semantics.
const SOURCE_TRACE_COLUMNS = [
  "Evidence Source Type", "Evidence Snapshot ID", "Evidence Version",
  "Local Source ID", "Local Folder Name", "Evidence Repository ID",
  "Architecture Lineage Status", "Architecture Run Fingerprint", "Architecture Scope",
  "Classification Policy Version", "Functional Source Trace IDs", "Functional Source Row Refs", "Functional Interaction Kind",
];
function sourceTraceFields(trace = {}) {
  return Object.fromEntries(SOURCE_TRACE_COLUMNS.map((name, index) => [name, [
    trace.sourceType, trace.snapshotId, trace.evidenceVersion,
    trace.sourceId, trace.folderName, trace.repoId,
    trace.lineage?.status, trace.lineage?.runFingerprint, trace.lineage?.scope,
    trace.classificationPolicyVersion, normalizeText(trace.functionalSourceTraceIds), normalizeText(trace.functionalSourceRowRefs), trace.functionalInteractionKind,
  ][index] || ""]));
}
function readSourceTrace(get) {
  const status = get("Architecture Lineage Status");
  return {
    ...codeSourceProvenance({
      sourceType: get("Evidence Source Type"), snapshotId: get("Evidence Snapshot ID"),
      evidenceVersion: Number(get("Evidence Version")) || undefined,
      sourceId: get("Local Source ID"), folderName: get("Local Folder Name"),
    }),
    functionalSourceTraceIds: splitList(get("Functional Source Trace IDs")),
    functionalSourceRowRefs: splitList(get("Functional Source Row Refs")),
    functionalInteractionKind: get("Functional Interaction Kind"),
    repoId: get("Evidence Repository ID"),
    ...(status ? { lineage: { version: 1, status, runFingerprint: get("Architecture Run Fingerprint"), scope: get("Architecture Scope") } } : {}),
    ...(get("Classification Policy Version") ? { classificationPolicyVersion: Number(get("Classification Policy Version")) } : {}),
  };
}

export const CODE_ARCHITECTURE_TRACEABILITY_COLUMNS = [
  "Trace ID",
  "From Node ID",
  "Control Edge ID",
  "To Node ID",
  "Architecture Row Ref",
  "Architecture Element ID",
  "Function (From) Related File(s)",
  "Function (To) Related File(s)",
  "Related Source File(s)",
  "Source Symbols",
  "Source Line Ranges",
  "Subsystem",
  "CSCI",
  "CSC",
  "CSU",
  "Lifecycle Phase",
  "Interface Type",
  "Hazard Analysis Eligibility",
  "Eligibility Rationale",
  "Eligibility Source",
  ...SOURCE_TRACE_COLUMNS,
];

function normalizeText(value) {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(normalizeText).filter(Boolean).join(", ");
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  }
  return String(value).trim();
}

const PRIMITIVE_CALL_TARGET_PREFIXES = ["torch.", "np.", "numpy.", "einops.", "scipy.", "math."];

function normalizePrimitiveCallActionText(action = "", to = "") {
  const actionText = normalizeText(action);
  const toText = normalizeText(to);
  if (!actionText || !toText) return actionText;
  if (!PRIMITIVE_CALL_TARGET_PREFIXES.some((prefix) => toText.startsWith(prefix))) return actionText;
  if (!/^call\b/i.test(actionText)) return actionText;
  const quotedCall = /^call\s+`([^`]+)`$/i.exec(actionText);
  const plainCall = /^call\s+([A-Za-z_][A-Za-z0-9_.]*)$/i.exec(actionText);
  const namedTarget = quotedCall?.[1] || plainCall?.[1] || "";
  if (!namedTarget) return actionText;
  if (namedTarget === toText) return actionText;
  return `Call ${toText}`;
}

export function isMarkdownSourcePath(value) {
  const normalized = normalizeText(value).replace(/\\/g, "/");
  if (!normalized) return false;
  const baseName = normalized.split("/").filter(Boolean).pop() || normalized;
  return /\.md$/i.test(baseName);
}

function splitList(value) {
  if (Array.isArray(value)) return value.map(normalizeText).filter(Boolean);
  return normalizeText(value)
    .split(/\s*[,;]\s*/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.keys(value).sort().reduce((acc, key) => {
      acc[key] = stableValue(value[key]);
      return acc;
    }, {});
  }
  return value == null ? "" : value;
}

export function computeArchitectureSnapshotHash(cbaRows = []) {
  const compactRows = ensureCodeArchitectureHazardEligibility(cbaRows).map(snapshotRow);
  const hash = stableSnapshotHash(compactRows);
  return `cba-${compactRows.length}-${Math.abs(hash).toString(36)}`;
}

function snapshotRow(row, index) {
  return {
    rowRef: row?.rowRef || index + 1,
    from: row?.from || "",
    action: row?.action || "",
    to: row?.to || "",
    fromFile: row?.fromFile || "",
    toFile: row?.toFile || "",
    architecture: row?.architecture || null,
    codeEvidence: row?.codeEvidence || null,
    sourceEvidence: row?.sourceEvidence || null,
    lifecyclePhase: row?.lifecyclePhase || "",
    interfaceType: row?.interfaceType || "",
    hazardAnalysisEligibility: row?.hazardAnalysisEligibility || "",
    hazardAnalysisEligibilityRationale: row?.hazardAnalysisEligibilityRationale || "",
    hazardAnalysisEligibilitySource: row?.hazardAnalysisEligibilitySource || "",
  };
}

function computeFunctionalModelSnapshotHash(rows) {
  return computeArchitectureSnapshotHash(rows.map(row => ({ ...row, architecture: {
    ...row.architecture, functionalDestinationArchitecture: row.toArchitecture, functionalDescriptions: [row.fromDetails, row.controlActionDetails, row.toDetails, row.functionalModel?.kind],
  } })));
}

function sourceSymbolsFromRow(row = {}) {
  return sourceFunctionsFromArchitectureRow(row)
    .map((fn) => fn.functionName || fn.symbolName || fn.name)
    .filter(Boolean)
    .filter((value, index, arr) => arr.indexOf(value) === index);
}

function rawSourceFunctionsFromArchitectureRow(row = {}) {
  return [
    ...(row.sourceEvidence?.functions || []),
    ...(row.codeEvidence?.sourceFunctions || []),
    ...((row.codeEvidence?.files || []).flatMap((file) => file.sourceFunctions || [])),
  ].filter(Boolean);
}

function sourcePathFromFunction(fn = {}) {
  return fn.filePath || fn.path || fn.fileName || "";
}

function sourceFunctionsFromArchitectureRow(row = {}) {
  return rawSourceFunctionsFromArchitectureRow(row)
    .filter((fn) => !isMarkdownSourcePath(sourcePathFromFunction(fn)));
}

function uniqueList(values = []) {
  return values.map(normalizeText).filter(Boolean).filter((value, index, arr) => arr.indexOf(value) === index);
}

function sourceLineRangesFromFunctions(functions = []) {
  return uniqueList((functions || []).map((fn) => {
    const filePath = fn.filePath || fn.path || "";
    const startLine = fn.startLine || fn.lineStart || "";
    const endLine = fn.endLine || fn.lineEnd || "";
    if (!filePath && !startLine) return "";
    const range = startLine ? `${startLine}${endLine && endLine !== startLine ? `-${endLine}` : ""}` : "";
    return [filePath, range].filter(Boolean).join(":");
  }));
}

export function buildAffectedCodeRefsFromTraceability(trace = {}, repoMeta = {}) {
  const sourceFiles = splitList(trace.sourceFiles || trace.relatedSourceFiles).filter((filePath) => !isMarkdownSourcePath(filePath));
  const sourceSymbols = splitList(trace.sourceSymbols);
  const sourceLineRanges = splitList(trace.sourceLineRanges).filter((range) => {
    const match = String(range).match(/^(.+?)(?::(\d+)(?:-(\d+))?)?$/);
    return !isMarkdownSourcePath(match?.[1] || range);
  });
  const repoId = repoMeta.repoId || repoMeta.repoName || trace.repoId || "";
  const repoName = repoMeta.repoName || repoId;
  const refs = [];

  sourceLineRanges.forEach((range, index) => {
    const match = String(range).match(/^(.+?)(?::(\d+)(?:-(\d+))?)?$/);
    const filePath = match?.[1] || sourceFiles[index] || "";
    if (!filePath) return;
    refs.push({
      ...codeSourceProvenance(trace),
      repoId,
      repoName,
      repoPath: repoMeta.repoPath || "",
      repoUrl: repoMeta.repoUrl || "",
      branch: repoMeta.branch || trace.branch || "",
      filePath,
      symbolName: sourceSymbols[index] || "",
      symbolType: sourceSymbols[index] ? "function" : "file",
      startLine: match?.[2] ? Number(match[2]) : null,
      endLine: match?.[3] ? Number(match[3]) : (match?.[2] ? Number(match[2]) : null),
      commitSha: trace.commitSha || "",
      architectureNodeId: trace.architectureElementId || "",
      confidence: match?.[2] ? 0.82 : 0.55,
      rationale: "Derived from hazard-analysis row traceability.",
    });
  });

  sourceFiles.forEach((filePath) => {
    if (!filePath || refs.some((ref) => ref.filePath === filePath)) return;
    refs.push({
      ...codeSourceProvenance(trace),
      repoId,
      repoName,
      repoPath: repoMeta.repoPath || "",
      repoUrl: repoMeta.repoUrl || "",
      branch: repoMeta.branch || trace.branch || "",
      filePath,
      symbolName: "",
      symbolType: "file",
      startLine: null,
      endLine: null,
      commitSha: trace.commitSha || "",
      architectureNodeId: trace.architectureElementId || "",
      confidence: 0.45,
      rationale: "Derived from hazard-analysis row source file traceability.",
    });
  });

  return refs.slice(0, 12);
}

export function buildTraceabilityForArchitectureRow(row = {}, index = 0, repoMeta = {}) {
  repoMeta = row.projectHazardSource?.repoMeta || repoMeta;
  const rowRef = row?.rowRef || index + 1;
  const functions = sourceFunctionsFromArchitectureRow(row);
  const sourceFiles = uniqueList([
    row?.fromFile,
    row?.toFile,
    ...functions.map((fn) => fn.filePath || fn.path),
    ...((row.codeEvidence?.files || []).map((file) => (typeof file === "string" ? file : file.filePath || file.path))),
    ...((row.sourceEvidence?.files || []).map((file) => (typeof file === "string" ? file : file.filePath || file.path))),
  ].filter((filePath) => !isMarkdownSourcePath(filePath)));
  const trace = {
    ...codeSourceProvenance(row),
    lineage: row.lineage || null,
    classificationPolicyVersion: row.classificationPolicyVersion,
    traceId: row?.traceId || "",
    fromNodeId: row?.fromNodeId || "",
    edgeId: row?.edgeId || "",
    toNodeId: row?.toNodeId || "",
    architectureRowRef: rowRef,
    architectureElementId: architectureElementIdForRow(row, index),
    functionalSourceTraceIds: row.functionalModel?.sourceTraceIds || [],
    functionalSourceRowRefs: row.functionalModel?.sourceRowRefs || [],
    functionalInteractionKind: row.functionalModel?.kind || "",
    functionFrom: row?.from || "",
    controlAction: normalizePrimitiveCallActionText(row?.action || "", row?.to || ""),
    functionTo: row?.to || "",
    fromFile: row?.fromFile || "",
    toFile: row?.toFile || "",
    sourceFiles,
    sourceSymbols: sourceSymbolsFromRow(row),
    sourceLineRanges: sourceLineRangesFromFunctions(functions),
    subsystem: row?.architecture?.subsystem || "Application Subsystem",
    csci: row?.architecture?.csci || "",
    csc: row?.architecture?.csc || "",
    csu: row?.architecture?.csu || "",
    lifecyclePhase: row?.lifecyclePhase || "",
    interfaceType: row?.interfaceType || "",
    hazardAnalysisEligibility: row?.hazardAnalysisEligibility || "",
    hazardAnalysisEligibilityRationale: row?.hazardAnalysisEligibilityRationale || "",
    hazardAnalysisEligibilitySource: row?.hazardAnalysisEligibilitySource || "",
    repoId: normalizeRepoId(repoMeta),
    branch: repoMeta.branch || "",
  };
  return {
    ...trace,
    affectedCodeRefs: buildAffectedCodeRefsFromTraceability(trace, repoMeta),
  };
}

export function traceabilityToSheetCells(trace = {}) {
  return [
    trace.traceId || "",
    trace.fromNodeId || "",
    trace.edgeId || "",
    trace.toNodeId || "",
    trace.architectureRowRef || "",
    trace.architectureElementId || "",
    trace.fromFile || "",
    trace.toFile || "",
    normalizeText(trace.sourceFiles),
    normalizeText(trace.sourceSymbols),
    normalizeText(trace.sourceLineRanges),
    trace.subsystem || "Application Subsystem",
    trace.csci || "",
    trace.csc || "",
    trace.csu || "",
    trace.lifecyclePhase || "",
    trace.interfaceType || "",
    trace.hazardAnalysisEligibility || "",
    trace.hazardAnalysisEligibilityRationale || "",
    trace.hazardAnalysisEligibilitySource || "",
    ...Object.values(sourceTraceFields(trace)),
  ];
}

export function extractFunctionalDecompositionTrace(headers = [], row = [], repoMeta = {}) {
  const valueFor = (...names) => {
    const normalizedNames = names.map((name) => normalizeText(name).toLowerCase());
    const index = headers.findIndex((header) => normalizedNames.includes(normalizeText(header).toLowerCase()));
    return index >= 0 ? normalizeText(row[index]) : "";
  };
  const functionFrom = valueFor("Function (From)", "From Function", "Source Function") || normalizeText(row[0]);
  const functionTo = valueFor("Function (To)", "To Function", "Target Function") || normalizeText(row[2]);
  const controlAction = valueFor("Control Action", "Action", "Interface") || normalizeText(row[1]);
  const trace = {
    ...readSourceTrace(valueFor),
    traceId: valueFor("Trace ID"),
    fromNodeId: valueFor("From Node ID"),
    edgeId: valueFor("Control Edge ID"),
    toNodeId: valueFor("To Node ID"),
    architectureRowRef: valueFor("Architecture Row Ref"),
    architectureElementId: valueFor("Architecture Element ID"),
    functionFrom,
    controlAction: normalizePrimitiveCallActionText(controlAction, functionTo),
    functionTo,
    fromFile: valueFor("Function (From) Related File(s)"),
    toFile: valueFor("Function (To) Related File(s)"),
    sourceFiles: splitList(valueFor("Related Source File(s)")),
    sourceSymbols: splitList(valueFor("Source Symbols")),
    sourceLineRanges: splitList(valueFor("Source Line Ranges")),
    subsystem: valueFor("Subsystem") || "Application Subsystem",
    csci: valueFor("CSCI"),
    csc: valueFor("CSC"),
    csu: valueFor("CSU"),
    lifecyclePhase: valueFor("Lifecycle Phase"),
    interfaceType: valueFor("Interface Type"),
    hazardAnalysisEligibility: valueFor("Hazard Analysis Eligibility"),
    hazardAnalysisEligibilityRationale: valueFor("Eligibility Rationale"),
    hazardAnalysisEligibilitySource: valueFor("Eligibility Source"),
    repoId: valueFor("Evidence Repository ID") || normalizeRepoId(repoMeta),
    branch: repoMeta.branch || "",
  };
  if (!trace.sourceFiles.length) trace.sourceFiles = uniqueList([trace.fromFile, trace.toFile]);
  trace.sourceFiles = trace.sourceFiles.filter((filePath) => !isMarkdownSourcePath(filePath));
  trace.sourceLineRanges = trace.sourceLineRanges.filter((range) => {
    const match = String(range).match(/^(.+?)(?::(\d+)(?:-(\d+))?)?$/);
    return !isMarkdownSourcePath(match?.[1] || range);
  });
  return {
    ...trace,
    affectedCodeRefs: buildAffectedCodeRefsFromTraceability(trace, repoMeta),
  };
}

export function traceColumnsFromSheetRow(headers = [], row = []) {
  return traceabilityToSheetCells(extractFunctionalDecompositionTrace(headers, row));
}

export function traceabilityObjectToSummaryFields(trace = {}) {
  return {
    "Trace ID": trace.traceId || "",
    "From Node ID": trace.fromNodeId || "",
    "Control Edge ID": trace.edgeId || "",
    "To Node ID": trace.toNodeId || "",
    "Architecture Row Ref": trace.architectureRowRef || "",
    "Architecture Element ID": trace.architectureElementId || "",
    "Function (From)": trace.functionFrom || "",
    "Control Action": trace.controlAction || "",
    "Function (To)": trace.functionTo || "",
    "Related Source File(s)": normalizeText(trace.sourceFiles),
    "Source Symbols": normalizeText(trace.sourceSymbols),
    "Source Line Ranges": normalizeText(trace.sourceLineRanges),
    Subsystem: trace.subsystem || "Application Subsystem",
    CSCI: trace.csci || "",
    CSC: trace.csc || "",
    CSU: trace.csu || "",
    "Lifecycle Phase": trace.lifecyclePhase || "",
    "Interface Type": trace.interfaceType || "",
    "Hazard Analysis Eligibility": trace.hazardAnalysisEligibility || "",
    "Eligibility Rationale": trace.hazardAnalysisEligibilityRationale || "",
    "Eligibility Source": trace.hazardAnalysisEligibilitySource || "",
    ...sourceTraceFields(trace),
  };
}

export const HAZARD_SUMMARY_TRACEABILITY_COLUMNS = [
  "Trace ID",
  "From Node ID",
  "Control Edge ID",
  "To Node ID",
  "Architecture Row Ref",
  "Architecture Element ID",
  "Function (From)",
  "Control Action",
  "Function (To)",
  "Related Source File(s)",
  "Source Symbols",
  "Source Line Ranges",
  "Subsystem",
  "CSCI",
  "CSC",
  "CSU",
  "Lifecycle Phase",
  "Interface Type",
  "Hazard Analysis Eligibility",
  "Eligibility Rationale",
  "Eligibility Source",
  ...SOURCE_TRACE_COLUMNS,
];

export const HAZARD_SUMMARY_EVIDENCE_COLUMNS = [
  "Proposed Safety Assessment",
  "Proposed Safety Assessment Rationale",
  "Evidence Classification",
  "Safety Concern Type",
  "Confidence",
  "Code Relationship Audit",
  "Repo-Wide Usage Audit",
  "Code Evidence",
  "Mitigation Evidence",
  "Assumptions",
  "Recommended Verification",
  "Recommended Mitigation",
];

export function architectureElementIdForRow(row = {}, index = 0) {
  return `cba-row-${row.rowRef || index + 1}`;
}

function rowSourcePaths(row = {}) {
  return uniqueList([
    row?.fromFile,
    row?.toFile,
    ...(rawSourceFunctionsFromArchitectureRow(row).map(sourcePathFromFunction)),
    ...((row.codeEvidence?.files || []).map((file) => file.filePath || file.path || file.fileName)),
    ...((row.sourceEvidence?.files || []).map((file) => file.filePath || file.path || file.fileName)),
  ]);
}

function shouldIncludeArchitectureRowForHazardAnalysis(row = {}) {
  const directFiles = uniqueList([row?.fromFile, row?.toFile]);
  if (directFiles.some(isMarkdownSourcePath)) return false;

  const paths = rowSourcePaths(row);
  return paths.length === 0 || paths.some((filePath) => !isMarkdownSourcePath(filePath));
}

export function filterMarkdownRowsForHazardAnalysis(cbaRows = []) {
  return (Array.isArray(cbaRows) ? cbaRows : []).filter(shouldIncludeArchitectureRowForHazardAnalysis);
}

export function filterEligibleCodeArchitectureRowsForHazardAnalysis(cbaRows = []) {
  return ensureCodeArchitectureHazardEligibility(filterMarkdownRowsForHazardAnalysis(cbaRows))
    .filter(isCodeArchitectureHazardEligible);
}

export function codeArchitectureRowsToHazardTableRows(cbaRows = [], repoMeta = {}, onProgress) {
  const sourceRows = ensureCodeArchitectureTraceIds(filterEligibleCodeArchitectureRowsForHazardAnalysis(cbaRows));
  return sourceRows.map((row, index) => {
    const sourceMeta = row.projectHazardSource?.repoMeta || repoMeta;
    const repoId = normalizeRepoId(sourceMeta);
    const rowRef = row?.rowRef || index + 1;
    const sourceFiles = [row?.fromFile, row?.toFile]
      .filter(Boolean)
      .filter((value, valueIndex, arr) => arr.indexOf(value) === valueIndex);
    const traceability = buildTraceabilityForArchitectureRow(row, index, sourceMeta);
    const result = {
      ...codeSourceProvenance(row),
      lineage: row.lineage || null,
      classificationPolicyVersion: row.classificationPolicyVersion,
      canonicalRelationshipId: row.canonicalRelationshipId,
      relationshipEvidence: row.relationshipEvidence || null,
      id: architectureElementIdForRow(row, index),
      traceId: row.traceId || "",
      fromNodeId: row.fromNodeId || "",
      edgeId: row.edgeId || "",
      toNodeId: row.toNodeId || "",
      rowRef,
      fromFunction: row?.from || "",
      controlAction: normalizePrimitiveCallActionText(row?.action || "", row?.to || ""),
      toFunction: row?.to || "",
      fromDetails: row?.fromDetails || "",
      controlDetails: row?.controlActionDetails || row?.controlDetails || "",
      toDetails: row?.toDetails || "",
      sourceFiles,
      repoId,
      sourceConnectionId: row.projectHazardSource?.id || null,
      repoName: sourceMeta.repoName || repoId,
      repoUrl: sourceMeta.repoUrl || "",
      repoPath: sourceMeta.repoPath || "",
      branch: sourceMeta.branch || "",
      fromFile: row?.fromFile || "",
      toFile: row?.toFile || "",
      architecture: row?.architecture || null,
      codeEvidence: row?.codeEvidence || null,
      sourceEvidence: row?.sourceEvidence || null,
      lifecyclePhase: row?.lifecyclePhase || "",
      interfaceType: row?.interfaceType || "",
      hazardAnalysisEligibility: row?.hazardAnalysisEligibility || "",
      hazardAnalysisEligibilityRationale: row?.hazardAnalysisEligibilityRationale || "",
      hazardAnalysisEligibilitySource: row?.hazardAnalysisEligibilitySource || "",
      traceability,
      affectedCodeRefs: traceability.affectedCodeRefs || [],
      functionalModel: row.functionalModel || null,
      originalArchitectureRow: row,
    };
    onProgress?.((index + 1) / sourceRows.length);
    return result;
  });
}

export function buildCodeArchitectureTraceabilityMap(cbaRows = [], onProgress) {
  return codeArchitectureRowsToHazardTableRows(cbaRows, {}, onProgress).map((row) => ({
    functionalSourceTraceIds: row.traceability?.functionalSourceTraceIds || [],
    functionalSourceRowRefs: row.traceability?.functionalSourceRowRefs || [],
    functionalInteractionKind: row.traceability?.functionalInteractionKind || "",
    traceId: row.traceId,
    fromNodeId: row.fromNodeId,
    edgeId: row.edgeId,
    toNodeId: row.toNodeId,
    architectureRowRef: row.rowRef,
    architectureElementId: row.id,
    sourceFiles: row.sourceFiles || [],
    sourceSymbols: sourceSymbolsFromRow(row.originalArchitectureRow || {}),
    sourceLineRanges: row.traceability?.sourceLineRanges || [],
    affectedCodeRefs: row.affectedCodeRefs || [],
    codeEvidence: row.codeEvidence || null,
    sourceEvidence: row.sourceEvidence || null,
    subsystem: row.traceability?.subsystem || row.originalArchitectureRow?.architecture?.subsystem || "Application Subsystem",
    lifecyclePhase: row.lifecyclePhase || "",
    interfaceType: row.interfaceType || "",
    hazardAnalysisEligibility: row.hazardAnalysisEligibility || "",
    hazardAnalysisEligibilityRationale: row.hazardAnalysisEligibilityRationale || "",
    hazardAnalysisEligibilitySource: row.hazardAnalysisEligibilitySource || "",
  }));
}

export function effectiveCodeArchitectureHazardRows(rows = []) {
  const functionalRows = buildFunctionalModelRows(rows);
  return functionalRows.length ? functionalRows : rows;
}

export function buildCodeArchitectureHazardInput({
  materialize = true,
  preparedSource,
  architectureSnapshotHash: suppliedSnapshotHash,
  cbaRows = [],
  repoMeta = {},
  projectId = "",
  method = "STPA-Textbook",
  operationalContexts = [],
  selectedOperationalContextId = "all",
} = {}, onProgress) {
  onProgress?.(1);
  const functionalRows = preparedSource?.functionalRows || buildFunctionalModelRows(cbaRows, fraction => onProgress?.(1 + fraction * 19));
  const analysisRows = functionalRows.length ? functionalRows : cbaRows;
  onProgress?.(20);
  const normalizedArchitectureRows = preparedSource?.normalizedArchitectureRows || ensureCodeArchitectureTraceIds(analysisRows);
  const eligibilitySummary = preparedSource?.eligibilitySummary || summarizeCodeArchitectureHazardEligibility(normalizedArchitectureRows);
  onProgress?.(25);
  const sourceTableRows = preparedSource?.sourceTableRows || codeArchitectureRowsToHazardTableRows(analysisRows, repoMeta, fraction => onProgress?.(25 + fraction * 25));
  onProgress?.(50);
  const configuredOperationalContexts = normalizeHazardOperationalContexts(operationalContexts);
  const effectiveOperationalContexts = getEffectiveHazardOperationalContexts(configuredOperationalContexts);
  const analysisOperationalContexts = selectedOperationalContextId === "all"
    ? effectiveOperationalContexts
    : effectiveOperationalContexts.filter((context) => context.id === selectedOperationalContextId);
  if (!analysisOperationalContexts.length) {
    throw new Error('The selected operational context is no longer available. Select an available context or All contexts before running hazard analysis.');
  }
  const contextsToAnalyze = analysisOperationalContexts;
  const guidePhrases = getCodeArchitectureHazardGuidePhrases(method);
  const assessmentPlan = createHazardAssessmentPlan(sourceTableRows, guidePhrases, contextsToAnalyze);
  const tableRows = [];
  if (materialize) {
    assertEagerHazardCapacity(assessmentPlan.total);
    for (let offset = 0; offset < assessmentPlan.total; offset += 256) tableRows.push(...assessmentPlan.read(offset));
  }
  onProgress?.(60);
  const functionalDecompositionSheet = [
    [
      "Function (From)",
      "Control Action",
      "Function (To)",
      "Function (From) Details",
      "Control Action Details",
      "Function (To) Details",
      "Operational Context ID",
      "Operational Scenario",
      "Operational Mode",
      "Operating Conditions",
      "Context Assumptions",
      "Guide Phrase",
      "Guide Phrase Applicable",
      "Guide Phrase Applicability Rationale",
      "Guide Phrase Applicability Review Status",
      ...CODE_ARCHITECTURE_TRACEABILITY_COLUMNS,
    ],
    ...tableRows.map((row, index) => {
      onProgress?.(60 + ((index + 1) / tableRows.length) * 10);
      return hazardDecompositionCells(row);
    }),
  ];
  onProgress?.(70);
  const architectureSnapshotHash = suppliedSnapshotHash || preparedSource?.architectureSnapshotHash || computeArchitectureSnapshotHash(ensureCodeArchitectureTraceIds(cbaRows));
  const explicitOperationalContext = buildHazardOperationalContextPrompt(contextsToAnalyze);
  const repositoryOperationalContext = String(repoMeta.operationalContext || "").trim();
  onProgress?.(75);
  const traceabilityMap = preparedSource?.traceabilityMap || buildCodeArchitectureTraceabilityMap(analysisRows, fraction => onProgress?.(75 + fraction * 24));
  const result = {
    projectId,
    repoId: normalizeRepoId(repoMeta),
    ...(materialize ? {} : {assessmentPlan}),
    tableRows,
    sourceTableRows,
    sheets: { "Functional Decomposition": functionalDecompositionSheet },
    architectureSnapshotHash,
    analysisAbstraction: functionalRows.length ? "functional" : "detailed",
    functionalModelSnapshotHash: preparedSource?.functionalModelSnapshotHash ?? (functionalRows.length ? computeFunctionalModelSnapshotHash(functionalRows) : ""),
    architectureRowsSnapshot: sourceTableRows,
    traceabilityMap,
    eligibilitySummary,
    excludedArchitectureRows: preparedSource?.excludedArchitectureRows || normalizedArchitectureRows.filter((row) => row.hazardAnalysisEligibility === "Exclude"),
    needsReviewArchitectureRows: preparedSource?.needsReviewArchitectureRows || normalizedArchitectureRows.filter((row) => row.hazardAnalysisEligibility === "Needs Review"),
    operationalContext: [repositoryOperationalContext, explicitOperationalContext].filter(Boolean).join("\n\n"),
    configuredOperationalContexts,
    analysisOperationalContexts: contextsToAnalyze,
    selectedOperationalContextId,
    analysisContext: repoMeta.analysisContext || { text: "", files: [] },
    contextSources: repoMeta.contextSources || null,
  };
  onProgress?.(100);
  return result;
}

function hazardDecompositionCells(row) {
  return [
      row.fromFunction || "",
      row.controlAction || "",
      row.toFunction || "",
      row.fromDetails || "",
      row.controlDetails || "",
      row.toDetails || "",
      row.operationalContextId || "",
      row.operationalScenario || "",
      row.operationalMode || "",
      row.operatingConditions || "",
      row.contextAssumptions || "",
      row.guidePhrase || "",
      row.guidePhraseApplicable || "",
      row.guidePhraseApplicabilityRationale || "",
      row.guidePhraseApplicabilityReviewStatus || "",
      ...traceabilityToSheetCells(row.traceability || {}),
    ];
}

// Source-sized work is cooperative independently of scenario expansion. Keep
// evidence references in this realm, including the complete Functional graph.
export async function prepareCompactCodeArchitectureHazardInput(options={}, {signal,onProgress=()=>{}}={}) {
  const cooperate=createHazardTaskYield(signal),started=performance.now();
  const report=(phase,completed,total)=>onProgress({phase,completed,total});
  const cbaRows=options.cbaRows || [];
  const functionalRows=await buildFunctionalModelRowsAsync(cbaRows,{signal,onProgress:value=>report('functional-projection',value,1)});
  if(!functionalRows.length && (cbaRows.some(row=>row.functionalAbstraction) || options.repoMeta?.functionalProcessingError))throw new Error('Generate an up-to-date Functional model before hazard analysis.');
  const analysisRows=functionalRows.length?functionalRows:cbaRows;
  const normalizedArchitectureRows=await ensureCodeArchitectureTraceIdsAsync(analysisRows,{isCancelled:()=>signal?.aborted,onProgress:value=>report('trace-normalization',value,100)});
  await cooperate();
  const eligible=[];
  for(let offset=0;offset<analysisRows.length;offset+=64){
    eligible.push(...filterEligibleCodeArchitectureRowsForHazardAnalysis(analysisRows.slice(offset,offset+64)));
    await cooperate();
  }
  // Legacy table ordinals are assigned after eligibility filtering. Normalizing
  // all rows first would shift missing rowRefs when an excluded row precedes one.
  const identifiedEligible=await ensureCodeArchitectureTraceIdsAsync(eligible,{isCancelled:()=>signal?.aborted});
  await cooperate();
  const sourceTableRows=[],traceabilityMap=[],excludedArchitectureRows=[],needsReviewArchitectureRows=[];
  for(let offset=0;offset<identifiedEligible.length;offset+=64){
    const chunk=identifiedEligible.slice(offset,offset+64);
    sourceTableRows.push(...codeArchitectureRowsToHazardTableRows(chunk,options.repoMeta));
    traceabilityMap.push(...buildCodeArchitectureTraceabilityMap(chunk));
    report('source-conversion',Math.min(offset+64,identifiedEligible.length),identifiedEligible.length);
    await cooperate();
  }
  const eligibilitySummary={total:0,include:0,exclude:0,needsReview:0};
  for(let offset=0;offset<normalizedArchitectureRows.length;offset+=64){
    const chunk=normalizedArchitectureRows.slice(offset,offset+64);
    const counts=summarizeCodeArchitectureHazardEligibility(chunk);
    for(const key of Object.keys(counts))eligibilitySummary[key]+=counts[key];
    for(const row of chunk){
      if(row.hazardAnalysisEligibility==='Exclude')excludedArchitectureRows.push(row);
      if(row.hazardAnalysisEligibility==='Needs Review')needsReviewArchitectureRows.push(row);
    }
    await cooperate();
  }
  const fingerprint=async(rows,functional=false)=>{
    const compact=[];
    for(let i=0;i<rows.length;i++){
      let row=rows[i];
      if(functional)row={...row,architecture:{...row.architecture,functionalDestinationArchitecture:row.toArchitecture,functionalDescriptions:[row.fromDetails,row.controlActionDetails,row.toDetails,row.functionalModel?.kind]}};
      compact.push(snapshotRow(ensureCodeArchitectureHazardEligibility([row])[0],i));
      await cooperate();
    }
    const steps=stableSnapshotHashSteps(compact);
    while(true){
      await cooperate();const step=steps.next();
      if(step.done)return `cba-${compact.length}-${Math.abs(step.value).toString(36)}`;
    }
  };
  report('source-fingerprint',0,1);
  const architectureSnapshotHash=options.architectureSnapshotHash || await fingerprint(cbaRows);
  const functionalModelSnapshotHash=functionalRows.length?await fingerprint(functionalRows,true):'';
  report('source-fingerprint',1,1);
  const input=buildCodeArchitectureHazardInput({...options,materialize:false,preparedSource:{functionalRows,normalizedArchitectureRows,eligibilitySummary,sourceTableRows,traceabilityMap,excludedArchitectureRows,needsReviewArchitectureRows,architectureSnapshotHash,functionalModelSnapshotHash}});
  input.preparationTimings={sourceMs:performance.now()-started,expansionMs:0};
  return input;
}

// This compatibility adapter still returns an eager result for existing callers.
// The compact plan itself has no per-assessment resident collection. Until the
// generation/finalization/storage consumers accept streams, fail before expansion.
export async function prepareCodeArchitectureHazardInput(options, {signal, onProgress = () => {}} = {}) {
  const check = () => {if(signal?.aborted)throw new DOMException('Hazard preparation cancelled.', 'AbortError');};
  check();
  await new Promise(resolve => setTimeout(resolve, 0));
  check();
  const input = await prepareCompactCodeArchitectureHazardInput(options,{signal,onProgress});
  const expansionStarted=performance.now();
  assertEagerHazardCapacity(input.assessmentPlan.total);
  for await (const batch of input.assessmentPlan.batches({signal})) {
    input.tableRows.push(...batch.rows);
    for (const row of batch.rows) input.sheets['Functional Decomposition'].push(hazardDecompositionCells(row));
    onProgress({phase:'scenario-expansion',completed:batch.offset + batch.rows.length,total:batch.total});
  }
  input.preparationTimings.expansionMs=performance.now()-expansionStarted;
  onProgress({phase:'preparation-complete',completed:input.assessmentPlan.total,total:input.assessmentPlan.total,...input.preparationTimings});
  const {assessmentPlan, preparationTimings, ...result} = input;
  return result;
}

export function summarySheetToHazardSummaryRows(summarySheet, rowOffset = 0) {
  if (!Array.isArray(summarySheet) || !Array.isArray(summarySheet[0])) return [];
  const headers = summarySheet[0].map((header, index) => String(header || `Column ${index + 1}`));
  const indices = new Map();
  headers.forEach((header, index) => {
    const key = header.toLowerCase();
    if (!indices.has(key)) indices.set(key, index);
  });
  return summarySheet.slice(1).map((row, localIndex) => {
    const rowIndex = rowOffset + localIndex;
    const get = (name) => {
      const index = indices.get(name.toLowerCase());
      return index >= 0 ? normalizeText(Array.isArray(row) ? row[index] : "") : "";
    };
    const trace = {
      ...readSourceTrace(get),
      traceId: get("Trace ID"),
      fromNodeId: get("From Node ID"),
      edgeId: get("Control Edge ID"),
      toNodeId: get("To Node ID"),
      architectureRowRef: get("Architecture Row Ref"),
      architectureElementId: get("Architecture Element ID"),
      functionFrom: get("Function (From)"),
      controlAction: get("Control Action"),
      functionTo: get("Function (To)"),
      sourceFiles: splitList(get("Related Source File(s)")),
      sourceSymbols: splitList(get("Source Symbols")),
      sourceLineRanges: splitList(get("Source Line Ranges")),
      subsystem: get("Subsystem") || "Application Subsystem",
      csci: get("CSCI"),
      csc: get("CSC"),
      csu: get("CSU"),
    };
    const record = {
      ...readSourceTrace(get),
      id: `cba-hazard-row-${rowIndex + 1}`,
      rowIndex,
      row,
      architectureRowRef: trace.architectureRowRef,
      architectureElementId: trace.architectureElementId,
      traceId: trace.traceId,
      fromNodeId: trace.fromNodeId,
      edgeId: trace.edgeId,
      toNodeId: trace.toNodeId,
      sourceFiles: trace.sourceFiles,
      sourceSymbols: trace.sourceSymbols,
      sourceLineRanges: trace.sourceLineRanges,
      affectedCodeRefs: buildAffectedCodeRefsFromTraceability(trace),
      functionFrom: trace.functionFrom,
      controlAction: trace.controlAction,
      functionTo: trace.functionTo,
      subsystem: trace.subsystem,
      csci: trace.csci,
      csc: trace.csc,
      csu: trace.csu,
    };
    headers.forEach((header, index) => {
      record[header] = Array.isArray(row) ? row[index] : "";
    });
    return record;
  });
}

export function ensureHazardSummaryTraceColumns(generatedSheets = {}, tableRows = []) {
  const summary = generatedSheets?.Summary;
  if (!Array.isArray(summary) || !Array.isArray(summary[0])) return generatedSheets;

  const currentHeaders = summary[0].map((header, index) => String(header || `Column ${index + 1}`));
  const nextHeaders = [...currentHeaders];
  HAZARD_SUMMARY_TRACEABILITY_COLUMNS.forEach((column) => {
    if (!nextHeaders.some((header) => header.toLowerCase() === column.toLowerCase())) {
      nextHeaders.push(column);
    }
  });
  const headerIndex = (headerName) =>
    nextHeaders.findIndex((header) => header.toLowerCase() === String(headerName || "").toLowerCase());
  const originalHeaderIndex = (headerName) =>
    currentHeaders.findIndex((header) => header.toLowerCase() === String(headerName || "").toLowerCase());

  const rowsByRef = new Map();
  (Array.isArray(tableRows) ? tableRows : []).forEach((row, index) => {
    rowsByRef.set(String(row.rowRef || index + 1), row);
  });

  const buildReviewedRow = (row, rowIndex) => {
    const nextRow = nextHeaders.map((header) => {
      const existingIndex = originalHeaderIndex(header);
      return existingIndex >= 0 ? row?.[existingIndex] ?? "" : "";
    });
    const rowRefIndex = headerIndex("Architecture Row Ref");
    const existingRowRef = rowRefIndex >= 0 ? normalizeText(nextRow[rowRefIndex]) : "";
    const sourceRow = rowsByRef.get(existingRowRef) || tableRows[rowIndex] || null;
    const traceFields = traceabilityObjectToSummaryFields(sourceRow?.traceability || {});
    HAZARD_SUMMARY_TRACEABILITY_COLUMNS.forEach((column) => {
      const index = headerIndex(column);
      if (index < 0) return;
      if (!normalizeText(nextRow[index]) || ["Trace ID", "From Node ID", "Control Edge ID", "To Node ID"].includes(column)) {
        nextRow[index] = traceFields[column] || nextRow[index] || "";
      }
    });
    return nextRow;
  };

  const nextRows = summary.slice(1).map(buildReviewedRow);
  const existingRefs = new Set(nextRows.map((row) => {
    const index = headerIndex("Architecture Row Ref");
    return index >= 0 ? normalizeText(row[index]) : "";
  }).filter(Boolean));
  (Array.isArray(tableRows) ? tableRows : []).forEach((sourceRow) => {
    const rowRef = normalizeText(sourceRow?.rowRef);
    if (!rowRef || existingRefs.has(rowRef) || !sourceRow?.syntheticHazardSummaryRow) return;
    const syntheticRow = nextHeaders.map((header) => sourceRow.syntheticHazardSummaryRow[header] ?? "");
    nextRows.push(buildReviewedRow(syntheticRow, nextRows.length));
    existingRefs.add(rowRef);
  });

  return {
    ...generatedSheets,
    Summary: [nextHeaders, ...nextRows],
  };
}

function objectValuesForEvidence(value, seen = new Set()) {
  if (value == null) return [];
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return [String(value)];
  }
  if (Array.isArray(value)) return value.flatMap((item) => objectValuesForEvidence(item, seen));
  if (typeof value === "object") {
    if (seen.has(value)) return [];
    seen.add(value);
    return Object.values(value).flatMap((item) => objectValuesForEvidence(item, seen));
  }
  return [];
}

function evidenceTextForSourceRow(sourceRow = {}) {
  return objectValuesForEvidence({
    fromFunction: sourceRow.fromFunction,
    controlAction: sourceRow.controlAction,
    toFunction: sourceRow.toFunction,
    fromFile: sourceRow.fromFile,
    toFile: sourceRow.toFile,
    sourceFiles: sourceRow.sourceFiles,
    traceability: sourceRow.traceability,
    codeEvidence: sourceRow.codeEvidence,
    sourceEvidence: sourceRow.sourceEvidence,
  }).join(" ").replace(/\s+/g, " ").trim();
}

function hasAny(text = "", patterns = []) {
  return patterns.some((pattern) => pattern.test(text));
}

function joinEvidence(values = []) {
  return uniqueList(values).join("; ");
}

function normalizeCodeSymbol(value = "") {
  return String(value || "")
    .split(".")
    .pop()
    .replace(/[^A-Za-z0-9_$]+/g, "")
    .toLowerCase();
}

function lineSlice(content = "", startLine, endLine) {
  const lines = String(content || "").split("\n");
  const start = Math.max(0, Number(startLine || 1) - 1);
  const end = Math.max(start + 1, Number(endLine || startLine || lines.length));
  return lines.slice(start, end).join("\n");
}

function findMatchingBraceIndex(source = "", openIndex = -1) {
  if (openIndex < 0 || source[openIndex] !== "{") return -1;
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let index = openIndex; index < source.length; index += 1) {
    const ch = source[index];
    const next = source[index + 1];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === "\"" || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      const lineEnd = source.indexOf("\n", index + 2);
      index = lineEnd === -1 ? source.length : lineEnd;
      continue;
    }
    if (ch === "/" && next === "*") {
      const commentEnd = source.indexOf("*/", index + 2);
      index = commentEnd === -1 ? source.length : commentEnd + 1;
      continue;
    }
    if (ch === "{") depth += 1;
    if (ch === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function findFunctionBodyInContent(content = "", symbol = "") {
  const source = String(content || "");
  const name = String(symbol || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!source || !name) return "";

  const lines = source.split("\n");
  const pyPattern = new RegExp(`^(\\s*)(?:async\\s+def|def|class)\\s+${name}\\s*(?:\\(|:)`);
  for (let index = 0; index < lines.length; index += 1) {
    const match = pyPattern.exec(lines[index]);
    if (!match) continue;
    const indent = match[1].length;
    let end = index + 1;
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const line = lines[cursor];
      if (!line.trim()) {
        end = cursor + 1;
        continue;
      }
      const nextIndent = line.match(/^\s*/)?.[0]?.length || 0;
      if (nextIndent <= indent && !line.trim().startsWith("#")) break;
      end = cursor + 1;
    }
    return lines.slice(index, end).join("\n");
  }

  const jsPattern = new RegExp(`(?:function\\s+${name}\\s*\\([^)]*\\)\\s*{|(?:const|let|var)\\s+${name}\\s*=\\s*(?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z0-9_$]+)\\s*=>\\s*{|(?:async\\s+)?${name}\\s*\\([^)]*\\)\\s*{)`);
  const match = jsPattern.exec(source);
  if (match) {
    const openIndex = source.indexOf("{", match.index);
    const closeIndex = openIndex >= 0 ? findMatchingBraceIndex(source, openIndex) : -1;
    if (closeIndex >= 0) return source.slice(match.index, closeIndex + 1);
  }

  return "";
}

function sourceFilesFromRow(sourceRow = {}) {
  return [
    ...(sourceRow.codeEvidence?.files || []),
    ...(sourceRow.sourceEvidence?.files || []),
  ].filter(Boolean);
}

function sourceFunctionsForAudit(sourceRow = {}) {
  return rawSourceFunctionsFromArchitectureRow(sourceRow).filter((fn) => fn?.functionName);
}

function functionBodyFromEvidence(fn = {}, files = []) {
  const file = files.find((item) =>
    normalizeText(item?.filePath || item?.path) === normalizeText(fn.filePath || fn.path)
  );
  const content = file?.content || fn.content || "";
  if (!content) return "";
  const rangedBody = fn.startLine ? lineSlice(content, fn.startLine, fn.endLine) : "";
  if (rangedBody && bodyCallsSymbol(rangedBody, fn.functionName || fn.name || fn.symbolName)) return rangedBody;
  const recoveredBody = findFunctionBodyInContent(content, fn.functionName || fn.name || fn.symbolName);
  return recoveredBody || rangedBody;
}

function functionLooksAbstract(body = "") {
  const text = String(body || "").toLowerCase();
  if (!text.trim()) return false;
  return /@abstractmethod\b/.test(text) ||
    /\braise\s+notimplementederror\b/.test(text) ||
    /(^|\n)\s*(pass|\.{3})\s*(#.*)?($|\n)/.test(text);
}

function bodyCallsSymbol(body = "", symbol = "") {
  const name = normalizeCodeSymbol(symbol);
  if (!body || !name) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const callPattern = new RegExp(`(?:^|[^A-Za-z0-9_$])(?:self\\.|this\\.|[A-Za-z0-9_$]+\\.)?${escaped}\\s*\\(`, "i");
  return callPattern.test(body);
}

function matchingFunctionsByName(functions = [], symbol = "") {
  const target = normalizeCodeSymbol(symbol);
  if (!target) return [];
  return functions.filter((fn) => normalizeCodeSymbol(fn.functionName || fn.name || fn.symbolName) === target);
}

function auditCodeRelationshipForRow(sourceRow = {}) {
  const fromName = sourceRow.fromFunction || sourceRow.from || "";
  const toName = sourceRow.toFunction || sourceRow.to || "";
  const fromSymbol = normalizeCodeSymbol(fromName);
  const toSymbol = normalizeCodeSymbol(toName);
  if (!fromSymbol || !toSymbol || fromSymbol === toSymbol) {
    return { status: "unavailable", label: "Code relationship audit unavailable: missing or identical endpoint symbols." };
  }

  const files = sourceFilesFromRow(sourceRow);
  const functions = sourceFunctionsForAudit(sourceRow);
  const fromFns = matchingFunctionsByName(functions, fromName);
  const toFns = matchingFunctionsByName(functions, toName);
  const bodies = functions.map((fn) => ({
    fn,
    body: functionBodyFromEvidence(fn, files),
  })).filter((item) => item.body);

  const direct = fromFns.find((fn) => bodyCallsSymbol(functionBodyFromEvidence(fn, files), toName));
  if (direct) {
    return {
      status: "direct",
      label: `Code relationship audit: direct call evidence found from ${fromName} to ${toName} in ${direct.filePath || "source evidence"}.`,
    };
  }

  const reverse = toFns.find((fn) => bodyCallsSymbol(functionBodyFromEvidence(fn, files), fromName));
  if (reverse) {
    return {
      status: "reverse",
      label: `Code relationship audit: reverse call evidence found; ${toName} calls ${fromName}, so the claimed edge direction is not supported.`,
    };
  }

  const commonCaller = bodies.find(({ fn, body }) => {
    const caller = normalizeCodeSymbol(fn.functionName || fn.name || fn.symbolName);
    if (caller === fromSymbol || caller === toSymbol) return false;
    return bodyCallsSymbol(body, fromName) && bodyCallsSymbol(body, toName);
  });
  if (commonCaller) {
    return {
      status: "common-caller",
      label: `Code relationship audit: ${fromName} and ${toName} appear as sibling calls under ${commonCaller.fn.functionName}; no direct edge was found.`,
    };
  }

  if (fromFns.length && toFns.length) {
    const endpointBodies = [...fromFns, ...toFns]
      .map((fn) => functionBodyFromEvidence(fn, files))
      .filter(Boolean);
    if (!endpointBodies.length) {
      return {
        status: "symbols-no-body",
        label: "Code relationship audit: endpoint symbols are present, but source bodies were not available for caller/callee verification.",
      };
    }
    const abstractFns = [...fromFns, ...toFns].filter((fn) => functionLooksAbstract(functionBodyFromEvidence(fn, files)));
    if (abstractFns.length) {
      return {
        status: "abstract-only",
        label: "Code relationship audit: endpoint symbols are present, but available bodies are abstract or placeholder implementations; edge direction is unverified.",
      };
    }
    return {
      status: "symbols-only",
      label: "Code relationship audit: endpoint symbols are present, but no direct caller/callee evidence was found in available indexed source.",
    };
  }

  if (files.some((file) => file?.content)) {
    return {
      status: "no-symbol-match",
      label: "Code relationship audit: indexed source content was available, but one or both endpoint symbols were not found.",
    };
  }

  return {
    status: "unavailable",
    label: "Code relationship audit unavailable: indexed source content was not available for this row.",
  };
}

function repoWideUsageAuditForRow(sourceRow = {}) {
  const audits = sourceRow.codeEvidence?.repoWideUsageAudits || sourceRow.sourceEvidence?.repoWideUsageAudits || [];
  const fromSymbol = normalizeCodeSymbol(sourceRow.fromFunction || sourceRow.from || "");
  const toSymbol = normalizeCodeSymbol(sourceRow.toFunction || sourceRow.to || "");
  const endpointSymbols = new Set([fromSymbol, toSymbol].filter(Boolean));
  const relevant = (Array.isArray(audits) ? audits : []).filter((audit) =>
    endpointSymbols.has(normalizeCodeSymbol(audit?.symbolName))
  );
  if (!relevant.length) {
    return { status: "unavailable", label: "Repo-wide usage audit unavailable for endpoint symbols." };
  }
  const unusedValidator = relevant.find((audit) =>
    audit?.kind === "validator" &&
    Number(audit.callSiteCount || 0) === 0 &&
    Number(audit.definitionCount || 0) > 0
  );
  if (unusedValidator) {
    return {
      status: "unused-validator",
      symbolName: unusedValidator.symbolName,
      label: `Repo-wide usage audit: ${unusedValidator.symbolName} is defined ${unusedValidator.definitionCount} time${unusedValidator.definitionCount === 1 ? "" : "s"} and has zero call sites in indexed source.`,
    };
  }
  return {
    status: "used-or-not-validator",
    label: relevant.map((audit) =>
      `Repo-wide usage audit: ${audit.symbolName} definitions=${audit.definitionCount || 0}, call sites=${audit.callSiteCount || 0}.`
    ).join(" "),
  };
}

function hasNavigationFreshnessEvidence(text = "") {
  return /\b(navigation|route)\b/i.test(text) && /\b(freshness|fresh|stale|timestamp|synchronization)\b/i.test(text);
}

function hasExplicitRelationshipEvidence(evidenceText = "") {
  return hasAny(evidenceText, [
    /\brelationship(?:Type| type)?\s*[:=]?\s*(?:direct[_\s-]?call|calls?|caller[_\s-]?callee|invocation)\b/i,
    /\b(?:direct[_\s-]?call|caller[_\s-]?callee|invocation)\b/i,
    /\bast[_\s-]?(?:verified|confirmed)\b/i,
  ]);
}

function hasTokenClampEvidence(text = "") {
  return /\btokens?\b/i.test(String(text).replace(/_/g, ' ')) && /\bclamp\b/i.test(text);
}

function hasTokenClampEndpointEvidence(sourceRow = {}, rowObject = {}) {
  const target = String(sourceRow.toFunction || sourceRow.to || rowObject["Function (To)"] || "");
  // A neighboring function or a legacy audit ID cannot establish this endpoint.
  if (!/(?:^|[.:])clamp$/.test(target)) return false;
  const e = sourceRow.relationshipEvidence;
  if (e?.supported && e.to === target && ['direct_call', 'imported_call', 'call_expression'].includes(e.kind)) return true;
  const functions = matchingFunctionsByName(sourceFunctionsForAudit(sourceRow), sourceRow.fromFunction || sourceRow.from);
  const files = sourceFilesFromRow(sourceRow);
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return functions.some(fn => {
    if (!/\.py$/i.test(fn.filePath || fn.path || '')) return false;
    const file = files.find(item => (item.filePath || item.path) === (fn.filePath || fn.path));
    const body = findFunctionBodyInContent(file?.content || fn.content || '', fn.functionName);
    return new RegExp(`(?:^|[^\\w.])${escaped}\\s*\\(`).test(maskPython(body));
  });
}

function hasActionBoundsEvidence(text = "") {
  const words = String(text).replace(/_/g, ' ');
  return /\b(action|command|output)\b/i.test(words) && /\b(bounds?|limits?|clamp)\b/i.test(words);
}

function hasFrameTransformEvidence(text = "") {
  return hasAny(text, [
    /\brotation\b/i,
    /\byaw\b/i,
    /\blocal frame\b/i,
    /\bcoordinate\b/i,
    /\bspatial\b/i,
  ]);
}

const SAFEGUARD_PATTERNS = [
  { key: "bounds", label: "bounds check", patterns: [/\bis_within_bounds\b/i, /\bbounds?\b/i, /\bclamp\b/i] },
  { key: "finite", label: "finite/NaN check", patterns: [/\bisfinite\b/i, /\bnotnan\b/i, /\bnan\b/i, /\binf\b/i] },
  { key: "timestamp", label: "timestamp/freshness check", patterns: [/\btimestamp\b/i, /\bfresh(?:ness)?\b/i, /\bstale\b/i, /\bt0_us\b/i] },
  { key: "shape", label: "shape/range validation", patterns: [/\bassert\b/i, /\braise\s+ValueError\b/i, /\bshape\b/i, /\bndim\b/i, /\brange\b/i] },
  { key: "fallback", label: "fallback/retry behavior", patterns: [/\bfallback\b/i, /\bretry\b/i, /\bresample\b/i, /\breject\b/i] },
  { key: "telemetry", label: "logging/telemetry", patterns: [/\blogger\./i, /\bconsole\./i, /\bwarning\b/i, /\btelemetry\b/i] },
];

function detectSafeguards(evidenceText = "") {
  const found = [];
  SAFEGUARD_PATTERNS.forEach((item) => {
    if (hasAny(evidenceText, item.patterns)) found.push(item.label);
  });
  return found;
}

function safetyConcernTypeForHazard(hazardText = "", evidenceText = "") {
  const text = `${hazardText} ${evidenceText}`;
  if (hasAny(text, [/\bcollision\b/i, /\bnavigation\b/i, /\boff[-\s]?course\b/i, /\bloss of control\b/i, /\btrajectory\b/i, /\baction[_\s-]?to[_\s-]?traj\b/i, /\btraj[_\s-]?to[_\s-]?action\b/i, /\baction space\b/i, /\bcurvature\b/i, /\baccel(?:eration)?\b/i, /\byaw\b/i, /\brotation\b/i, /\blocal frame\b/i, /\bcoordinate\b/i, /\bspatial\b/i])) return "Safety-critical";
  if (hasAny(text, [/\boperator\b/i, /\bvisuali[sz]ation\b/i, /\bplot\b/i, /\bdisplay\b/i, /\breadable\b/i])) return "Usability/operator awareness";
  if (hasAny(text, [/\bconfiguration\b/i, /\binitiali[sz]ation\b/i, /\binitiali[sz]e\b/i, /\bmodel initialization\b/i])) return "Mission/reliability";
  if (hasAny(text, [/\btoken\b/i, /\bmessage\b/i, /\bdata\b/i, /\bformat\b/i, /\bprocessor\b/i, /\btemplate\b/i])) return "Data integrity";
  if (hasAny(text, [/\bmission\b/i, /\breliability\b/i, /\bperformance\b/i, /\binitiali[sz]e\b/i, /\bconfiguration\b/i, /\bmodel\b/i, /\bdevice\b/i])) return "Mission/reliability";
  return "Low safety relevance";
}

function proposedSafetyAssessmentForEvidence(evidenceClassification = "", concernType = "") {
  if (evidenceClassification === "Code-supported independent finding") return "Safety";
  if (concernType !== "Safety-critical") return "Mission/Reliability";
  if ([
    "Contradicted by code relationship",
    "Generic/low confidence",
    "Symbol-supported, edge unverified",
  ].includes(evidenceClassification)) {
    return "Mission/Reliability";
  }
  return "Safety";
}

function isGenericHazardText(hazardText = "") {
  const text = normalizeText(hazardText);
  if (!text) return true;
  const genericTerms = [
    /\bincorrect (?:data|output|input|parameters?|configuration|processing)\b/i,
    /\b(?:configuration|data) (?:data )?(?:stored|handled|processed) improperly\b/i,
    /\bstor(?:e|ing) configuration data improperly\b/i,
    /\bstored incorrectly\b/i,
    /\bimproper initiali[sz]ation\b/i,
    /\bincorrect model initiali[sz]ation\b/i,
    /\bincorrect reasoning outputs?\b/i,
    /\bmalformed data\b/i,
    /\bdownstream systems?\b/i,
    /\bsystem failure\b/i,
    /\bsystem instability\b/i,
    /\bdegraded performance\b/i,
    /\bcommunication (?:errors?|failures?)\b/i,
    /\binvalid messages?\b/i,
    /\bfail(?:s|ure)? to process\b/i,
  ];
  const concreteTerms = [
    /\bcollision\b/i,
    /\boff[-\s]?course\b/i,
    /\btrajectory\b/i,
    /\bcurvature\b/i,
    /\baccel(?:eration)?\b/i,
    /\byaw\b/i,
    /\broute\b/i,
    /\btimestamp\b/i,
    /\blocal frame\b/i,
    /\bcoordinate\b/i,
    /\bspatial\b/i,
    /\boperator\b/i,
  ];
  return hasAny(text, genericTerms) && !hasAny(text, concreteTerms);
}

function rewriteHazardWithEvidence(hazardText = "", sourceRow = {}, evidenceText = "", options = {}) {
  const text = normalizeText(hazardText);
  // Preserve generated/analyst hazard wording. A matching filename or source
  // token does not justify replacing it with a canned domain-specific finding.
  if (isGenericHazardText(text) && sourceRow?.fromFunction) {
    return `${text} Evidence review found this row is better treated as a ${safetyConcernTypeForHazard(text, evidenceText).toLowerCase()} concern unless the architecture context shows a direct safety-control path.`;
  }
  return text;
}

function overAppliedTokenClampHazardText(rowObject = {}, sourceRow = {}) {
  const from = normalizeText(rowObject["Function (From)"] || sourceRow.fromFunction || sourceRow.from || "the source function");
  const action = normalizeText(rowObject["Control Action"] || sourceRow.controlAction || "the generated control action");
  const to = normalizeText(rowObject["Function (To)"] || sourceRow.toFunction || sourceRow.to || "the target function");
  return `Needs review: the ${from} -> ${to} row describes "${action}", but token-clamping evidence is not tied to a verified clamp call on this row.`;
}

function recommendedVerificationFor(type = "", evidenceText = "", options = {}) {
  if (options.tokenClampEndpoint) {
    return "Add token contract tests for missing, malformed, out-of-range, clamped, and wrong-length token sequences.";
  }
  if (type === "Safety-critical" && hasNavigationFreshnessEvidence(evidenceText)) {
    return "Add scenario tests for stale, missing, contradictory, and direction-swapped navigation text before trajectory sampling.";
  }
  if (type === "Safety-critical" && hasActionBoundsEvidence(evidenceText)) {
    return "Add tests that inject out-of-bounds, NaN, and discontinuous sampled actions and verify rejection, resampling, or safe degradation before trajectory return.";
  }
  if (type === "Safety-critical" && hasFrameTransformEvidence(evidenceText)) {
    return "Add numerical tests for coordinate-frame transforms, yaw wrapping, degenerate rotations, finite outputs, and expected frame conventions.";
  }
  if (type === "Data integrity") {
    return "Add contract tests for malformed, missing, out-of-range, and clamped data values and assert visible warnings or rejection behavior.";
  }
  if (type === "Usability/operator awareness") {
    return "Add golden-image or data-overlay tests that verify displayed trajectories, axes, and labels match source trajectory data.";
  }
  return "Add focused unit or integration tests around the referenced function edge and verify the generated safety constraint is enforced.";
}

function recommendedMitigationFor(type = "", evidenceText = "", options = {}) {
  if (options.tokenClampEndpoint) {
    return "Define the token validity contract and verify that clamping or shape repair cannot conceal invalid inputs; assess rejection, reporting, or recovery against that contract.";
  }
  if (type === "Safety-critical" && hasNavigationFreshnessEvidence(evidenceText)) {
    return "Validate navigation freshness, route-token presence, timestamp alignment, and semantic consistency before conditioned inference.";
  }
  if (type === "Safety-critical" && hasActionBoundsEvidence(evidenceText)) {
    return "Enforce a final safety envelope on sampled actions and returned trajectories; reject, resample, or mark unsafe outputs before consumers can use them.";
  }
  if (type === "Safety-critical" && hasFrameTransformEvidence(evidenceText)) {
    return "Add explicit frame-convention validation and finite-output checks before transformed pose, yaw, or rotation values are consumed by trajectory planning.";
  }
  if (type === "Data integrity" && /\bclamp\b/i.test(evidenceText)) {
    return "Promote silent clamping or warning-only handling into structured telemetry and rejection thresholds for safety-relevant outputs.";
  }
  if (type === "Data integrity") {
    return "Add explicit input/output schema validation at the boundary and fail closed when required fields or shapes are invalid.";
  }
  if (type === "Usability/operator awareness") {
    return "Display provenance, scale, and validity markers for operator-facing trajectory or camera visualizations.";
  }
  return "Document the assumption and add the narrowest runtime guard or review gate needed to prevent unsupported propagation.";
}

function evaluateDomainNeutralHazardEvidence(rowObject, sourceRow) {
  const e = sourceRow.relationshipEvidence || {};
  const assessment = normalizeText(rowObject['Safety Assessment'] || rowObject['Proposed Safety Assessment']);
  const significant = normalizeText(rowObject['Safety Significant']);
  const proposed = ['Safety', 'Mission/Reliability', 'Needs Review'].includes(assessment) ? assessment
    : significant === 'Yes' ? 'Safety' : significant === 'No' ? 'Mission/Reliability' : 'Needs Review';
  const limitation = e.supported
    ? 'Call syntax is evidenced; runtime reachability, operational consequences and hazard validity require assessment in the project context.'
    : 'Model-extracted relationship: call completeness and target resolution are unverified. Review source evidence and project context.';
  // Names and math/library vocabulary cannot establish severity, mitigation,
  // safety significance, or an unsafe control action in an arbitrary domain.
  return {
    hazardText: normalizeText(rowObject.Hazards || rowObject.Hazard || rowObject.hazard || rowObject.Effect),
    evidenceClassification: e.supported ? 'Plausible but not evidenced' : 'Generic/low confidence',
    proposedSafetyAssessment: proposed,
    proposedSafetyAssessmentRationale: `Preserves the supplied assessment when present; no safety classification is inferred from source names. ${limitation}`,
    safetyConcernType: proposed === 'Safety' ? 'Safety-critical' : proposed === 'Mission/Reliability' ? 'Mission/reliability' : 'Needs Review',
    confidence: e.supported ? 'Medium' : 'Low',
    safetySignificantOverride: '', safetySignificanceRationaleOverride: '',
    relationshipAudit: e.supported ? `Source-syntax evidence: ${e.kind}; target resolution: ${e.targetResolution || 'unspecified'}.` : limitation,
    usageAudit: 'Execution reachability has not been established by this assessment.',
    codeEvidence: e.supported ? `Call syntax at ${e.fromFile}:${(e.lines || []).join(', ')}. This supports the relationship, not the hazard conclusion.` : limitation,
    mitigationEvidence: 'No mitigation is inferred from a filename, function name, or nearby code. Verify any claimed control on this call path.',
    assumptions: limitation,
    recommendedVerification: 'Verify the stated constraint against this call and its operational context, including failure and degraded conditions.',
    recommendedMitigation: 'Assess the stated hazard and existing controls before selecting a mitigation; trace any change to a justified requirement.',
  };
}

function evaluateHazardEvidence({ rowObject = {}, sourceRow = {} } = {}) {
  if (sourceRow.classificationPolicyVersion === 3) return evaluateDomainNeutralHazardEvidence(rowObject, sourceRow);
  const hazardText = normalizeText(rowObject.Hazards || rowObject.Hazard || rowObject.hazard || rowObject.Effect || "");
  const ucaText = normalizeText(rowObject["Unsafe Control Actions"] || rowObject["Functional Degradation/Loss"] || rowObject.Malfunction || "");
  const requirementText = normalizeText(rowObject["Safety Requirements/Constraints"] || rowObject["Safety Requirement"] || rowObject.safetyRequirement || "");
  const evidenceText = evidenceTextForSourceRow(sourceRow);
  const reviewText = `${hazardText} ${ucaText} ${requirementText}`;
  const combinedText = `${reviewText} ${evidenceText}`;
  const safeguards = detectSafeguards(evidenceText);
  const concernType = safetyConcernTypeForHazard(reviewText, evidenceText);
  const relationshipAudit = auditCodeRelationshipForRow(sourceRow);
  const usageAudit = repoWideUsageAuditForRow(sourceRow);
  const tokenClampEndpoint = hasTokenClampEndpointEvidence(sourceRow, rowObject);
  const hasClampTheme = hasTokenClampEvidence(combinedText);
  const overAppliedTokenClampTheme = hasClampTheme && !tokenClampEndpoint;
  const rewrittenHazard = rewriteHazardWithEvidence(hazardText, sourceRow, evidenceText, { tokenClampEndpoint });
  const reviewedHazard = overAppliedTokenClampTheme
    ? overAppliedTokenClampHazardText(rowObject, sourceRow)
    : rewrittenHazard;

  let evidenceClassification = "Plausible but not evidenced";
  let confidence = "Medium";
  const codeEvidence = [];
  const mitigationEvidence = [];
  const assumptions = [];

  if (!evidenceText) {
    evidenceClassification = "Generic/low confidence";
    confidence = "Low";
    assumptions.push("No source evidence was available in the architecture row.");
  } else {
    codeEvidence.push("Referenced code evidence includes source files, symbols, or line ranges for this architecture row.");
  }

  if (isGenericHazardText(reviewText)) {
    evidenceClassification = "Generic/low confidence";
    confidence = "Low";
    assumptions.push("Generated hazard wording is generic and does not establish a concrete safety-control path.");
  }

  if (overAppliedTokenClampTheme) {
    evidenceClassification = "Generic/low confidence";
    confidence = "Low";
    assumptions.push("Token-clamping evidence was present in nearby source context but this row is not a verified clamp-call endpoint.");
  }

  if (safeguards.length) {
    mitigationEvidence.push(`Detected ${safeguards.join(", ")} evidence in the referenced code context.`);
  }

  if (relationshipAudit.status === "reverse" || relationshipAudit.status === "common-caller") {
    evidenceClassification = "Contradicted by code relationship";
    confidence = "Low";
    codeEvidence.push(relationshipAudit.label);
    assumptions.push("The generated architecture edge should be reviewed or corrected before this hazard row is treated as safety-significant.");
  } else if (["abstract-only", "symbols-no-body", "symbols-only", "no-symbol-match"].includes(relationshipAudit.status)) {
    if (evidenceClassification !== "Generic/low confidence") {
      evidenceClassification = "Symbol-supported, edge unverified";
      confidence = "Medium";
    }
    codeEvidence.push(relationshipAudit.label);
  } else if (relationshipAudit.status === "direct") {
    codeEvidence.push(relationshipAudit.label);
  } else if (relationshipAudit.status === "unavailable") {
    assumptions.push(relationshipAudit.label);
  }

  if (usageAudit.status === "unused-validator") {
    evidenceClassification = "Code-supported independent finding";
    confidence = "High";
    codeEvidence.push(usageAudit.label);
    mitigationEvidence.push("Independent repo-wide usage evidence supports an unused safety validator finding even if the pairwise architecture edge needs review.");
  } else if (usageAudit.status !== "unavailable") {
    codeEvidence.push(usageAudit.label);
  }

  if (
    !["Contradicted by code relationship", "Code-supported independent finding"].includes(evidenceClassification) &&
    tokenClampEndpoint &&
    hasClampTheme
  ) {
    evidenceClassification = "Contradicted or mitigated by code";
    confidence = "Medium";
    codeEvidence.push("Token handling evidence includes clamping of out-of-range values.");
    mitigationEvidence.push("Clamping mitigates raw invalid-token propagation, but warning-only behavior may still mask degradation.");
  }

  if (
    !["Contradicted by code relationship", "Code-supported independent finding"].includes(evidenceClassification) &&
    hasActionBoundsEvidence(combinedText) &&
    /\bis_within_bounds\b/i.test(evidenceText)
  ) {
    const hasVerifiedRelationship = relationshipAudit.status === "direct" || hasExplicitRelationshipEvidence(evidenceText);
    evidenceClassification = hasVerifiedRelationship ? "Code-supported" : "Symbol-supported, edge unverified";
    confidence = hasVerifiedRelationship ? "High" : "Medium";
    codeEvidence.push(hasVerifiedRelationship
      ? "The architecture evidence references action/trajectory conversion, an available bounds-checking mechanism, and explicit relationship evidence."
      : "The architecture evidence references relevant symbols and line ranges, but does not prove the claimed edge direction or caller/callee relationship.");
    if (!hasAny(evidenceText, [/\breject\b/i, /\bresample\b/i, /\bfilter\b/i])) {
      mitigationEvidence.push("No reject/resample/filter evidence was found in the available row context.");
    }
  }

  if (
    evidenceClassification !== "Contradicted or mitigated by code" &&
    evidenceClassification !== "Symbol-supported, edge unverified" &&
    evidenceClassification !== "Contradicted by code relationship" &&
    evidenceClassification !== "Code-supported independent finding" &&
    hasNavigationFreshnessEvidence(combinedText) &&
    !hasAny(evidenceText, [/\bfresh(?:ness)?\b/i, /\bstale\b/i])
  ) {
    evidenceClassification = confidence === "Low" ? evidenceClassification : "Plausible but not evidenced";
    assumptions.push("The row assumes navigation context freshness matters to downstream trajectory use.");
  }

  if (
    concernType === "Safety-critical" &&
    evidenceText &&
    evidenceClassification !== "Contradicted or mitigated by code" &&
    evidenceClassification !== "Generic/low confidence" &&
    evidenceClassification !== "Contradicted by code relationship" &&
    evidenceClassification !== "Code-supported independent finding"
  ) {
    confidence = evidenceClassification === "Code-supported" ? "High" : "Medium";
  }

  const safetySignificantOverride = evidenceClassification === "Code-supported independent finding"
    ? "Yes"
    : ([
      "Contradicted by code relationship",
      "Generic/low confidence",
      "Symbol-supported, edge unverified",
    ].includes(evidenceClassification) ? "Needs Review" : "");
  const safetySignificanceRationaleOverride = evidenceClassification === "Code-supported independent finding"
    ? "Independent repo-wide source audit supports the hazard even though the pairwise architecture edge may need review."
    : (evidenceClassification === "Contradicted by code relationship"
      ? "Code relationship audit did not support the claimed architecture edge; review or correct the architecture row before carrying this hazard forward."
      : (evidenceClassification === "Generic/low confidence"
        ? "Evidence review found generic or low-confidence hazard wording; keep this row in review until a concrete safety-control path is confirmed."
        : (evidenceClassification === "Symbol-supported, edge unverified"
          ? "Source symbols were found, but the row lacks verified caller/callee evidence; keep this row in review unless a separate hazard justification supports it."
          : "")));

  return {
    hazardText: reviewedHazard || hazardText,
    evidenceClassification,
    proposedSafetyAssessment: proposedSafetyAssessmentForEvidence(evidenceClassification, concernType),
    proposedSafetyAssessmentRationale: safetySignificanceRationaleOverride || assumptions[0] || "Assessment is based on generated hazard text plus referenced architecture/code evidence.",
    safetyConcernType: concernType,
    confidence,
    safetySignificantOverride,
    safetySignificanceRationaleOverride,
    relationshipAudit: relationshipAudit.label,
    usageAudit: usageAudit.label,
    codeEvidence: joinEvidence(codeEvidence),
    mitigationEvidence: joinEvidence(mitigationEvidence) || "No explicit mitigation evidence found in the available row context.",
    assumptions: joinEvidence(assumptions) || "Classification is based on generated hazard text plus referenced architecture/code evidence; full source-body analysis may change this assessment.",
    recommendedVerification: recommendedVerificationFor(concernType, combinedText, { tokenClampEndpoint }),
    recommendedMitigation: recommendedMitigationFor(concernType, combinedText, { tokenClampEndpoint }),
  };
}

export function ensureHazardSummaryEvidenceColumns(generatedSheets = {}, tableRows = []) {
  const tracedSheets = ensureHazardSummaryTraceColumns(generatedSheets, tableRows);
  const summary = tracedSheets?.Summary;
  if (!Array.isArray(summary) || !Array.isArray(summary[0])) return tracedSheets;

  const currentHeaders = summary[0].map((header, index) => String(header || `Column ${index + 1}`));
  const nextHeaders = [...currentHeaders];
  HAZARD_SUMMARY_EVIDENCE_COLUMNS.forEach((column) => {
    if (!nextHeaders.some((header) => header.toLowerCase() === column.toLowerCase())) {
      nextHeaders.push(column);
    }
  });
  const headerIndex = (headerName) =>
    nextHeaders.findIndex((header) => header.toLowerCase() === String(headerName || "").toLowerCase());
  const originalHeaderIndex = (headerName) =>
    currentHeaders.findIndex((header) => header.toLowerCase() === String(headerName || "").toLowerCase());

  const rowsByRef = new Map();
  (Array.isArray(tableRows) ? tableRows : []).forEach((row, index) => {
    rowsByRef.set(String(row.rowRef || index + 1), row);
  });

  const nextRows = summary.slice(1).map((row, rowIndex) => {
    const nextRow = nextHeaders.map((header) => {
      const existingIndex = originalHeaderIndex(header);
      return existingIndex >= 0 ? row?.[existingIndex] ?? "" : "";
    });
    const rowObject = {};
    nextHeaders.forEach((header, index) => {
      rowObject[header] = nextRow[index] ?? "";
    });
    const rowRef = normalizeText(rowObject["Architecture Row Ref"]);
    const sourceRow = rowsByRef.get(rowRef) || tableRows[rowIndex] || {};
    const evidence = evaluateHazardEvidence({ rowObject, sourceRow });

    const hazardIndex = headerIndex("Hazards");
    if (hazardIndex >= 0 && evidence.hazardText) nextRow[hazardIndex] = evidence.hazardText;
    const safetySignificantIndex = headerIndex("Safety Significant");
    if (safetySignificantIndex >= 0 && evidence.safetySignificantOverride) {
      nextRow[safetySignificantIndex] = evidence.safetySignificantOverride;
    }
    const safetyRationaleIndex = headerIndex("Safety Significance Rationale");
    if (safetyRationaleIndex >= 0 && evidence.safetySignificanceRationaleOverride) {
      nextRow[safetyRationaleIndex] = evidence.safetySignificanceRationaleOverride;
    }

    const evidenceValues = {
      "Proposed Safety Assessment": evidence.proposedSafetyAssessment,
      "Proposed Safety Assessment Rationale": evidence.proposedSafetyAssessmentRationale,
      "Evidence Classification": evidence.evidenceClassification,
      "Safety Concern Type": evidence.safetyConcernType,
      Confidence: evidence.confidence,
      "Code Relationship Audit": evidence.relationshipAudit,
      "Repo-Wide Usage Audit": evidence.usageAudit,
      "Code Evidence": evidence.codeEvidence,
      "Mitigation Evidence": evidence.mitigationEvidence,
      Assumptions: evidence.assumptions,
      "Recommended Verification": evidence.recommendedVerification,
      "Recommended Mitigation": evidence.recommendedMitigation,
    };

    Object.entries(evidenceValues).forEach(([column, value]) => {
      const index = headerIndex(column);
      if (index >= 0 && !normalizeText(nextRow[index])) nextRow[index] = value;
    });
    return nextRow;
  });

  return {
    ...tracedSheets,
    Summary: [nextHeaders, ...nextRows],
  };
}

export function normalizeCodeArchitectureHazardRun(raw = {}, context = {}) {
  const now = new Date().toISOString();
  const repoId = raw.repoId || context.repoId || normalizeRepoId(context.repoMeta || {});
  const summaryRows = Array.isArray(raw.summaryRows)
    ? raw.summaryRows
    : summarySheetToHazardSummaryRows(raw.generatedSheets?.Summary || raw.analysisResult?.Summary);
  return {
    ...(raw[WORKING_SET] ? {[WORKING_SET]:raw[WORKING_SET]} : {}),
    id: raw.id || makeCodeArchitectureHazardId(),
    projectId: raw.projectId || context.projectId || "",
    repoId,
    analysisScope: raw.analysisScope || context.repoMeta?.analysisScope || null,
    repoName: raw.repoName || context.repoMeta?.repoName || repoId,
    repoUrl: raw.repoUrl || context.repoMeta?.repoUrl || "",
    repoPath: raw.repoPath || context.repoMeta?.repoPath || "",
    branch: raw.branch || context.repoMeta?.branch || "",
    sourceType: CODE_ARCHITECTURE_HAZARD_SOURCE_TYPE,
    sourceRunId: raw.sourceRunId || raw.id || makeCodeArchitectureHazardId("cba-hazard-run"),
    architectureModelId: raw.architectureModelId || `${repoId || "repo"}:${raw.architectureSnapshotHash || context.architectureSnapshotHash || "architecture"}`,
    architectureSnapshotHash: raw.architectureSnapshotHash || context.architectureSnapshotHash || "",
    analysisAbstraction: raw.analysisAbstraction || "detailed",
    functionalModelSnapshotHash: raw.functionalModelSnapshotHash || "",
    ...(!raw[WORKING_SET] || Object.prototype.hasOwnProperty.call(raw,'architectureRowsSnapshot') ? {architectureRowsSnapshot: Array.isArray(raw.architectureRowsSnapshot) ? raw.architectureRowsSnapshot : []} : {}),
    traceabilityMap: Array.isArray(raw.traceabilityMap) ? raw.traceabilityMap : [],
    hazardEligibilitySummary: raw.hazardEligibilitySummary || context.hazardEligibilitySummary || null,
    excludedArchitectureRows: Array.isArray(raw.excludedArchitectureRows) ? raw.excludedArchitectureRows : [],
    needsReviewArchitectureRows: Array.isArray(raw.needsReviewArchitectureRows) ? raw.needsReviewArchitectureRows : [],
    hazardMethod: raw.hazardMethod || context.hazardMethod || "STPA-Textbook",
    ...(raw.pipelineVersion ? {pipelineVersion:raw.pipelineVersion,runState:raw.runState || "complete",userPreprocessing:raw.userPreprocessing || {},userPreprocessingConflicts:raw.userPreprocessingConflicts || []} : {}),
    ...(!raw.pipelineVersion && raw.userPreprocessing ? {userPreprocessing:raw.userPreprocessing,userPreprocessingConflicts:raw.userPreprocessingConflicts || []} : {}),
    ...(raw.pendingAttempt ? {pendingAttempt:raw.pendingAttempt} : {}),
    ...(raw.postProcessingReview ? {postProcessingReview:raw.postProcessingReview,runState:raw.runState,reviewMessage:raw.reviewMessage || '',reviewRetryAt:raw.reviewRetryAt || 0} : {}),
    ...(raw.runState === 'incomplete' ? {runState:'incomplete',totalAssessments:raw.totalAssessments,validatedAssessments:raw.validatedAssessments,failedAssessments:raw.failedAssessments || [],failureMessage:raw.failureMessage || ''} : {}),
    ...(raw.finalSavePending ? {finalSavePending:true,finalSaveStatus:raw.finalSaveStatus || 'failed',saveFailureMessage:raw.saveFailureMessage || ''} : {}),
    hazardGenerationMode: raw.hazardGenerationMode || context.hazardGenerationMode || raw.fhaGenerationMode || context.fhaGenerationMode || "",
    fhaGenerationMode: raw.fhaGenerationMode || context.fhaGenerationMode || "",
    operationalContext: raw.operationalContext || context.operationalContext || context.repoMeta?.operationalContext || "",
    operationalContexts: normalizeHazardOperationalContexts(
      raw.operationalContexts || context.operationalContexts || [],
    ),
    analysisOperationalContexts: normalizeHazardOperationalContexts(
      raw.analysisOperationalContexts || context.analysisOperationalContexts || raw.operationalContexts || context.operationalContexts || [],
    ),
    selectedOperationalContextId: raw.selectedOperationalContextId || context.selectedOperationalContextId || "all",
    organizationProfileProvenance: raw.organizationProfileProvenance || context.organizationProfileProvenance || null,
    contextSources: raw.contextSources || context.contextSources || context.repoMeta?.contextSources || null,
    applicabilityScreening: raw.applicabilityScreening || null,
    ...(!raw[WORKING_SET] || Object.prototype.hasOwnProperty.call(raw,'narrativeReviewInput') ? {narrativeReviewInput:raw.narrativeReviewInput || null} : {}),
    narrativeReviewContext: raw.narrativeReviewContext || null,
    narrativeReview: raw.narrativeReview || null,
    archivedUserPreprocessing: raw.archivedUserPreprocessing || {},
    retainedUserInputs: raw.retainedUserInputs || {},
    preprocessingIdentitySheet: raw.preprocessingIdentitySheet || null,
    generatedSheets: raw.generatedSheets || raw.analysisResult || {},
    summaryRows,
    reviewStatus: raw.reviewStatus || CODE_ARCHITECTURE_HAZARD_REVIEW_STATUSES.DRAFT_AI_GENERATED,
    createdAt: raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
  };
}

export function isCodeArchitectureHazardAnalysisStale({
  run,
  organizationContext,
  cbaRows,
  operationalContexts,
  selectedOperationalContextId,
}) {
  if (!run) return false;
  if (organizationContext !== undefined) {
    const previous = run.organizationProfileProvenance?.effectiveContextIdentity;
    if (previous ? previous !== organizationProfileContextIdentity(organizationContext)
      : Boolean(organizationContext || run.organizationProfileProvenance?.profileIdentity)) return true;
  }
  if (run.analysisAbstraction === "functional" && (!functionalModelIsReady(cbaRows) || run.functionalModelSnapshotHash !== computeFunctionalModelSnapshotHash(buildFunctionalModelRows(cbaRows)))) return true;
  if (
    run.architectureSnapshotHash
    && run.architectureSnapshotHash !== computeArchitectureSnapshotHash(cbaRows || [])
  ) return true;

  if (operationalContexts !== undefined) {
    const runContexts = normalizeHazardOperationalContexts(run.operationalContexts || []);
    const currentContexts = normalizeHazardOperationalContexts(operationalContexts || []);
    if (JSON.stringify(stableValue(runContexts)) !== JSON.stringify(stableValue(currentContexts))) return true;
  }

  if (selectedOperationalContextId !== undefined) {
    const priorSelection = run.selectedOperationalContextId || "all";
    const currentSelection = selectedOperationalContextId || "all";
    if (priorSelection !== "all" && priorSelection !== currentSelection) return true;
  }
  return false;
}
