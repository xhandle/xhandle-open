import { buildFunctionalModelRows } from '../code-architecture-context/functionalModel';
import React, { useEffect, useState } from "react";
import { ARTIFACT_KINDS, TRACEABILITY_MATRIX_COLUMNS } from "./artifactDefinitions";
import EngineeringArtifactTable from "./EngineeringArtifactTable";
import EngineeringTabActions, { tabActionClass } from './EngineeringTabActions';
import {
  allocatedArchitectureFromRefs,
  allocatedFunctionFromRefs,
  architectureRefFromFunctionalRow,
  architectureRefsLabel,
  cellText,
  compactList,
  loadArtifactRowsAsync,
  resolveArtifactArchitectureRefs,
  indexArtifactCollections,
  sourceFilesFromRefs,
  splitIds,
  storageKeyFor,
} from "./artifactUtils";

const EMPTY_ROWS = [];

function functionalId(row = {}, index = 0) {
  return cellText(row.traceId || row.rowRef || index + 1);
}

function functionalSource(row = {}) {
  return cellText(row.from || row.fromFunction);
}

function functionalAction(row = {}) {
  return cellText(row.action || row.controlAction);
}

function functionalTarget(row = {}) {
  return cellText(row.to || row.toFunction);
}

function functionalFiles(row = {}) {
  return compactList([row.fromFile, row.toFile, row.sourceFiles]);
}

function functionLabel(row = {}, index = 0) {
  const id = functionalId(row, index);
  return id ? `FD-${id}` : `FD-${index + 1}`;
}

function parentMatches(value, id) {
  return splitIds(value).includes(cellText(id));
}

function parentIdsFor(row = {}, parentField = "", targetType = "") {
  const ids = new Set(splitIds(row?.[parentField]));
  if (targetType && Array.isArray(row?.traceLinks)) {
    row.traceLinks.forEach((link) => {
      if (cellText(link?.targetType) === targetType) {
        splitIds(link?.targetId).forEach((id) => ids.add(id));
      }
    });
  }
  return Array.from(ids).filter(Boolean);
}

function buildIssue({ sw, sys }) {
  if (!sw) return "Missing SW Requirement";
  if (!sys) return "Missing System Requirement";
  return "";
}

function buildCompleteness(issue) {
  return issue ? issue : "Complete";
}

function rowForChain({ chainIndex, functionalRow, functionalIndex, architectureRef, sw, sys, artifacts }) {
  const issue = compactList([buildIssue({ sw, sys }), functionalRow?.lineage?.status === "historical" ? "Historical architecture evidence" : ""]);
  const refs = compactRefs([
    sys ? resolveArtifactArchitectureRefs(sys, ARTIFACT_KINDS.SYSTEM, artifacts) : [],
    sw?.sourceArchitectureRefs || [],
    architectureRef ? [architectureRef] : [],
  ]);
  const inheritedFiles = sourceFilesFromRefs(refs);
  return {
    id: `trace-${chainIndex}`,
    functionalRow: functionLabel(functionalRow, functionalIndex),
    functionalTraceId: functionalId(functionalRow, functionalIndex),
    architectureSource: architectureRefsLabel(refs),
    sourceArchitectureRefs: refs,
    sourceFunction: functionalSource(functionalRow),
    controlAction: functionalAction(functionalRow),
    targetFunction: functionalTarget(functionalRow),
    softwareRequirement: cellText(sw?.id),
    systemRequirement: cellText(sys?.id),
    sourceFiles: compactList([functionalFiles(functionalRow), inheritedFiles, sw?.linkedSourceCode]),
    allocatedArchitecture: cellText(sys?.allocatedArchitecture || allocatedArchitectureFromRefs(refs)),
    traceCompleteness: buildCompleteness(issue),
    openIssues: issue,
  };
}

function compactRefs(groups = []) {
  const seen = new Set();
  const refs = [];
  groups.flat().filter(Boolean).forEach((ref) => {
    const key = [
      ref.traceId,
      ref.rowRef,
      ref.rowIndex,
      ref.fromNodeId,
      ref.edgeId,
      ref.toNodeId,
      ref.mode,
    ].map(cellText).join("|");
    if (seen.has(key)) return;
    seen.add(key);
    refs.push(ref);
  });
  return refs;
}

function refsMatchFunctionalRow(refs = [], traceId = "", functionalIndex = 0, functionalRow = {}) {
  return (Array.isArray(refs) ? refs : []).some(ref => {
    if (cellText(ref.traceId)) return cellText(ref.traceId) === cellText(traceId);
    if (functionalRow.lineage) return false;
    return cellText(ref.rowRef) === cellText(functionalRow.rowRef || functionalIndex + 1) || Number(ref.rowIndex) === functionalIndex;
  });
}

function incompleteChain({ chainIndex, swId, systemId, refs, completeness, issue }) {
  return {
    id: `broken-${chainIndex}`,
    softwareRequirement: swId,
    systemRequirement: systemId,
    sourceArchitectureRefs: refs,
    architectureSource: architectureRefsLabel(refs),
    traceCompleteness: completeness,
    openIssues: issue,
  };
}

function mergeTraceGroup(group = [], groupIndex = 0) {
  const refs = compactRefs(group.map((row) => row.sourceArchitectureRefs || []));
  const issues = compactList(group.map((row) => row.openIssues));
  return {
    id: `trace-group-${groupIndex}`,
    functionalRow: compactList(group.map((row) => row.functionalRow)),
    functionalTraceId: compactList(group.map((row) => row.functionalTraceId)),
    architectureSource: architectureRefsLabel(refs),
    sourceArchitectureRefs: refs,
    sourceFunction: compactList(group.map((row) => row.sourceFunction)),
    controlAction: compactList(group.map((row) => row.controlAction)),
    targetFunction: compactList(group.map((row) => row.targetFunction)),
    softwareRequirement: compactList(group.map((row) => row.softwareRequirement)),
    systemRequirement: compactList(group.map((row) => row.systemRequirement)),
    sourceFiles: compactList(group.map((row) => row.sourceFiles)),
    allocatedArchitecture: compactList(group.map((row) => row.allocatedArchitecture)) || allocatedArchitectureFromRefs(refs),
    traceCompleteness: issues ? "Open" : "Complete",
    openIssues: issues,
  };
}

function consolidateTraceRowsByArtifactChain(rows = []) {
  const grouped = new Map();
  const passthrough = [];

  rows.forEach((row) => {
    const key = cellText(row.systemRequirement);
    const canGroup = row.traceCompleteness === "Complete" && key;
    if (!canGroup) {
      passthrough.push(row);
      return;
    }
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  });

  const ordered = [...Array.from(grouped.values(), mergeTraceGroup), ...passthrough];
  ordered.forEach((row, index) => { row.traceChainId = `TRACE-${String(index + 1).padStart(4, "0")}`; });
  return ordered;
}

export function buildTraceabilityRows({ cbaRows, softwareRows = EMPTY_ROWS, systemRows = EMPTY_ROWS }) {
  const artifacts = indexArtifactCollections({ softwareRows, systemRows });
  const links = artifacts.relationshipIndex;
  // Candidate indexes retain original source order. The existing matching
  // predicate remains the authority for legacy/alias semantics.
  const softwareTrace = new Map(), softwareRef = new Map(), softwareRowIndex = new Map();
  const add = (map, key, index) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(index);
  };
  softwareRows.forEach((sw, index) => {
    splitIds(sw.sourceTraceId).forEach(id => add(softwareTrace, id, index));
    (sw.sourceArchitectureRefs || []).forEach(ref => {
      if (cellText(ref.traceId)) add(softwareTrace, cellText(ref.traceId), index);
      else {
        add(softwareRef, cellText(ref.rowRef), index);
        add(softwareRowIndex, Number(ref.rowIndex), index);
      }
    });
  });
  const softwareIds = new Set(softwareRows.map(row => cellText(row.id)));
  const coveredSoftware = new Set();
  const functionalAliases = new Map();
  buildFunctionalModelRows(cbaRows).forEach(model => model.functionalModel.sourceTraceIds.forEach(trace => {
    if (!functionalAliases.has(trace)) functionalAliases.set(trace, new Set());
    functionalAliases.get(trace).add(model.traceId);
  }));
  const rows = [];
  let chainIndex = 0;

  cbaRows.forEach((functionalRow, functionalIndex) => {
    const traceId = functionalId(functionalRow, functionalIndex);
    const architectureRef = architectureRefFromFunctionalRow(functionalRow, functionalIndex, "edge");
    const candidateIds = new Set(softwareTrace.get(traceId) || []);
    (functionalAliases.get(traceId) || []).forEach(alias => (softwareTrace.get(alias) || []).forEach(id => candidateIds.add(id)));
    if (!functionalRow.lineage) {
      (softwareRef.get(cellText(functionalRow.rowRef || functionalIndex + 1)) || []).forEach(id => candidateIds.add(id));
      (softwareRowIndex.get(functionalIndex) || []).forEach(id => candidateIds.add(id));
    }
    const swMatches = [...candidateIds].sort((a, b) => a - b).map(index => softwareRows[index]).filter((sw) =>
      parentMatches(sw.sourceTraceId, traceId) ||
      [...(functionalAliases.get(traceId) || [])].some(alias => parentMatches(sw.sourceTraceId, alias)
        || (sw.sourceArchitectureRefs || []).some(ref => ref.traceId === alias)) ||
      refsMatchFunctionalRow(sw.sourceArchitectureRefs || [], traceId, functionalIndex, functionalRow)
    );
    const swList = swMatches.length ? swMatches : [null];

    swList.forEach((sw) => {
      if (sw) coveredSoftware.add(cellText(sw.id));
      const sysMatches = sw
        ? (links.systems.get(cellText(sw.id)) || [])
        : [];
      const sysList = sysMatches.length ? sysMatches : [null];

      sysList.forEach((sys) => {
        rows.push(rowForChain({ chainIndex: chainIndex++, functionalRow, functionalIndex, architectureRef, sw, sys, artifacts }));
      });
    });
  });

  softwareRows.forEach(sw => {
    const swId = cellText(sw.id);
    if (coveredSoftware.has(swId)) return;
    const systems = links.systems.get(swId) || [];
    (systems.length ? systems : [null]).forEach(sys => {
      rows.push(incompleteChain({
        chainIndex: chainIndex++, swId, systemId: cellText(sys?.id),
        refs: sw.sourceArchitectureRefs || [],
        completeness: "Missing Functional Source Trace",
        issue: `Software Requirement ${swId} is missing unambiguous retained architecture evidence.`,
      }));
    });
  });
  systemRows.forEach(sys => {
    const systemId = cellText(sys.id);
    const childIds = parentIdsFor(sys, "parentSwRequirement", "software-requirement");
    const missing = childIds.length ? childIds.filter(id => !softwareIds.has(id)) : [""];
    if (!missing.length) return;
    const refs = resolveArtifactArchitectureRefs(sys, ARTIFACT_KINDS.SYSTEM, artifacts);
    missing.forEach(swId => {
      rows.push(incompleteChain({
        chainIndex: chainIndex++, swId, systemId, refs,
        completeness: swId ? "Broken Child Software Requirement Link" : "Missing Child Software Requirement",
        issue: swId
          ? `System Requirement ${systemId} references a missing child software requirement, ${swId}.`
          : `System Requirement ${systemId} has no linked child software requirement.`,
      }));
    });
  });

  rows.forEach((row) => {
    if (row.traceCompleteness === "Complete" && !row.architectureSource) {
      row.traceCompleteness = "Missing Functional Source Trace";
      row.openIssues = "Artifact chain exists, but no architecture source reference could be resolved.";
    }
    if (!row.allocatedArchitecture && row.sourceArchitectureRefs?.length) {
      row.allocatedArchitecture = allocatedArchitectureFromRefs(row.sourceArchitectureRefs);
    }
    if (!row.sourceFunction && row.sourceArchitectureRefs?.length) {
      row.sourceFunction = allocatedFunctionFromRefs(row.sourceArchitectureRefs);
    }
  });

  return consolidateTraceRowsByArtifactChain(rows);
}

export default function TraceabilityMatrixPanel({
  cbaRows = EMPTY_ROWS,
  project,
  repo,
  onOpenTrace,
  initialArtifacts = null,
  actionsTarget,
}) {
  const projectId = project?.id || "no-project";
  const repoId = repo?.id || repo?.repoId || repo?.repoName || "no-repo";
  const scope = JSON.stringify([projectId, repoId]);
  const [artifactScope, setArtifactScope] = useState(initialArtifacts ? scope : null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [loadState, setLoadState] = useState({ progress: 0, loading: !initialArtifacts, error: null });
  const [artifacts, setArtifacts] = useState(initialArtifacts || {
    softwareRows: [],
    systemRows: [],
  });

  useEffect(() => {
    if (initialArtifacts) {
      setLoadState({ progress: 100, loading: false, error: null });
      setArtifacts(initialArtifacts);
      setArtifactScope(scope);
      return undefined;
    }
    let cancelled = false;
    let completed = 0;
    let failed = false;
    setLoadState({ progress: 0, loading: true, error: null });
    const track = (request) => request.then(value => {
      completed += 1;
      if (!cancelled && !failed) setLoadState({ progress: completed * 50, loading: true, error: null });
      return value;
    });
    Promise.all([
      loadArtifactRowsAsync(ARTIFACT_KINDS.SOFTWARE, projectId, repoId),
      loadArtifactRowsAsync(ARTIFACT_KINDS.SYSTEM, projectId, repoId),
    ].map(track)).then(([softwareRows, systemRows]) => {
      if (cancelled) return;
      setLoadState({ progress: 100, loading: false, error: null });
      setArtifactScope(scope);
      setArtifacts({
        softwareRows: Array.isArray(softwareRows) ? softwareRows : [],
        systemRows: Array.isArray(systemRows) ? systemRows : [],
      });
    }).catch(error => {
      failed = true;
      if (!cancelled) setLoadState({ progress: 0, loading: false, error: error.message || "Unable to load traceability data." });
    });
    return () => {
      cancelled = true;
    };
  }, [initialArtifacts, projectId, refreshToken, repoId, scope]);

  useEffect(() => {
    const onChanged = event => {
      if (event.detail?.projectId !== projectId || event.detail?.repoId !== repoId) return;
      if (event.detail.kind && ![ARTIFACT_KINDS.SOFTWARE, ARTIFACT_KINDS.SYSTEM].includes(event.detail.kind)) return;
      setRefreshToken((value) => value + 1);
    };
    window.addEventListener("xhandle:code-architecture-assurance:changed", onChanged);
    return () => window.removeEventListener("xhandle:code-architecture-assurance:changed", onChanged);
  }, [projectId, repoId]);

  const [built, setBuilt] = useState(null);
  useEffect(() => {
    if (loadState.loading || loadState.error || artifactScope !== scope) return undefined;
    let cancelled = false;
    // Let the working indicator paint before synchronous chain construction.
    const timer = setTimeout(() => {
      try {
        const rows = buildTraceabilityRows({ cbaRows, ...artifacts });
        if (!cancelled) setBuilt({ artifacts, cbaRows, projectId, repoId, rows });
      } catch (error) {
        if (!cancelled) setLoadState({ progress: 0, loading: false, error: error.message || "Unable to prepare traceability." });
      }
    }, 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [artifacts, cbaRows, projectId, repoId, loadState.loading, loadState.error, artifactScope, scope]);
  const ready = built?.artifacts === artifacts && built?.cbaRows === cbaRows && built?.projectId === projectId && built?.repoId === repoId;
  const hasBuilt = built?.projectId === projectId && built?.repoId === repoId;
  const rows = hasBuilt ? built.rows : EMPTY_ROWS;

  return (
    <section aria-label="Traceability Matrix" className="flex h-full min-h-0 flex-col gap-1.5">
      <EngineeringTabActions target={actionsTarget} label="Traceability Matrix actions">
        <button type="button" onClick={() => setRefreshToken((value) => value + 1)} className={tabActionClass}>
          Refresh Traceability
        </button>
      </EngineeringTabActions>
      {loadState.error && <div role="alert">{loadState.error} <button onClick={() => setRefreshToken(value => value + 1)}>Retry loading</button></div>}
      <EngineeringArtifactTable
        compact
        key={scope}
        loading={!loadState.error && (loadState.loading || !ready)}
        loadingLabel="Loading traceability matrix"
        preparationLabel="Loading traceability matrix"
        loadingError={loadState.error}
        copyLabel="Copy traceability matrix table"
        rows={rows}
        columns={TRACEABILITY_MATRIX_COLUMNS}
        storageKey={storageKeyFor("traceability-matrix", projectId, repoId)}
        onOpenTrace={onOpenTrace}
        emptyMessage="No traceability rows are available yet."
        noMatchMessage="No traceability rows match the active column filters."
        showActions={false}
        showReview={false}
        readOnly
      />
    </section>
  );
}
