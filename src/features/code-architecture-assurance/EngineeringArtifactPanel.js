import BoundedEngineeringArtifactPanel from './BoundedEngineeringArtifactPanel';
import {latestBoundedArtifact,deriveBoundedSoftwareRequirements,BOUNDED_ARTIFACT_CHANGED} from './boundedSoftwareRequirements';
import { withDiagnosticOperation, withDiagnosticSync } from '../../lib/diagnosticOperations';
import { createRequirementCheckpoint } from '../code-architecture-transfer/requirementCheckpoint';
import { readArtifactRowsWithRecovery, STORAGE_RECOVERY_MESSAGE } from './artifactReadRecovery';
import { resolveSoftwareHazardSource } from './softwareHazardSource';
import { softwareRequirementSource } from './softwareRequirementSource';
import { artifactDerivationScope, getArtifactDerivationJob, subscribeArtifactDerivations, runArtifactDerivation } from './artifactDerivationJobs';
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ARTIFACT_DEFINITIONS, ARTIFACT_KINDS } from "./artifactDefinitions";
import { DERIVE_BY_KIND } from "./artifactAI";
import EngineeringArtifactTable from "./EngineeringArtifactTable";
import { useArtifactReview } from "./useArtifactReview";
import { useActivityCenter } from "../../components/activity/ActivityCenter";
import {
  beginArtifactStorageWork,
  cellText,
  resolveArtifactArchitectureRefs,
  createFunctionalRowLookup,
  indexArtifactCollections,
  createBaseArtifactRow,
  downstreamDesignElementIds,
  downstreamSubsystemRequirementIds,
  ensureArtifactStorageReady,
  getUnsavedArtifactRows,
  loadArtifactRows,
  makeId,
  saveArtifactRowsAsync,
  storageKeyFor,
} from "./artifactUtils";

function columnsForKind(kind, columns) {
  return columns.map((column) => {
    if (kind === ARTIFACT_KINDS.SYSTEM && column.key === "linkedSubsystemRequirement") {
      return {
        ...column,
        readOnly: true,
        linkType: "subsystem-requirement",
        getValue: (row, context) => downstreamSubsystemRequirementIds(row, context),
      };
    }
    if (kind === ARTIFACT_KINDS.SYSTEM && column.key === "linkedDesignElement") {
      return {
        ...column,
        readOnly: true,
        linkType: "design-element",
        getValue: (row, context) => downstreamDesignElementIds(row, ARTIFACT_KINDS.SYSTEM, context),
      };
    }
    if (kind === ARTIFACT_KINDS.SUBSYSTEM && column.key === "linkedDesignElement") {
      return {
        ...column,
        readOnly: true,
        linkType: "design-element",
        getValue: (row, context) => downstreamDesignElementIds(row, ARTIFACT_KINDS.SUBSYSTEM, context),
      };
    }
    return column;
  });
}

const DOWNSTREAM_ARTIFACT_KINDS = {
  [ARTIFACT_KINDS.SOFTWARE]: [
    ARTIFACT_KINDS.SYSTEM,
    ARTIFACT_KINDS.SUBSYSTEM,
    ARTIFACT_KINDS.DESIGN,
  ],
  [ARTIFACT_KINDS.SYSTEM]: [
    ARTIFACT_KINDS.SUBSYSTEM,
    ARTIFACT_KINDS.DESIGN,
  ],
  [ARTIFACT_KINDS.SUBSYSTEM]: [
    ARTIFACT_KINDS.DESIGN,
  ],
  [ARTIFACT_KINDS.DESIGN]: [],
};

async function clearDownstreamArtifacts(kind, projectId, repoId) {
  const downstreamKinds = DOWNSTREAM_ARTIFACT_KINDS[kind] || [];
  await Promise.all(downstreamKinds.map((downstreamKind) =>
    saveArtifactRowsAsync(downstreamKind, projectId, repoId, [])
  ));
}

function rowsMatchingKind(rows = [], kind = "") {
  const prefix = ARTIFACT_DEFINITIONS[kind]?.idPrefix;
  if (!prefix) return Array.isArray(rows) ? rows : [];
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const id = cellText(row?.id);
    return !id || new RegExp(`^${prefix}-`, "i").test(id);
  });
}

function mergeGeneratedRows(nextRows, existingRows, kind) {
  const byTrace = new Map();
  const internalPrefix = ARTIFACT_DEFINITIONS[kind]?.internalPrefix || "artifact";
  const keyFor = (value) => {
    const text = cellText(value);
    return text ? text : "";
  };
  const rowKeys = (row = {}) => {
    const keys = kind === ARTIFACT_KINDS.SOFTWARE
      ? [row.id, row.hazardSummaryRef]
      : [
      row.id,
      row.sourceTraceId,
      row.parentSwRequirement,
      row.parentSystemRequirement,
      row.parentRequirement,
    ];
    return keys.map(keyFor).filter(Boolean);
  };
  existingRows.forEach((row) => {
    rowKeys(row).forEach((key) => {
      if (!byTrace.has(key)) byTrace.set(key, row);
    });
  });
  const usedRowIdentities = new Set();
  const matchedExistingKeys = new Set();
  return nextRows.map((row) => {
    const keys = rowKeys(row);
    const existingKey = keys.find((key) => byTrace.has(key) && !matchedExistingKeys.has(key));
    const existing = existingKey ? byTrace.get(existingKey) : null;
    if (existingKey) {
      rowKeys(existing).forEach((key) => matchedExistingKeys.add(key));
    }
    if (!existing) {
      const rowIdentity = cellText(row.internalId || row.id);
      const internalId = !rowIdentity || usedRowIdentities.has(rowIdentity)
        ? makeId(internalPrefix)
        : row.internalId;
      usedRowIdentities.add(cellText(internalId || row.id));
      return { ...row, internalId };
    }
    const merged = { ...row };
    Object.entries(existing).forEach(([key, value]) => {
      if (!cellText(merged[key]) && cellText(value)) merged[key] = value;
    });
    const existingIdentity = cellText(existing.internalId || existing.id);
    const rowIdentity = cellText(row.internalId || row.id);
    const internalId = existingIdentity && !usedRowIdentities.has(existingIdentity)
      ? existing.internalId
      : (rowIdentity && !usedRowIdentities.has(rowIdentity) ? row.internalId : makeId(internalPrefix));
    usedRowIdentities.add(cellText(internalId || row.id || existing.id));
    return {
      ...merged,
      id: row.id || existing.id,
      internalId,
      traceLinks: Array.isArray(row.traceLinks) && row.traceLinks.length ? row.traceLinks : existing.traceLinks,
      sourceArchitectureRefs: Array.isArray(row.sourceArchitectureRefs) && row.sourceArchitectureRefs.length
        ? row.sourceArchitectureRefs
        : existing.sourceArchitectureRefs,
      source: row.source || existing.source || merged.source,
      updatedAt: existing.updatedAt || row.updatedAt,
    };
  });
}

function softwareDerivationSummary(rows = []) {
  const functionalCount = rows.filter((row) =>
    row?.source === "functional-derived" ||
    row?.source === "ai-generated"
  ).length;
  const fallbackCount = rows.filter((row) =>
    row?.source === "functional-derived-fallback" ||
    row?.source === "code-derived-fallback"
  ).length;
  const hazardCount = rows.filter((row) => row?.source === "hazard-derived").length;
  const parts = [];
  if (functionalCount) {
    parts.push(`${functionalCount} from functional decomposition`);
  }
  if (fallbackCount) {
    parts.push(`${fallbackCount} functional fallback`);
  }
  if (hazardCount) {
    parts.push(`${hazardCount} from hazard analysis`);
  }
  return parts.length ? ` (${parts.join("; ")})` : "";
}

export default function EngineeringArtifactPanel(props){
 const projectId=props.project?.id,repoId=props.repo?.id||props.repo?.repoId||props.repo?.repoName;
 const [saved,setSaved]=useState(null),[discoveryError,setDiscoveryError]=useState(null),[discoveryAttempt,setDiscoveryAttempt]=useState(0);
 useEffect(()=>{let active=true;const read=()=>latestBoundedArtifact(props.kind,projectId,repoId).then(run=>{if(active){setSaved(run);setDiscoveryError(null);}}).catch(error=>{if(active)setDiscoveryError(error.message);});read();window.addEventListener(BOUNDED_ARTIFACT_CHANGED,read);window.addEventListener('xhandle:code-architecture-assurance:changed',read);return()=>{active=false;window.removeEventListener(BOUNDED_ARTIFACT_CHANGED,read);window.removeEventListener('xhandle:code-architecture-assurance:changed',read);};},[props.kind,projectId,repoId,discoveryAttempt]);
 if(discoveryError)return <div role="alert">Saved requirements could not be opened: {discoveryError}<button onClick={()=>setDiscoveryAttempt(value=>value+1)}>Retry saved requirements</button></div>;
 if(saved && saved.metadata.kind===props.kind && saved.metadata.projectId===projectId && saved.metadata.repoId===repoId)return <BoundedEngineeringArtifactPanel {...props} saved={saved}/>;
 return <LegacyEngineeringArtifactPanel {...props}/>;
}
function LegacyEngineeringArtifactPanel({
  kind,
  cbaRows = [],
  project,
  repo,
  sourceRows = [],
  focusTarget,
  onFocusResolved,
  onOpenTrace,
  hazardAnalysis = null,
  organizationContext,
  reviewMode = false,
  initialRows = null,
  initialArtifactCollections = null,
  onCollaboratorSelectionChange,
  collaboratorSelection,
}) {
  const definition = ARTIFACT_DEFINITIONS[kind];
  const projectId = project?.id || "no-project";
  const repoId = repo?.id || repo?.repoId || repo?.repoName || "no-repo";
  const storageKey = useMemo(() => storageKeyFor(kind, projectId, repoId), [kind, projectId, repoId]);
  const rowsRevision = useRef(0);
  const persistedRows = useRef(null);
  const activeStorageKey = useRef(storageKey);
  activeStorageKey.current = storageKey;
  const [rows, setRowsState] = useState(() => Array.isArray(initialRows) ? initialRows : loadArtifactRows(kind, projectId, repoId));
  const setRows = React.useCallback((update) => {
    rowsRevision.current += 1;
    setRowsState(update);
  }, []);
  const [loadedStorageKey, setLoadedStorageKey] = useState(storageKey);
  const [parentSourceRows, setParentSourceRows] = useState(sourceRows);
  const [sourceSnapshot, setSourceSnapshot] = useState(sourceRows);
  const [hasLoadedRows, setHasLoadedRows] = useState(false);
  const [loadingRows, setLoadingRows] = useState(!Array.isArray(initialRows));
  const [localBusy, setIsDeriving] = useState(false);
  const derivationScope = artifactDerivationScope(projectId, repoId);
  const derivationJob = React.useSyncExternalStore(subscribeArtifactDerivations,
    React.useCallback(() => getArtifactDerivationJob(derivationScope), [derivationScope]));
  const isDeriving = localBusy || derivationJob.running;
  const [reuseDerivationWork, setReuseDerivationWork] = useState(true);
  const [deriveMessage, setDeriveMessage] = useState("");
  useEffect(() => {
    if (derivationJob.message) setDeriveMessage(derivationJob.message);
  }, [derivationJob]);
  const [readErrors, setReadErrors] = useState({});
  const [readAttempt, setReadAttempt] = useState(0);
  const readScope = useRef(null);
  const parentScope = useRef(null);
  const collectionsScope = useRef(null);
  const { startActivity, updateActivity, finishActivity } = useActivityCenter();
  const [artifactCollections, setArtifactCollections] = useState(() => initialArtifactCollections || ({
    softwareRows: kind === ARTIFACT_KINDS.SOFTWARE ? [] : loadArtifactRows(ARTIFACT_KINDS.SOFTWARE, projectId, repoId),
    systemRows: kind === ARTIFACT_KINDS.SYSTEM ? [] : loadArtifactRows(ARTIFACT_KINDS.SYSTEM, projectId, repoId),
    subsystemRows: kind === ARTIFACT_KINDS.SUBSYSTEM ? [] : loadArtifactRows(ARTIFACT_KINDS.SUBSYSTEM, projectId, repoId),
    designRows: kind === ARTIFACT_KINDS.DESIGN ? [] : loadArtifactRows(ARTIFACT_KINDS.DESIGN, projectId, repoId),
  }));
  const softwareSource = useMemo(() => kind === ARTIFACT_KINDS.SOFTWARE ? softwareRequirementSource(cbaRows) : { rows: [] }, [cbaRows, kind]);
  const currentSourceRows = kind === ARTIFACT_KINDS.SOFTWARE ? softwareSource.rows : parentSourceRows;
  const sourceRowsSignature = useMemo(() => {
    const list = Array.isArray(sourceRows) ? sourceRows : [];
    return `${list.length}:${list[0]?.id || ""}:${list[list.length - 1]?.id || ""}`;
  }, [sourceRows]);
  const artifactContext = useMemo(() => {
    const softwareRows = kind === ARTIFACT_KINDS.SOFTWARE ? rows : artifactCollections.softwareRows;
    const systemRows = kind === ARTIFACT_KINDS.SYSTEM ? rows : artifactCollections.systemRows;
    const subsystemRows = kind === ARTIFACT_KINDS.SUBSYSTEM ? rows : artifactCollections.subsystemRows;
    const designRows = kind === ARTIFACT_KINDS.DESIGN ? rows : artifactCollections.designRows;
    return indexArtifactCollections({
      kind,
      softwareRows,
      systemRows,
      subsystemRows,
      designRows,
      softwareRequirements: softwareRows,
      systemRequirements: systemRows,
      subsystemRequirements: subsystemRows,
      designElements: designRows,
    });
  }, [artifactCollections, kind, rows]);
  const displayColumns = useMemo(
    () => columnsForKind(kind, definition.columns),
    [definition.columns, kind]
  );

  useEffect(() => {
    if (Array.isArray(initialRows)) {
      setLoadingRows(false);
      const loaded = rowsMatchingKind(initialRows, kind);
      persistedRows.current = { key: storageKey, rows: loaded };
      setRows(loaded);
      setLoadedStorageKey(storageKey);
      setHasLoadedRows(true);
      return undefined;
    }
    let cancelled = false;
    const readController = new AbortController();
    setLoadingRows(true);
    if (readScope.current !== storageKey) {
      readScope.current = storageKey;
      setHasLoadedRows(false);
      setRows(rowsMatchingKind(loadArtifactRows(kind, projectId, repoId), kind));
      setDeriveMessage("");
      setIsDeriving(false);
    }
    setReadErrors({});
    const revision = rowsRevision.current;
    readArtifactRowsWithRecovery(kind, projectId, repoId, {
      signal: readController.signal,
      onRetry: () => { if (!cancelled) setReadErrors(previous => ({ ...previous, rows: STORAGE_RECOVERY_MESSAGE })); },
    }).then((loadedRows) => {
      if (cancelled) return;
      setLoadingRows(false);
      setReadErrors(previous => ({ ...previous, rows: null }));
      if (revision === rowsRevision.current) {
        const loaded = rowsMatchingKind(loadedRows, kind);
        persistedRows.current = { key: storageKey, rows: loaded };
        setRows(loaded);
      }
      setLoadedStorageKey(storageKey);
      setHasLoadedRows(true);
    }).catch((error) => {
      if (!cancelled) {
        setLoadingRows(false);
        // A failed load is not an empty editable dataset to autosave.
        setReadErrors(previous => ({ ...previous, rows: error?.message || "Saved requirements could not be loaded." }));
      }
    });
    return () => {
      cancelled = true;
      readController.abort();
    };
  }, [initialRows, kind, projectId, repoId, storageKey, setRows, readAttempt]);

  useEffect(() => {
    if (initialArtifactCollections) {
      setArtifactCollections(initialArtifactCollections);
      return undefined;
    }
    let cancelled = false;
    const readController = new AbortController();
    if (collectionsScope.current !== storageKey) {
      collectionsScope.current = storageKey;
      setArtifactCollections({ softwareRows: [], systemRows: [], subsystemRows: [], designRows: [] });
    }
    let collectionRequest = 0;
    let collectionController;
    let eventReadController;
    async function loadArtifactCollections() {
      const request = ++collectionRequest;
      collectionController?.abort();
      const controller = new AbortController();
      collectionController = controller;
      let loadedCollections;
      try {
        loadedCollections = await Promise.all([
          ['softwareRows', ARTIFACT_KINDS.SOFTWARE],
          ['systemRows', ARTIFACT_KINDS.SYSTEM],
          ['subsystemRows', ARTIFACT_KINDS.SUBSYSTEM],
          ['designRows', ARTIFACT_KINDS.DESIGN],
        ].map(async ([field, artifactKind]) => {
          // The active collection is already loaded by the main rows effect and
          // supplied to artifactContext. Reading it again retains a second copy.
          if (artifactKind === kind) return [];
          const loaded = await readArtifactRowsWithRecovery(artifactKind, projectId, repoId, {
            signal: controller.signal,
            onRetry: () => {
              if (!cancelled && request === collectionRequest) setReadErrors(previous => ({ ...previous, links: STORAGE_RECOVERY_MESSAGE }));
            },
          });
          if (!cancelled && request === collectionRequest) {
            setArtifactCollections(previous => ({ ...previous, [field]: loaded }));
          }
          return loaded;
        }));
      } catch (error) {
        if (!cancelled && request === collectionRequest) {
          setReadErrors(previous => ({ ...previous, links: error?.message || "Linked requirements could not be loaded." }));
        }
        return;
      }
      const [softwareRows, systemRows, subsystemRows, designRows] = loadedCollections;
      if (cancelled || request !== collectionRequest) return;
      setReadErrors(previous => ({ ...previous, links: null }));
      setArtifactCollections({
        softwareRows: Array.isArray(softwareRows) ? softwareRows : [],
        systemRows: Array.isArray(systemRows) ? systemRows : [],
        subsystemRows: Array.isArray(subsystemRows) ? subsystemRows : [],
        designRows: Array.isArray(designRows) ? designRows : [],
      });
    }
    const reportCollectionError = error => {
      if (!cancelled) setReadErrors(previous => ({ ...previous, links: error?.message || "Linked requirements could not be loaded." }));
    };
    loadArtifactCollections().catch(reportCollectionError);
    const onChanged = (event) => {
      const detail = event?.detail || {};
      if (detail.projectId !== projectId || detail.repoId !== repoId) return;
      loadArtifactCollections().catch(reportCollectionError);
      if (detail.kind === definition.sourceKind) setReadAttempt(value => value + 1);
      if (
        detail.kind === kind &&
        detail.projectId === projectId &&
        detail.repoId === repoId
      ) {
        const revision = rowsRevision.current;
        eventReadController?.abort();
        const controller = new AbortController();
        eventReadController = controller;
        readArtifactRowsWithRecovery(kind, projectId, repoId, {
          signal: controller.signal,
          onRetry: () => { if (!cancelled && !controller.signal.aborted) setReadErrors(previous => ({ ...previous, rows: STORAGE_RECOVERY_MESSAGE })); },
        }).then((loadedRows) => {
          if (cancelled || controller.signal.aborted || revision !== rowsRevision.current) return;
          const loaded = rowsMatchingKind(loadedRows, kind);
          persistedRows.current = { key: storageKey, rows: loaded };
          setRows(loaded);
          setHasLoadedRows(true);
          setReadErrors(previous => ({ ...previous, rows: null }));
        }).catch((error) => {
          if (!cancelled && !controller.signal.aborted) setReadErrors(previous => ({ ...previous, rows: error?.message || "Saved requirements could not be reloaded." }));
        });
      }
    };
    window.addEventListener("xhandle:code-architecture-assurance:changed", onChanged);
    return () => {
      cancelled = true;
      readController.abort();
      collectionController?.abort();
      eventReadController?.abort();
      window.removeEventListener("xhandle:code-architecture-assurance:changed", onChanged);
    };
  }, [initialArtifactCollections, kind, projectId, repoId, storageKey, setRows, readAttempt, definition.sourceKind]);

  useEffect(() => {
    if (kind === ARTIFACT_KINDS.SOFTWARE) {
      setParentSourceRows(cbaRows);
      return undefined;
    }

    const sourceKind = definition.sourceKind;
    if (!sourceKind) {
      setParentSourceRows(sourceRows);
      return undefined;
    }

    let cancelled = false;
    const readController = new AbortController();
    if (parentScope.current !== storageKey) {
      parentScope.current = storageKey;
      setParentSourceRows(Array.isArray(sourceRows) ? sourceRows : []);
    } else if (Array.isArray(sourceRows) && sourceRows.length) {
      setParentSourceRows(sourceRows);
    }
    setParentSourceRows([]);
    readArtifactRowsWithRecovery(sourceKind, projectId, repoId, {
      signal: readController.signal,
      onRetry: () => { if (!cancelled) setReadErrors(previous => ({ ...previous, source: STORAGE_RECOVERY_MESSAGE })); },
    }).then((loadedRows) => {
      if (!cancelled && Array.isArray(loadedRows)) {
        setParentSourceRows(loadedRows);
        setReadErrors(previous => ({ ...previous, source: null }));
      }
    }).catch(error => {
      if (!cancelled) setReadErrors(previous => ({ ...previous, source: error?.message || "Source requirements could not be loaded." }));
    });
    return () => {
      cancelled = true;
      readController.abort();
    };
  }, [cbaRows, definition.sourceKind, kind, projectId, repoId, sourceRowsSignature, storageKey, readAttempt]);

  useEffect(() => {
    setSourceSnapshot(currentSourceRows);
  }, [currentSourceRows]);

  useEffect(() => {
    if (reviewMode) return undefined;
    if (!hasLoadedRows || loadedStorageKey !== storageKey) return undefined;
    // Loading saved rows is not an edit. Otherwise save -> changed event ->
    // reload -> autosave loops can race generation and overwrite its results.
    if (persistedRows.current?.key === storageKey && persistedRows.current.rows === rows) return undefined;
    const timeout = setTimeout(() => {
      persistedRows.current = { key: storageKey, rows };
      saveArtifactRowsAsync(kind, projectId, repoId, rows).catch((error) => {
        if (activeStorageKey.current === storageKey) setDeriveMessage(error?.message || "Requirements could not be saved.");
      });
    }, 250);
    return () => clearTimeout(timeout);
  }, [hasLoadedRows, kind, loadedStorageKey, projectId, repoId, rows, storageKey, reviewMode]);

  const {
    reviewItems,
    reviewByRow,
    reviewDrawerOptions,
  } = useArtifactReview({
    rows,
    columns: displayColumns,
    definition,
    projectId,
    repoId,
    setRows,
    enabled: !reviewMode,
  });

  useEffect(() => {
    const prepare = event => {
      if (event.detail?.projectId !== projectId || reviewMode || !hasLoadedRows || loadedStorageKey !== storageKey) return;
      if (persistedRows.current?.key === storageKey && persistedRows.current.rows === rows) return;
      event.detail.tasks.push(saveArtifactRowsAsync(kind, projectId, repoId, rows).then(() => {
        persistedRows.current = {key: storageKey, rows};
      }));
    };
    window.addEventListener('xhandle:prepare-project-export', prepare);
    return () => window.removeEventListener('xhandle:prepare-project-export', prepare);
  }, [projectId, repoId, kind, rows, reviewMode, hasLoadedRows, loadedStorageKey, storageKey]);

  const deriveRows = React.useCallback(() => runArtifactDerivation(derivationScope, async publishProgress => {
    const derive = DERIVE_BY_KIND[kind];
    if (!derive) return;
    let source = currentSourceRows;
    const activityId = `code-architecture-assurance:${kind}:${projectId}:${repoId}`;
    const sourceTotal = Array.isArray(source) ? source.length : 0;
    setSourceSnapshot(source);
    setIsDeriving(true);
    const initialMessage = kind === ARTIFACT_KINDS.SOFTWARE
      ? "Deriving software requirements from functional decomposition, then importing hazard-analysis requirements..."
      : `Deriving ${definition.title.toLowerCase()} with AI...`;
    setDeriveMessage(initialMessage);
    publishProgress(initialMessage);
    startActivity(activityId, {
      title: definition.title,
      project: { workspace: 'code-architecture', id: projectId, name: project?.name || 'Code architecture' },
      step: 0,
      total: sourceTotal,
      message: initialMessage,
    });
    const onProgress = (progress = {}) => {
      const total = Number(progress.total) || sourceTotal || 0;
      const completed = Math.min(total, Math.max(0, Number(progress.completed) || 0));
      const message = progress.message || progress.phase || initialMessage;
      updateActivity(activityId, {
        step: completed,
        total,
        message,
      });
      setDeriveMessage(message);
      publishProgress(message);
    };
    let finishStorageWork;
    try {
      finishStorageWork=beginArtifactStorageWork(projectId,repoId);
      await withDiagnosticOperation('requirements.storage-ready', {sourceRows:sourceTotal}, () => ensureArtifactStorageReady());
      if (kind !== ARTIFACT_KINDS.SOFTWARE && definition.sourceKind) {
        source = await readArtifactRowsWithRecovery(definition.sourceKind, projectId, repoId);
      }
      onProgress.requestCheckpoint = createRequirementCheckpoint(projectId, repoId, kind, {reuse: reuseDerivationWork});
      const args = {
        projectName: project?.name || "",
        repoName: repo?.repoName || repo?.repoId || "",
        onProgress,
      };
      let generated = [];
      if (kind === ARTIFACT_KINDS.SOFTWARE) {
        const savedHazardAnalysis = await withDiagnosticOperation('requirements.hazard-source', {sourceRows:sourceTotal}, () => resolveSoftwareHazardSource({ projectId, repo, current: hazardAnalysis, cbaRows, organizationContext }));
        if (savedHazardAnalysis) onProgress({ message: `Using the latest ${savedHazardAnalysis.hazardMethod || "hazard"} analysis for safety requirements.` });
        if(savedHazardAnalysis?.__xhandlePagedHazard?.kind==='ordinal'){
          const bounded=await deriveBoundedSoftwareRequirements({...args,projectId,repoId,cbaRows:source,hazardAnalysis:savedHazardAnalysis,legacyRows:rows});
          await clearDownstreamArtifacts(kind,projectId,repoId);
          const message=`${bounded.committed} software requirements saved for paged review.`;publishProgress(message);finishActivity(activityId,'success',message);return;
        }
        generated = await withDiagnosticOperation('requirements.derive-software', {sourceRows:sourceTotal}, () => derive({ ...args, cbaRows: source, hazardAnalysis: savedHazardAnalysis }));
      } else if (kind === ARTIFACT_KINDS.SYSTEM) {
        generated = await withDiagnosticOperation('requirements.derive-system', {sourceRows:sourceTotal}, () => derive({ ...args, softwareRequirements: source }));
      } else if (kind === ARTIFACT_KINDS.SUBSYSTEM) {
        generated = await withDiagnosticOperation('requirements.derive-subsystem', {sourceRows:sourceTotal}, () => derive({ ...args, systemRequirements: source }));
      } else {
        generated = await withDiagnosticOperation('requirements.derive-design', {sourceRows:sourceTotal}, () => derive({ ...args, subsystemRequirements: source }));
      }
      if (!Array.isArray(generated) || !generated.length) {
        throw new Error(`No ${definition.title.toLowerCase()} were generated. Existing results were preserved.`);
      }
      const mergedRows = withDiagnosticSync('requirements.merge', {sourceRows:sourceTotal,resultRows:generated.length}, () => mergeGeneratedRows(generated, rows, kind));
      if (activeStorageKey.current === storageKey) {
        persistedRows.current = { key: storageKey, rows: mergedRows };
        setRows(mergedRows);
        setHasLoadedRows(true);
      }
      await withDiagnosticOperation('requirements.save', {resultRows:mergedRows.length}, () => saveArtifactRowsAsync(kind, projectId, repoId, mergedRows));
      await withDiagnosticOperation('requirements.clear-downstream', {resultRows:mergedRows.length}, () => clearDownstreamArtifacts(kind, projectId, repoId));
      const sourceSummary = kind === ARTIFACT_KINDS.SOFTWARE ? softwareDerivationSummary(generated) : "";
      const report = generated.derivationReport;
      const incomplete = report && (report.fallbackRows || report.failedBatches || report.partialRows);
      const warning = incomplete ? ` AI derivation is incomplete. ${report.fallbackRows || 0} rows are fallback drafts, not completed AI requirements. ${report.failures?.[0] || "Some AI passes did not complete normally."}` : "";
      const importSummary = report && kind === ARTIFACT_KINDS.SOFTWARE ? ` Hazard import: ${report.importedSafetyRows} imported, ${report.excludedSafetyRows} excluded by safety significance, ${report.missingRequirementRows} missing requirement text.${report.hazardRows ? "" : " No hazard summary rows were available."}` : "";
      const doneMessage = `${generated.length} ${definition.title.toLowerCase()} row${generated.length === 1 ? "" : "s"} derived for review${sourceSummary}.${importSummary}${warning}`;
      if (activeStorageKey.current === storageKey) setDeriveMessage(doneMessage);
      publishProgress(doneMessage);
      finishActivity(activityId, incomplete ? "error" : "success", doneMessage);
    } catch (error) {
      const errorMessage = error?.message || `${definition.title} derivation failed.`;
      if (activeStorageKey.current === storageKey) setDeriveMessage(errorMessage);
      publishProgress(errorMessage);
      finishActivity(activityId, "error", errorMessage);
    } finally {
      finishStorageWork?.();
      if (activeStorageKey.current === storageKey) setIsDeriving(false);
    }
  }), [derivationScope, reuseDerivationWork, organizationContext, cbaRows, currentSourceRows, definition.title, definition.sourceKind, finishActivity, hazardAnalysis, kind, project?.name, projectId, repo, repoId, rows, startActivity, updateActivity, storageKey, setRows]);

  const addRow = React.useCallback(() => {
    setRows((prev) => [
      ...prev,
      createBaseArtifactRow(kind, {}, prev.length),
    ]);
  }, [kind, setRows]);

  const updateRow = React.useCallback((id, patch) => {
    setRows((prev) => prev.map((row) => (
      row.id === id ? { ...row, ...patch, updatedAt: new Date().toISOString() } : row
    )));
  }, [setRows]);

  const deleteRow = React.useCallback((id) => {
    setRows((prev) => prev.filter((row) => row.id !== id));
  }, [setRows]);

  const clearRows = React.useCallback(async () => {
    if (!rows.length) return;
    const downstreamKinds = DOWNSTREAM_ARTIFACT_KINDS[kind] || [];
    const downstreamLabel = downstreamKinds.length
      ? ` This will also clear derived downstream contents: ${downstreamKinds.map((downstreamKind) => ARTIFACT_DEFINITIONS[downstreamKind]?.title).filter(Boolean).join(", ")}.`
      : "";
    const confirmed = window.confirm(
      `Permanently clear all ${rows.length} ${definition.title.toLowerCase()} row${rows.length === 1 ? "" : "s"} for this repository?${downstreamLabel} This cannot be undone.`,
    );
    if (!confirmed) return;
    setRows([]);
    setHasLoadedRows(true);
    await saveArtifactRowsAsync(kind, projectId, repoId, []);
    await clearDownstreamArtifacts(kind, projectId, repoId);
  }, [definition.title, kind, projectId, repoId, rows.length, setRows]);

  const sourceCount = sourceSnapshot.length;
  const functionalRowLookup = useMemo(() => createFunctionalRowLookup(cbaRows), [cbaRows]);
  const affectedReferenceCount = useMemo(() => rows.filter(row =>
    resolveArtifactArchitectureRefs(row, kind, artifactContext).some(ref => {
      if (!ref.traceId) return false;
      const index = functionalRowLookup(ref.traceId);
      return index < 0 || cbaRows[index]?.lineage?.status === "historical";
    })
  ).length, [rows, kind, artifactContext, cbaRows, functionalRowLookup]);

  const readFailureMessages = Array.from(new Set(Object.values(readErrors).filter(message => message && message !== STORAGE_RECOVERY_MESSAGE)));
  const retryingRead = Object.values(readErrors).includes(STORAGE_RECOVERY_MESSAGE);
  const tableLoadingLabel = `Loading ${definition.title.toLowerCase()} table`;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{definition.title}</h2>
            <p className="mt-1 text-sm text-slate-500">{definition.description}</p>
            {affectedReferenceCount > 0 && <p role="status" className="mt-1 text-sm text-amber-800">{affectedReferenceCount} saved rows reference historical or unresolved architecture. Their existing content and evidence are retained.</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => { setSourceSnapshot(currentSourceRows); setReadAttempt(value => value + 1); }}
              className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Refresh Sources
            </button>
            {!reviewMode && (
              <>
                <button
                  type="button"
                  onClick={deriveRows}
                  disabled={!sourceCount || isDeriving || Boolean(readErrors.source)}
                  className="rounded-md bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isDeriving ? "Deriving..." : definition.deriveButton}
                </button>
                <label className="text-xs text-slate-600"><input type="checkbox" checked={reuseDerivationWork} disabled={isDeriving} onChange={event => setReuseDerivationWork(event.target.checked)} /> Continue saved derivation work</label>
                <button
                  type="button"
                  onClick={addRow}
                  className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {definition.addButton}
                </button>
                <button
                  type="button"
                  onClick={clearRows}
                  disabled={!rows.length || isDeriving}
                  className="rounded-md border border-rose-200 bg-white px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Clear Contents
                </button>
              </>
            )}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600">
            {kind === ARTIFACT_KINDS.SOFTWARE ? `${softwareSource.type} table` : definition.sourceLabel}: {sourceCount}
          </span>
        </div>
        {getUnsavedArtifactRows(kind, projectId, repoId) && <div role="alert" className="mt-2 text-sm text-amber-800">
          Results have not been saved. Keep this page open until saving succeeds.
          <button type="button" disabled={isDeriving} className="ml-2 underline" onClick={async () => {
            setIsDeriving(true);
            try {
              await ensureArtifactStorageReady();
              await saveArtifactRowsAsync(kind, projectId, repoId, rows);
              await clearDownstreamArtifacts(kind, projectId, repoId);
              if (activeStorageKey.current === storageKey) setDeriveMessage("Requirements saved.");
            } catch (error) {
              if (activeStorageKey.current === storageKey) setDeriveMessage(error.message);
            } finally { if (activeStorageKey.current === storageKey) setIsDeriving(false); }
          }}>Retry save</button>
        </div>}
        {readFailureMessages.length > 0 && <div role="alert" className="mt-2 text-sm text-slate-600">
          {readFailureMessages.join(" ")}
          <button type="button" className="ml-2 underline" onClick={() => setReadAttempt(value => value + 1)}>Retry loading</button>
        </div>}
        {deriveMessage && <div className="mt-2 text-xs font-medium text-slate-600">{deriveMessage}</div>}
      </div>
      <EngineeringArtifactTable
        loading={loadingRows || retryingRead}
        loadingLabel={retryingRead ? `${tableLoadingLabel}. ${STORAGE_RECOVERY_MESSAGE}` : tableLoadingLabel}
        preparationLabel={tableLoadingLabel}
        loadingError={readErrors.rows && readErrors.rows !== STORAGE_RECOVERY_MESSAGE ? readErrors.rows : null}
        copyLabel={`Copy ${definition.title.toLowerCase()} table`}
        rows={rows}
        columns={displayColumns}
        onUpdateRow={updateRow}
        onDeleteRow={deleteRow}
        storageKey={storageKey}
        reviewItems={reviewItems}
        reviewByRow={reviewByRow}
        reviewDrawerOptions={reviewDrawerOptions}
        showReview
        showActions={!reviewMode}
        onOpenTrace={onOpenTrace}
        focusRequestKey={focusTarget?.key}
        highlightedRowIds={focusTarget?.tab === kind ? focusTarget.rowIds : []}
        onFocusResolved={focusTarget?.tab === kind ? onFocusResolved : undefined}
        emptyMessage={definition.emptyMessage}
        noMatchMessage={definition.noMatchMessage}
        tableContext={artifactContext}
        readOnly={reviewMode}
        onCollaboratorSelectionChange={onCollaboratorSelectionChange}
                collaboratorSelection={collaboratorSelection}
      />
    </div>
  );
}
