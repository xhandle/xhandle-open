import ScenarioSourcePicker from '../../scenario-catalog/ScenarioSourcePicker';
import DesignActionGroup from './DesignActionGroup';
import { DesignSaveProgress, useDesignSaveActivity } from './DesignSaveActivity';
import RequirementSourceFields from './RequirementSourceFields';
import { importsCodeRequirements, upstreamRequirementTemplate } from './requirementDerivation';
import { importedSystemRequirementAttributeLabels } from './codeRequirementImport';
import DesignDialogForm from '../../requirements/components/DesignDialogForm';
import LineageSourceFields from '../traceability/LineageSourceFields';
import { createMatrix } from '../traceability/traceabilityRepository';
import TablePreparationProgress from '../../code-architecture-assurance/TablePreparationProgress';
import { isSafetyArtifact } from './safetyArtifactTypes';
import { HAZARD_TRACKING_COLUMNS, projectHazardTrackingFields } from './hazardTrackingFields';
import { requestProjectLoad } from './requestProjectLoad';
import { architectureDraftingGuidance } from './architectureDraftingContext';
import { folderDestinations } from './folderDestinations';
import ArtifactComparison from './ArtifactComparison';
import ArchitectureDocument from './ArchitectureDocument';
import { architectureEditableSections } from './architectureDescription';
import ArtifactDocumentLayout from './ArtifactDocumentLayout';
import ArtifactSourcesButton from './ArtifactSourcesButton';
import ArtifactActionsPopover from './ArtifactActionsPopover';
import DocumentDetailsDialog from './DocumentDetailsDialog';
import { savedPartCount } from './generationSourceBatches';
import { startGenerationRun, pauseGenerationRun, useGenerationRun } from './generationRuns';
import ArchitectureSourcesDialog from './ArchitectureSourcesDialog';
import { ArchitectureDiagrams } from './ArchitectureDiagramView';
import ArchitectureSourcePicker, { ArchitectureKindSelect } from './ArchitectureSourcePicker';
import { createEngineeringProject } from './engineeringProjectRepository';
import ArtifactRequirementsViews from './ArtifactRequirementsViews';
import { changeArtifactStructure } from './artifactRequirementsAdapter';
import { MiniTable, Modal } from '../../requirements/components/RequirementsViews';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ENGINEERING_ARTIFACT_TYPES, artifactObjectText, getTemplate, mergeProposal, newId } from './artifactModel';
import { availableProjects, readArray, sourceCatalog } from './artifactSources';
import { acceptProposal, ARTIFACT_CHANGED, createArtifact, createBaseline, deleteArtifact, listRevisions, loadArtifact, loadArtifactEvidence, loadArtifactRegister, readArtifactStorage, saveObjects, saveDraftObjects, startProposal } from './artifactRepository';
import { generateArtifact } from './artifactGeneration';
import { exportArtifact, orderedObjects } from './artifactExport';
import './artifacts.css';

export function useArtifactWorkspace() {
  const [modules, setModules] = useState([]);
  const [modulesLoaded, setModulesLoaded] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showProjectCreate, setShowProjectCreate] = useState(false);
  const [focusObjectId, setFocusObjectId] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true, reading = false, pending = false;
    const refresh = async () => {
      pending = true;
      if (reading) return;
      reading = true;
      try {
        do {
          pending = false;
          try {
            const rows = await readArtifactStorage(db => db.getAll('metadata'));
            if (alive) {
              setModules(rows.filter(row => !row.deleted).map(row => ({ ...row, name: row.title, externalArtifact: true })));
              setModulesLoaded(true);
              setError('');
            }
          } catch (error) { if (alive) setError(error.message); }
        } while (alive && pending);
      } finally { reading = false; }
    };
    refresh(); window.addEventListener(ARTIFACT_CHANGED, refresh);
    return () => { alive = false; window.removeEventListener(ARTIFACT_CHANGED, refresh); };
  }, []);
  return { modules, modulesLoaded, showCreate, setShowCreate, showProjectCreate, setShowProjectCreate, focusObjectId, setFocusObjectId, error, setError };
}
export function ArtifactCreateDialog({ onClose, onCreated, activeFolderId, libraryProjects = [], matrixProject }) {
  const [catalog] = useState(() => { try { return { projects: availableProjects(), folders: readArray('xhandle:req-projects'), sources: sourceCatalog() }; } catch (e) { return { projects: [], folders: [], sources: [], error: e.message }; } });
  const [config, setConfig] = useState({ templateId: matrixProject ? 'traceability-matrix' : 'conops', title: getTemplate(matrixProject ? 'traceability-matrix' : 'conops').name, folderId: activeFolderId || matrixProject?.folderId || '', system: matrixProject?.config.system || '', subsystem: '', endpointA: '', endpointB: '', notes: '', sources: [], architectureSources: [], architectureKind: 'system', stage: 'definition', ...(matrixProject ? { scopeId: matrixProject.id } : {}) });
  const [owner, setOwner] = useState(matrixProject ? `${matrixProject.ownerProjects?.[0]?.workspaceType}:${matrixProject.ownerProjects?.[0]?.id}` : '');
  const [error, setError] = useState(catalog.error || '');
  const [busy, setBusy] = useState(false);
  const save = useDesignSaveActivity();
  const change = (key, value) => setConfig(c => ({ ...c, [key]: value }));
  const scope = getTemplate(config.templateId).scope;
  const matrix = config.templateId === 'traceability-matrix';
  const selectedProject = catalog.projects.find(project => `${project.workspaceType}:${project.id}` === owner);
  const submit = async e => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const project = catalog.projects.find(p => `${p.workspaceType}:${p.id}` === owner);
      if (matrix && !matrixProject) throw new Error('Create a traceability matrix from the project artifacts.');
      if (!matrix && !project) throw new Error('Select the owning project.');
      const input = { ...config, projectId: matrix ? matrixProject.config.projectId : project.id, workspaceType: matrix ? matrixProject.config.workspaceType : project.workspaceType };
      const codeSources = input.architectureSources?.some(source => source.workspaceType === 'code-architecture');
      const id = await save.run({ title: 'Saving engineering artifact', name: input.title }, onProgress => {
        if (matrix) {
          onProgress({ stage: 'Saving the traceability matrix' });
          return createMatrix({ ...input, scopeId: matrixProject.id });
        }
        if (codeSources) return createEngineeringProject({ ...input, name: input.title, owners: [{ id: project.id, workspaceType: project.workspaceType }], artifacts: [input] }, { onProgress });
        return createArtifact(input, { onProgress });
      });
      if (id) { onCreated(id); onClose(); }
    } catch (e) { console.error('[Artifact creation]', e.artifactStage || 'Creating artifact', e.cause || e); setError(e.message); } finally { setBusy(false); }
  };
  return <div className="artifact-modal" role="dialog" aria-modal="true" aria-label="Generate engineering artifact"><DesignDialogForm onSubmit={submit} className="artifact-form" footer={<><DesignSaveProgress save={save} /><div className="artifact-actions"><button type="button" onClick={onClose} disabled={busy}>Cancel</button><button className="primary" disabled={busy || (matrix && !config.profile)}>{busy ? 'Saving…' : matrix ? 'Create matrix' : 'Create draft'}</button></div></>}>
    <h2>Generate an engineering artifact</h2><p>{matrix ? 'Create an end-to-end traceability table from this project’s functional decomposition, hazards, requirements and design sources.' : 'Choose its scope and evidence. Generated sections are saved as a proposal for your review.'}</p>
    {error && <p role="alert" className="artifact-error">{error}</p>}
    <label>Document type<select value={config.templateId} onChange={e => { change('templateId', e.target.value); change('title', getTemplate(e.target.value).name); }}>{ENGINEERING_ARTIFACT_TYPES.filter(t => matrixProject ? t.id === 'traceability-matrix' : t.id !== 'traceability-matrix').map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
    {config.templateId === 'architecture' && <ArchitectureKindSelect value={config.architectureKind} onChange={kind => { change('architectureKind', kind); change('architectureSources', []); }} />}
    {config.architectureSources?.some(source => source.workspaceType === 'code-architecture') && <p>A systems engineering project will contain this artifact and a Software Requirements artifact for each selected CSCI.</p>}
    <label>Title<input required maxLength={200} value={config.title} onChange={e => change('title', e.target.value)} /></label>
    {matrix ? <p>Project: <strong>{matrixProject?.title}</strong>. This matrix is saved with the project artifacts and uses only artifacts in this project.</p> : <div className="artifact-fields"><label>Owning project<select required value={owner} onChange={e => { setOwner(e.target.value); if (matrix) setConfig(previous => ({ ...previous, profile: undefined, bindings: null, lineageSources: null, scopeId: undefined })); change('architectureSources', []); if (config.templateId === 'architecture') change('architectureKind', e.target.value.startsWith('code-architecture:') ? 'code-based' : config.architectureKind === 'code-based' ? 'system' : config.architectureKind); }}><option value="">Choose project</option>{catalog.projects.map(p => <option key={`${p.workspaceType}:${p.id}`} value={`${p.workspaceType}:${p.id}`}>{p.name} ({p.workspaceType})</option>)}</select></label>
    <label>Destination folder<select required value={config.folderId} onChange={e => change('folderId', e.target.value)}><option value="">Choose folder</option>{folderDestinations(catalog.folders, libraryProjects).map(f => <option key={f.id} value={f.id}>{f.path}</option>)}</select></label></div>}
    <label>System<input required value={config.system} onChange={e => change('system', e.target.value)} /></label>
    {scope === 'subsystem' && <label>Subsystem<input required value={config.subsystem} onChange={e => change('subsystem', e.target.value)} /></label>}
    {scope === 'interface' && <div className="artifact-fields"><label>Endpoint A<input required value={config.endpointA} onChange={e => change('endpointA', e.target.value)} /></label><label>Endpoint B<input required value={config.endpointB} onChange={e => change('endpointB', e.target.value)} /></label></div>}
    {matrix ? <LineageSourceFields config={config} owner={matrixProject} onChange={patch => setConfig(previous => ({ ...previous, ...patch }))} /> : upstreamRequirementTemplate({ ...config, workspaceType: selectedProject?.workspaceType }) ?
    <RequirementSourceFields config={{ ...config, projectId: selectedProject?.id, workspaceType: selectedProject?.workspaceType }} onChange={id => change('requirementSourceArtifactId', id)} /> : <>
    <ArchitectureSourcePicker owners={catalog.projects.filter(p => `${p.workspaceType}:${p.id}` === owner)} value={config.architectureSources} onChange={sources => change('architectureSources', sources)} kind={config.templateId === 'architecture' ? config.architectureKind : null} />
    <fieldset><legend>Source modules</legend><p>Include only modules that apply to this project. Existing design folders may contain work from more than one project.</p><div className="artifact-source-picker">{catalog.sources.map(source => {
      const checked = config.sources.some(s => s.folderId === source.folderId && s.moduleId === source.moduleId);
      return <label key={`${source.folderId}/${source.moduleId}`}><input type="checkbox" checked={checked} onChange={() => change('sources', checked ? config.sources.filter(s => !(s.folderId === source.folderId && s.moduleId === source.moduleId)) : [...config.sources, { folderId: source.folderId, moduleId: source.moduleId }])} />{source.label}</label>;
    })}{!catalog.sources.length && <p>Create a design folder and source module, or supply source notes below.</p>}</div></fieldset>
    {config.templateId === 'conops' && <ScenarioSourcePicker value={config.scenarioSources || []} onChange={value => change('scenarioSources',value)}/>}
    <label>Source notes<textarea rows={4} maxLength={20000} value={config.notes} onChange={e => change('notes', e.target.value)} placeholder="Operational needs, scope, decisions and known constraints…" /></label>
    </>}

  </DesignDialogForm></div>;
}

const draftRows = ({ meta, job }) => getTemplate(meta.templateId, meta.config).sections.flatMap(section =>
  job?.sections[section.id] || job?.previousSections?.[section.id] || []);

function evidenceViewKey(record, draft) {
  const job = draft ? record?.job : undefined;
  return JSON.stringify([record?.meta.id, record?.revision?.number, job?.token, job?.version]);
}

export function ArtifactEditor({ id, onDeleted, onOpenProject, focusObjectId, focusDraft }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [actionBusy, setBusy] = useState(false);
  const runKey = `artifact:${id}`, run = useGenerationRun(runKey);
  const busy = actionBusy || run.running, progress = run.progress;
  const [view, setView] = useState('outline');
  const [diagramFocus, setDiagramFocus] = useState(null);
  const [diagramExport, setDiagramExport] = useState(null);
  const [projectTrace, setProjectTrace] = useState(null);
  const [loadProgress, setLoadProgress] = useState({ progress: 0, label: 'Opening artifact…' });
  const [traceProgress, setTraceProgress] = useState({ progress: 0, label: 'Opening project traceability…' });
  const [traceError, setTraceError] = useState('');
  const [traceAttempt, setTraceAttempt] = useState(0);
  const [edit, setEdit] = useState(null);
  const [review, setReview] = useState(false);
  const [showProposalReview, setShowProposalReview] = useState(false);
  const [evidenceCount, setEvidenceCount] = useState(null);
  const [expandedEvidence, setExpandedEvidence] = useState(null);
  useEffect(() => setShowProposalReview(false), [id]);
  useEffect(() => { if (focusObjectId && data) { setView(focusObjectId.startsWith(`${id}:description:`) ? 'document' : 'table'); if (typeof focusDraft === 'boolean') setReview(focusDraft); } }, [id, focusObjectId, focusDraft, !!data]);
  const [history, setHistory] = useState([]);
  const [objectHistory, setObjectHistory] = useState(null);
  const [compare, setCompare] = useState('');
  const [baseline, setBaseline] = useState('');
  const [showBaseline, setShowBaseline] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const alive = useRef(true);
  const deleting = useRef(false);
  const loadSequence = useRef(0);
  const initialViewId = useRef(null);
  const lastRead = useRef(null);
  const registerRead = useRef(null);
  const reload = useCallback(async () => {
    const sequence = ++loadSequence.current;
    const next = await loadArtifact(id, ({ percent, stage }) => {
      if (alive.current && sequence === loadSequence.current) setLoadProgress({ progress: percent, label: stage });
    }, { editor: true, previous: lastRead.current?.meta.id === id ? lastRead.current : undefined });
    if (!alive.current || sequence !== loadSequence.current) return;
    if (initialViewId.current !== id) {
      initialViewId.current = id;
      setDiagramFocus(null);
      const deferred = next.revision?.sources?.deferred || next.job?.sources?.deferred;
      setView(next.meta.templateId === 'architecture' && (!deferred || (!next.revision && next.job)) ? 'diagram' : next.meta.templateId === 'hazard-tracking-list' ? 'table' : 'outline');
    }
    lastRead.current = next;
    setData(next);
  }, [id]);
  useEffect(() => {
    alive.current = true;
    let pending = false, reading = false, active = true;
    const read = async () => {
      if (reading || !active) return;
      reading = true;
      try {
        do {
          pending = false;
          await reload();
        } while (pending && active);
      } catch (error) { if (active) setError(error.message); }
      finally { reading = false; }
    };
    const refresh = event => {
      const change = event?.detail;
      if (deleting.current || (change?.artifactId && change.artifactId !== id) ||
          (change?.checkpoint && !change.sections && change.state === 'generating' && lastRead.current?.job?.state === 'generating')) return;
      pending = true;
      void read();
    };
    refresh();
    window.addEventListener(ARTIFACT_CHANGED, refresh);
    return () => {
      active = false;
      alive.current = false;
      window.removeEventListener(ARTIFACT_CHANGED, refresh);
    };
  }, [id, reload]);
  const action = async fn => { setBusy(true); setError(''); try { await fn(); if (alive.current) await reload(); } catch (e) { if (alive.current) setError(e.message); } finally { if (alive.current) setBusy(false); } };
  const generate = (restart = false) => action(() => startGenerationRun(runKey, async options => {
    if (restart) await startProposal(id, data.meta.revision);
    return generateArtifact(id, options);
  }, { title: `Generate artifact: ${data.meta.title}`, project: { workspace: 'design', id: data.meta.programId || id, name: data.meta.config.system || data.meta.title, artifactId: data.meta.programId || id } }));
  const presentation = useMemo(() => {
    if (!data) return null;
  const { meta, revision, job, baselines } = data;
  const objects = revision?.objects || [];
  const proposal = draftRows(data);
  const completeProposal = job?.state === 'ready' && !meta.sourceUpdatePending;
  const draftEvidence = (job?.sources.entries || []).filter(source => source.sourceType !== 'project');
  const proposedObjects = completeProposal && !importsCodeRequirements(meta.config) ? mergeProposal(objects, proposal) : proposal;
  const savedDiagram = meta.templateId === 'architecture' && job && (job.sources.deferred || job.sources.entries.some(source => source.sourceType === 'architecture-diagram' && source.snapshot));
  const showDraft = !!job && (review || (!revision && (proposal.length > 0 || savedDiagram)));
  const shown = showDraft ? proposedObjects : objects;
  const ordered = orderedObjects(shown);
  const sources = (showDraft ? job?.sources : revision?.sources)?.entries || [];
    return { meta, revision, job, baselines, objects, proposal, completeProposal, draftEvidence, proposedObjects, showDraft, shown, ordered, sources };
  }, [data, review]);
  const traceDraft = presentation?.showDraft || false;
  const traceReady = projectTrace?.data === data && projectTrace?.draft === traceDraft;
  const selectedManifest = traceDraft ? presentation?.job?.sources : presentation?.revision?.sources;
  const manifestRevision = traceDraft ? undefined : presentation?.revision?.number;
  const isDeferred = !!selectedManifest?.deferred;
  useEffect(() => {
    if (!showProposalReview || !presentation?.job?.sources?.deferred) return;
    let active = true;
    setEvidenceCount(null);
    loadArtifactRegister(id).then(register => {
      if (active && register) setEvidenceCount({ hash: register.hash, entries: register.entries.filter(source => source.sourceType !== 'project') });
    }, error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [id, showProposalReview, presentation?.job?.sources?.deferred, presentation?.job?.sources?.hash]);
  const evidenceKey = evidenceViewKey(data, traceDraft);
  const evidenceView = isDeferred && (view === 'TRACE' ||
    (presentation?.meta.templateId === 'architecture' && ['diagram', 'document'].includes(view)));
  const openedEvidence = expandedEvidence?.key === evidenceKey ? expandedEvidence : null;
  useEffect(() => {
    if (!evidenceView || openedEvidence) return;
    let active = true;
    loadArtifact(id).then(async record => {
      if (!active) return;
      if (evidenceViewKey(record, traceDraft) !== evidenceKey) { await reload(); return; }
      const accepted = record.revision?.objects || [];
      const rows = traceDraft ? draftRows(record) : accepted;
      setExpandedEvidence({ key: evidenceKey, manifest: traceDraft ? record.job?.sources : record.revision?.sources,
        objects: traceDraft && record.job?.state === 'ready' && !record.meta.sourceUpdatePending ? mergeProposal(accepted, rows) : rows });
    }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [id, evidenceView, evidenceKey, openedEvidence, reload, traceDraft, traceAttempt]);
  useEffect(() => {
    if (view !== 'TRACE' || !data?.meta.programId || traceReady) return;
    const controller = new AbortController();
    setTraceError('');
    setTraceProgress({ progress: 0, label: 'Opening project traceability…' });
    requestProjectLoad(data.meta.programId, { trace: true, draft: traceDraft, signal: controller.signal,
      onProgress: update => { if (!controller.signal.aborted) setTraceProgress({ progress: update.percent, label: update.stage }); }
    }).then(project => {
      if (!controller.signal.aborted) setProjectTrace({ data, draft: traceDraft, project });
    }, error => { if (!controller.signal.aborted) setTraceError(error.message); });
    return () => controller.abort();
  }, [data, view, traceDraft, traceReady, traceAttempt]);
  if (!presentation) return <div className="artifact-editor">{error ? <p role="alert">{error}</p> : <TablePreparationProgress {...loadProgress} />}</div>;
  const { meta, revision, job, baselines, objects, proposal, completeProposal, proposedObjects, showDraft, shown, ordered, sources } = presentation;
  const attributeLabels = importedSystemRequirementAttributeLabels(meta);
  const draftEvidence = job?.sources?.deferred ? evidenceCount?.hash === job.sources.hash ? evidenceCount.entries : null : presentation.draftEvidence;
  const citedDraftIds = new Set(proposal.flatMap(object => object.sourceIds));
  const uncitedDraftCount = draftEvidence?.filter(source => !citedDraftIds.has(source.id)).length;
  const partialParts = meta.draftSummary?.partialParts ?? savedPartCount(job);
  const historical = history.find(r => String(r.number) === compare);
  const sourceLabel = sourceId => sources.find(e => e.id === sourceId)?.title || 'Unavailable supporting source';
  const draftingScope = meta.templateId !== 'architecture' && architectureDraftingGuidance(meta.config);
  const manifest = evidenceView ? openedEvidence?.manifest || selectedManifest : selectedManifest;
  const evidenceObjects = (evidenceView && openedEvidence?.objects) || shown;
  const architectureLoading = meta.templateId === 'architecture' && evidenceView && !openedEvidence;
  const diagramFromSources = meta.templateId === 'architecture' && showDraft && !shown.length &&
    (isDeferred || manifest?.entries.some(source => source.sourceType === 'architecture-diagram' && source.snapshot));
  const loadRegister = () => {
    const key = JSON.stringify([id, manifestRevision, selectedManifest?.hash]);
    if (registerRead.current?.key === key) return registerRead.current.promise;
    const promise = loadArtifactRegister(id, manifestRevision).catch(error => {
      if (registerRead.current?.promise === promise) registerRead.current = null;
      throw error;
    });
    registerRead.current = { key, promise };
    return promise;
  };
  const sourceActions = object => !isDeferred ? {} : {
    loadSources: async () => {
      const register = await loadRegister();
      const indexed = new Map(register.entries.map(entry => [entry.id, entry]));
      const historical = new Map((object.sourceEvidence || []).map(entry => [entry.id, entry]));
      return object.sourceIds.map(sourceId => ({ ...indexed.get(sourceId), ...historical.get(sourceId), id: sourceId,
        title: historical.get(sourceId)?.title || indexed.get(sourceId)?.title || sourceId }));
    },
    loadSource: async summary => {
      const source = await loadArtifactEvidence(id, manifestRevision, { position: summary.evidencePosition, objectId: object.id,
        sourceId: summary.id, expectedHash: selectedManifest.hash });
      const registerEntries = (await loadRegister()).entries;
      const diagram = source?.diagramId && source.diagramId !== source.id
        ? registerEntries.find(entry => entry.id === source.diagramId && entry.diagramHash === source.diagramHash) : null;
      return { source, manifest: { ...manifest, entries: registerEntries }, ...(diagram && { loadDiagram: () => loadArtifactEvidence(id, manifestRevision,
        { position: diagram.evidencePosition, sourceId: diagram.id, expectedHash: selectedManifest.hash }) }) };
    },
  };
  const editingDisabled = busy || data.project?.program?.state === 'generating' || job?.state === 'generating' || (!revision && !showDraft) || diagramFromSources;
  const descriptionSections = view === 'document' && meta.templateId === 'architecture' ? architectureEditableSections(meta, manifest, evidenceObjects) : [];
  const editableDescriptions = descriptionSections.flatMap(section => [section.object, ...section.paragraphs.map(paragraph => paragraph.object)]);
  const exactRows = record => {
    if (!showDraft) return record.revision?.objects || [];
    const rows = draftRows(record);
    return completeProposal && !importsCodeRequirements(record.meta.config) ? mergeProposal(record.revision?.objects || [], rows) : rows;
  };
  const saveShown = async rows => {
    if (isDeferred) {
      const byId = new Map(exactRows(await loadArtifact(id)).map(object => [object.id, object]));
      rows = rows.map(row => byId.has(row.id) ? { ...row, sourceEvidence: byId.get(row.id).sourceEvidence } : row);
    }
    return showDraft ? saveDraftObjects(id, job, rows) : saveObjects(id, meta.revision, rows);
  };
  const exportCurrent = async format => {
    const current = revision.sources?.deferred ? (await loadArtifact(id)).revision : revision;
    if (current.number !== revision.number) throw new Error('The revision changed. Reopen the document to export it.');
    return exportArtifact(format, meta, current, baselines, format === 'json' ? await listRevisions(id, current) : undefined);
  };
  const openEdit = (object, field) => {
    if (!object || editingDisabled) return;
    if (isDeferred) {
      void action(async () => {
        const full = await loadArtifact(id);
        if (full.meta.revision !== meta.revision || (showDraft && (full.job?.token !== job.token || full.job.version !== job.version))) throw new Error('The document changed. Reopen it before editing.');
        const baseObjects = exactRows(full);
        const original = baseObjects.find(row => row.id === object.id) || object;
        setEdit({ object: { ...original, sourceIds: original.sourceIds || [] }, base: meta.revision, baseObjects,
          job: showDraft ? job : null, manifest: showDraft ? full.job.sources : full.revision.sources, field });
      });
      return;
    }
    if (meta.templateId === 'hazard-tracking-list' && object.hazardTrackingRow) {
      const attributes = projectHazardTrackingFields(object.attributes);
      object = { ...object, attributes: Object.fromEntries(HAZARD_TRACKING_COLUMNS.map(column => [column, attributes[column] || ''])) };
    }
    const parent = editableDescriptions.find(candidate => candidate.id === object.parentId);
    const baseObjects = parent && !shown.some(candidate => candidate.id === parent.id) ? [...shown, parent] : shown;
    setEdit({ object: { ...object, sourceIds: object.sourceIds || [] }, base: meta.revision, baseObjects, job: showDraft ? job : null, manifest, field });
  };
  return <div className="artifact-editor" data-artifact-revision={meta.revision}>
    <header className="artifact-header"><div><h2 title={meta.title}>{meta.title}</h2></div>
    <ArtifactActionsPopover key={id} primary status={run.running ? (progress || 'Generating draft…') : undefined}>
      {closeActions => <>
    <div className="design-actions-list">
      <button disabled={busy || data.project?.program?.state === 'generating'} onClick={() => { closeActions(); setShowDetails(true); }}>Edit details</button>
      {completeProposal && <button disabled={busy || !!edit} onClick={() => { closeActions(); setShowProposalReview(true); if (!meta.programId) { setReview(true); setView('document'); } }}>{meta.programId ? 'Proposal details' : 'Review proposal'}</button>}
      {meta.programId && <button onClick={() => { closeActions(); onOpenProject?.(meta.programId); }}>{job ? 'Review project and traceability' : 'Open systems engineering project'}</button>}
      {run.running && <button onClick={() => { closeActions(); pauseGenerationRun(runKey); }}>Pause generation</button>}
      {!completeProposal && !run.running && !meta.programId && job && <button disabled={busy} onClick={() => { closeActions(); generate(); }}>Generate / resume draft</button>}
      {proposal.length > 0 && !completeProposal && <button disabled={!!edit} onClick={() => { closeActions(); setReview(!review); }}>{review ? (revision ? 'Return to accepted document' : 'Close review') : 'Preview saved sections'}</button>}
      {review && completeProposal && <button onClick={() => { closeActions(); setReview(false); }}>{revision ? 'Return to accepted document' : 'Close review'}</button>}
    </div>
    {!meta.programId && <DesignActionGroup label="Generation and sources">
      {!meta.programId && <button disabled={busy} onClick={() => { closeActions(); generate(!(meta.templateId === 'hazard-tracking-list' && job && job.state !== 'ready')); }}>{meta.templateId === 'hazard-tracking-list' ? 'Consolidate into actionable HTRs' : 'Generate update'}</button>}
      {meta.templateId === 'hazard-tracking-list' && job && (meta.freshness === 'stale' || /^Sources changed/.test(error || run.error || job.error || '')) && <button disabled={busy} onClick={() => { closeActions(); generate(true); }}>Start new consolidation</button>}
      {!meta.programId && !isSafetyArtifact(meta.templateId) && <button disabled={busy} onClick={() => { closeActions(); setShowSources(true); }}>Source diagrams</button>}
    </DesignActionGroup>}
    {revision && <DesignActionGroup label="Export">
      {([['docx', 'Export as Word'], ['pdf', 'Export as PDF'], ['md', 'Export as Markdown'], ...(meta.templateId === 'hazard-tracking-list' ? [['csv', 'Export as CSV table']] : []), ['json', 'Download backup (JSON)']]).map(([format, label]) => <button key={format} disabled={busy} onClick={() => { closeActions(); action(() => exportCurrent(format)); }}>{label}</button>)}
    </DesignActionGroup>}
    {view === 'diagram' && diagramExport && <DesignActionGroup label="Diagram">
      <button disabled={diagramExport.disabled || busy} onClick={() => { closeActions(); diagramExport.run(); }}>{diagramExport.label}</button>
      {diagramExport.restore && <button disabled={diagramExport.disabled || busy} onClick={() => { closeActions(); diagramExport.restore(); }}>Restore source layout</button>}
    </DesignActionGroup>}
    {revision && !showDraft && <DesignActionGroup label="Objects and history">
      {meta.templateId !== 'hazard-tracking-list' && <button disabled={editingDisabled} onClick={() => { closeActions(); const section = objects.find(o => o.kind === 'section' && !o.deleted); openEdit({ id: `${id}:manual:${newId()}`, sectionId: section?.sectionId || 'manual', parentId: section?.id || null, title: 'New object', text: '', kind: 'narrative', sourceIds: [], manual: true }); }}>Add object</button>}
      <button disabled={busy} onClick={() => { closeActions(); setShowBaseline(true); }}>Create baseline…</button>
      <button disabled={busy} onClick={() => { closeActions(); action(async () => setHistory(await listRevisions(id))); }}>Revision history</button>
      {!!history.length && <button onClick={() => { closeActions(); setHistory([]); setCompare(''); }}>Close revision history</button>}
    </DesignActionGroup>}
    <div className="design-actions-list"><button className="danger" disabled={actionBusy} onClick={() => { closeActions(); setConfirmDelete(true); }}>Delete artifact</button></div>
      </>}
    </ArtifactActionsPopover></header>
    <div className="artifact-status">
    {job && !completeProposal && <p className="artifact-generation-summary" role="status">{progress || (meta.templateId === 'hazard-tracking-list' ? (job.sections.s2 ? 'Hazard table saved' : 'Hazard table pending') : `${Object.keys(job.sections).length} of ${getTemplate(meta.templateId, meta.config).sections.length} sections saved${partialParts ? ` · ${partialParts} partial parts saved` : ''}`)}</p>}
    {job?.sourceChanges && <p className="artifact-generation-summary">Source update: {job.sourceChanges.added.length} added · {job.sourceChanges.modified.length} modified · {job.sourceChanges.removed.length} removed. {job.sourceChanges.reusedSections.length} sections reused; {job.sourceChanges.impactedSections.length} marked for update.</p>}
    {meta.sourceUpdatePending && <p className="artifact-warning">Source changes saved. Previous work is retained while the update is prepared.</p>}
    {showDraft && job?.previousSections && !completeProposal && <p className="artifact-warning">Previous draft sections remain visible while affected sections are updated. They are historical until reconciliation completes.</p>}
    {showDraft && !completeProposal && !diagramFromSources && <p className="artifact-warning">Partial draft preview — {Object.keys(job.sections).length} of {getTemplate(meta.templateId, meta.config).sections.length} sections saved. Resume generation to finish the proposal. Saved sections will be reused.</p>}
    {draftingScope && <p className="text-sm">Drafting at {draftingScope.levels.join(', ')} level. Lower-level implementation detail stays in the linked source evidence; the draft focuses on responsibilities and interfaces at the selected level.</p>}
    {meta.description && <details><summary>Description</summary><p className="artifact-body">{meta.description}</p></details>}
    {completeProposal && job?.reviewWarning && !run.error && <p className="artifact-warning" role="alert">{job.reviewWarning}</p>}
    {(error || run.error || (!completeProposal && job?.error)) && <p className="artifact-error" role="alert">{error || run.error || job.error}</p>}{meta.freshnessError && <p className="artifact-warning">{meta.freshnessError}</p>}{meta.manualReviewRequired > 0 && <p className="artifact-warning">{meta.manualReviewRequired} manual objects retain earlier source evidence. Review their supporting sources before baselining.</p>}
    {!shown.length && !diagramFromSources && <div className="artifact-empty"><h3>{meta.templateId === 'hazard-tracking-list' ? 'Your hazard table starts here' : 'Your document starts here'}</h3><p>{meta.templateId === 'hazard-tracking-list' ? 'Generate the table from saved hazard analysis.' : 'Generate the draft, inspect its sources and unresolved questions, and edit saved objects by double-clicking them.'}</p></div>}
    </div>
    <ArtifactRequirementsViews projectLoading={(!!meta.programId && !traceReady) || (evidenceView && !openedEvidence)} projectProgress={meta.programId ? traceProgress : { progress: 0, label: 'Opening saved traceability…' }} projectError={traceError} onRetryProject={() => setTraceAttempt(attempt => attempt + 1)} project={traceReady ? projectTrace.project : undefined} draft={showDraft} focusObjectId={focusObjectId} meta={meta} revision={revision} objects={view === 'TRACE' ? evidenceObjects : shown} manifest={manifest} view={view} setView={setView} editableDescriptions={editableDescriptions} disabled={editingDisabled}
      fileActions={revision && !showDraft ? [
        ...([['docx', 'Export as Word'], ['pdf', 'Export as PDF'], ['md', 'Export as Markdown'], ...(meta.templateId === 'hazard-tracking-list' ? [['csv', 'Export as CSV table']] : []), ['json', 'Download backup (JSON)']]).map(([format, label]) => ({ label, disabled: busy, onSelect: () => action(() => exportCurrent(format)) })),
        { label: 'Create baseline…', disabled: busy, onSelect: () => setShowBaseline(true) },
      ] : []}
      extraActions={[
        { label: 'Edit document details', disabled: busy || data.project?.program?.state === 'generating', onSelect: () => setShowDetails(true) },
        ...(revision && !showDraft ? [{ label: 'Revision history', disabled: busy, onSelect: () => action(async () => setHistory(await listRevisions(id))) }] : []),
      ]}
      onEdit={openEdit}
      onUpdate={(objectId, patch) => action(() => saveShown(shown.map(o => o.id === objectId ? { ...o, ...patch, manual: true } : o)))}
      onHistory={objectId => {
        const object = shown.find(object => object.id === objectId && !object.deleted);
        if (object) action(async () => setObjectHistory({ id: objectId, draft: showDraft ? object : null, revisions: await listRevisions(id) }));
      }}
      onCommand={(command, objectId, selectedIds) => {
        if (command === 'new') {
          const parent = shown.find(o => o.id === objectId);
          openEdit({ id: `${id}:manual:${newId()}`, sectionId: parent?.sectionId, parentId: objectId || null, title: 'New object', text: '', kind: 'narrative', sourceIds: [], manual: true });
        } else action(() => {
          const targets = command === 'delete' && selectedIds.size ? [...selectedIds] : [objectId];
          const next = targets.reduce((rows, target) => changeArtifactStructure(rows, target, command), shown);
          if (next !== shown) return saveShown(next);
        });
      }}
      diagram={meta.templateId === 'architecture' && (shown.length || diagramFromSources) ? architectureLoading ? <p role="status">Opening saved diagrams…</p> : <ArchitectureDiagrams artifactId={meta.id} onExportActionChange={setDiagramExport} manifest={manifest} kind={meta.config.architectureKind} initialDiagramId={diagramFocus?.diagramId} focusId={diagramFocus?.elementId} objects={evidenceObjects} /> : null}
      document={view === 'document' && (meta.templateId === 'architecture' && shown.length ? architectureLoading ? <p role="status">Opening saved diagrams…</p> : <ArchitectureDocument meta={meta} manifest={manifest} objects={evidenceObjects} partial={showDraft && !completeProposal} onOpenDiagram={reference => { setDiagramFocus(reference || null); setView('diagram'); }} /> : !!shown.length && (<ArtifactDocumentLayout sections={ordered.filter(o => o.kind === 'section')}><article className="artifact-paper"><div className="artifact-cover"><p>{showDraft && !completeProposal ? 'PARTIAL DRAFT' : 'ENGINEERING DOCUMENT'}</p><h1>{meta.title}</h1>{meta.description && <p className="artifact-body">{meta.description}</p>}<p>{meta.config.system}{meta.config.subsystem ? ` / ${meta.config.subsystem}` : ''}</p>{meta.config.endpointA && <p>{meta.config.endpointA} ↔ {meta.config.endpointB}</p>}<p>Revision {meta.revision} · {new Date(meta.updatedAt).toLocaleDateString()}</p></div>{ordered.map(o => <section key={o.id} id={o.id} data-artifact-object-id={o.id} tabIndex={0} className={`artifact-object ${o.kind === 'gap' ? 'artifact-gap' : ''}`}>{o.kind === 'section' ? <><h2 data-object-field="Title">{o.title}</h2>{o.text && <p data-object-field="Description" className="artifact-body">{o.text}</p>}</> : <><div className="artifact-object-title"><h3 data-object-field="Title">{o.title}</h3>{<button aria-label={`Edit ${o.title}`} disabled={editingDisabled} onClick={() => openEdit(o)}>Edit</button>}</div><p data-object-field="Description" className="artifact-body">{artifactObjectText(o)}</p>{o.content?.type === 'image' && <img src={o.content.image?.dataUrl} alt={o.content.image?.name || o.title} className="max-w-full" />}{o.content?.type === 'table' && <MiniTable cells={o.content.table?.cells} />}<small>{o.kind === 'gap' ? 'Evidence gap' : o.kind}{o.attributes?.['Safety Significant'] === 'Yes' ? ' · Safety significant' : o.attributes?.['Safety Significant'] === 'Needs review' ? ' · Safety significance needs review' : ''}{o.manual ? ' · Manually edited' : ''}</small>{o.manual && o.evidenceHash && o.evidenceHash !== (showDraft ? job?.sources.hash : revision?.sourceHash) && <p className="artifact-warning">This manual object retains evidence from an earlier revision. Review it against the changed sources.</p>}{!!o.sourceIds.length && <ArtifactSourcesButton label={o.title || 'this statement'} sources={o.sourceIds.map(sourceId => (o.sourceEvidence || []).find(source => source.id === sourceId) || sources.find(source => source.id === sourceId) || { id: sourceId, title: sourceLabel(sourceId), unavailable: true })} manifest={manifest} objects={shown} {...sourceActions(o)} />}</>}</section>)}</article></ArtifactDocumentLayout>))} />
    {showProposalReview && completeProposal && <Modal title="Document proposal review" onClose={() => setShowProposalReview(false)} footer={<div className="artifact-actions">
        <button onClick={() => setShowProposalReview(false)}>Close review details</button>
        {meta.programId ? <button disabled={busy || !!edit} onClick={() => { setShowProposalReview(false); onOpenProject?.(meta.programId); }}>Review project and traceability</button> : <>
          <button disabled={busy || !!edit} onClick={() => { setShowProposalReview(false); setReview(true); setView('document'); }}>View document</button>
          {review && <button className="primary" disabled={busy || !!edit} onClick={() => action(async () => { await acceptProposal(id, meta.revision, job.token); setReview(false); setShowProposalReview(false); })}>Accept proposal</button>}
        </>}
      </div>}>
        <h2>Review {meta.title}</h2>
        <p>Acceptance creates a document revision. Requirement statuses and review flags are preserved; acceptance does not approve engineering claims.</p>
        {job.hasEvidenceBrief && <p className="artifact-warning">Drafted from a condensed evidence review. {draftEvidence ? `${draftEvidence.length - uncitedDraftCount} of ${draftEvidence.length} sources are cited; ${uncitedDraftCount} are not cited.` : 'Opening source coverage…'} Review omitted requirements and constraints before accepting. A citation alone does not establish complete coverage.</p>}
        <ArtifactComparison before={!revision && job.previousSections ? Object.values(job.previousSections).flat() : objects} after={proposedObjects} />
        <p>Manually edited objects are preserved.</p>
        {error && <p className="artifact-error" role="alert">{error}</p>}
    </Modal>}
    {showDetails && <DocumentDetailsDialog key={id} meta={meta} onClose={() => setShowDetails(false)} />}
    {showBaseline && <div className="artifact-modal" role="dialog" aria-modal="true" aria-label="Create artifact baseline"><DesignDialogForm className="artifact-form" onSubmit={event => { event.preventDefault(); action(async () => { await createBaseline(id, meta.revision, baseline); setBaseline(''); setShowBaseline(false); }); }} footer={<div className="artifact-actions"><button type="button" disabled={busy} onClick={() => setShowBaseline(false)}>Cancel</button><button disabled={busy || !baseline.trim()}>Save baseline</button></div>}><h2>Create baseline</h2><label>Name<input autoFocus required maxLength={200} value={baseline} onChange={event => setBaseline(event.target.value)} /></label>{error && <p role="alert">{error}</p>}</DesignDialogForm></div>}
    {showSources && <ArchitectureSourcesDialog meta={meta} onClose={() => setShowSources(false)} onSaved={() => { setReview(false); reload().catch(e => setError(e.message)); }} />}
    {objectHistory && <Modal title="Object history" onClose={() => setObjectHistory(null)}>
      {objectHistory.draft && <div className="border-b py-3"><strong>Current draft · {objectHistory.draft.title || 'Untitled object'}</strong><p>This draft is not an accepted revision. Draft edits do not create revision history.</p><p className="whitespace-pre-wrap">{artifactObjectText(objectHistory.draft)}</p></div>}
      {!objectHistory.revisions.some(record => record.objects.some(object => object.id === objectHistory.id)) && <p className="py-3 text-sm text-gray-600">No accepted revisions have been recorded for this object yet.</p>}
      {objectHistory.revisions.slice().sort((a, b) => b.number - a.number).map(record => {
      const object = record.objects.find(o => o.id === objectHistory.id);
      return object && <div key={record.number} className="border-b py-3"><strong>Revision {record.number} · {object.title}</strong><p>{record.createdAt} · {object.deleted ? 'Deleted' : object.status || 'Proposed'}</p><p className="whitespace-pre-wrap">{artifactObjectText(object)}</p></div>;
    })}</Modal>}
    {revision && !showDraft && !!history.length && <section className="artifact-history" aria-label="Revision history">
      {!!baselines.length && <p>Baselines: {baselines.map(b => `${b.label} (r${b.revision})`).join(' · ')}</p>}{!!history.length && <label>Compare current revision with<select value={compare} onChange={e => setCompare(e.target.value)}><option value="">Choose revision</option>{history.map(r => <option key={r.number} value={r.number}>Revision {r.number} — {r.reason}</option>)}</select></label>}{historical && <ArtifactComparison historical before={historical.objects} after={objects} />}
    </section>}
    {edit && <div className="artifact-modal" role="dialog" aria-modal="true" aria-label="Edit artifact object"><DesignDialogForm className="artifact-form" onSubmit={e => { e.preventDefault(); action(async () => { const object = { ...edit.object, manual: true, ...(edit.object.sourceIds.length ? { evidenceIssue: undefined } : {}) }; const rows = edit.baseObjects.some(o => o.id === object.id) ? edit.baseObjects.map(o => o.id === object.id ? object : o) : [...edit.baseObjects, object]; if (edit.job) await saveDraftObjects(id, edit.job, rows); else await saveObjects(id, edit.base, rows); setEdit(null); }); }} footer={<div className="artifact-actions"><button type="button" disabled={busy} onClick={() => setEdit(null)}>Cancel</button><button disabled={busy} className="primary">Save object</button></div>}><h2>{edit.object.hazardTrackingRow ? 'Edit assessment' : 'Edit object'}</h2>{!edit.object.hazardTrackingRow && <><label>Title<input autoFocus={!edit.field || edit.field === "Title"} required value={edit.object.title} maxLength={300} onChange={e => setEdit({ ...edit, object: { ...edit.object, title: e.target.value } })} /></label><label>Parent object<select value={edit.object.parentId || ''} onChange={e => { const section = edit.baseObjects.find(o => o.id === e.target.value); setEdit({ ...edit, object: { ...edit.object, parentId: section?.id || null, sectionId: section?.sectionId || edit.object.sectionId } }); }}><option value="">Top level</option>{edit.baseObjects.filter(o => !o.deleted && o.id !== edit.object.id).map(o => <option key={o.id} value={o.id}>{o.title}</option>)}</select></label><label>Object kind<select autoFocus={edit.field === "Kind"} value={edit.object.kind} onChange={e => setEdit({ ...edit, object: { ...edit.object, kind: e.target.value } })}>{['section', 'narrative', 'requirement', 'decision', 'gap', 'interface', 'diagram', 'architecture-element'].map(kind => <option key={kind}>{kind}</option>)}</select></label><fieldset><legend>Supporting sources</legend><div className="artifact-source-picker">{(edit.manifest?.entries || []).map(source => <label key={source.id}><input type="checkbox" checked={edit.object.sourceIds.includes(source.id)} onChange={e => { const sourceIds = e.target.checked ? [...edit.object.sourceIds, source.id] : edit.object.sourceIds.filter(s => s !== source.id); setEdit({ ...edit, object: { ...edit.object, sourceIds, evidenceHash: edit.manifest.hash, sourceEvidence: sourceIds.map(s => edit.manifest.entries.find(entry => entry.id === s)).filter(Boolean) } }); }} />{source.title}</label>)}</div></fieldset><label>Content<textarea autoFocus={edit.field === "Description"} rows={10} maxLength={16000} value={edit.object.text} onChange={e => setEdit({ ...edit, object: { ...edit.object, text: e.target.value } })} /></label><label>Status<select value={edit.object.status || 'Proposed'} onChange={e => setEdit({ ...edit, object: { ...edit.object, status: e.target.value } })}>{['Proposed', 'Approved', 'Rejected'].map(status => <option key={status}>{status}</option>)}</select></label></>}{Object.entries(edit.object.attributes || {}).filter(([, value]) => typeof value === 'string' || typeof value === 'number').map(([key, value]) => <label key={key}>{attributeLabels && Object.hasOwn(attributeLabels, key) ? attributeLabels[key] : key}<input autoFocus={edit.field === key} type={typeof value === 'number' ? 'number' : 'text'} value={value} onChange={e => setEdit({ ...edit, object: { ...edit.object, attributes: { ...edit.object.attributes, [key]: typeof value === 'number' ? Number(e.target.value) : e.target.value } } })} /></label>)}<p>Manual edits are preserved when future proposals are accepted.</p>{error && <p role="alert" className="artifact-error">{error}</p>}</DesignDialogForm></div>}
    {confirmDelete && <div className="artifact-modal" role="dialog" aria-modal="true" aria-label="Delete artifact"><DesignDialogForm className="artifact-form" as="div" footer={<div className="artifact-actions"><button onClick={() => setConfirmDelete(false)}>Cancel</button><button disabled={actionBusy} onClick={async () => {
      deleting.current = true; setBusy(true); setError('');
      pauseGenerationRun(runKey);
      if (meta.programId) pauseGenerationRun(`project:${meta.programId}`);
      try {
        await deleteArtifact(id); setConfirmDelete(false);
        if (meta.programId && onOpenProject) onOpenProject(meta.programId); else onDeleted?.();
      } catch (error) { if (alive.current) setError(error.message); }
      finally { deleting.current = false; if (alive.current) setBusy(false); }
    }}>Permanently delete artifact</button></div>}><h2>Delete {meta.title}?</h2><p>This removes this artifact, its drafts, revisions and baselines. Its source modules remain available.{meta.programId && ' It also removes this artifact from the project; other artifacts are kept.'}</p></DesignDialogForm></div>}
  </div>;
}
