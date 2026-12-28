import ProjectTraceabilityDiagram from '../traceability/ProjectTraceabilityDiagram';
import DesignActionGroup from './DesignActionGroup';
import ArtifactActionsPopover from './ArtifactActionsPopover';
import DesignDialogForm from '../../requirements/components/DesignDialogForm';
import ProjectTraceabilitySettings from '../traceability/ProjectTraceabilitySettings';
import DocumentDetailsDialog from './DocumentDetailsDialog';
import { isSafetyArtifact } from './safetyArtifactTypes';
import { generationProgressSummary, generationStageLabel } from './generationProgress';
import TablePreparationProgress from '../../code-architecture-assurance/TablePreparationProgress';
import { csciMappingLabel } from '../../code-architecture-assurance/requirementCsciMapping';
import PagedDetails from './PagedDetails';
import { requestProjectLoad } from './requestProjectLoad';
import { pauseGenerationRun, useGenerationRun } from './generationRuns';
import { artifactJsonBlob } from './artifactJsonBlob';
import { engineeringProjectReport } from './engineeringProjectReport';
import { ownerLabel, relationshipLabel } from './SourceEvidenceDetails';
import { ArchitectureEvidence } from './ArchitectureDiagramView';
import { Modal } from '../../requirements/components/RequirementsViews';
import { getTemplate } from './artifactModel';
import ArchitectureSourcesDialog from './ArchitectureSourcesDialog';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ARTIFACT_CHANGED } from './artifactRepository';
import { availableProjects, ownerKey } from './artifactSources';
import { addProjectArchitecture, acceptEngineeringProject, deleteEngineeringProject, exportEngineeringProject, moveExtraCodeHandoffDocuments } from './engineeringProjectRepository';
import { extraCodeHandoffDocuments } from './engineeringProjectModel';
import { startEngineeringProjectGeneration } from './engineeringProjectGeneration';

export default function EngineeringProjectEditor({ id, overview, onOpenArtifact, onDeleted }) {
  const [traceSource, setTraceSource] = useState(null);
  const [showSources, setShowSources] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [showTraceSettings, setShowTraceSettings] = useState(false);
  const [loaded, setLoaded] = useState(null), [error, setError] = useState(''), [actionBusy, setBusy] = useState(false);
  const hasOverview = !!overview;
  const data = overview || loaded;
  const [tab, setTab] = useState('Documents'), [review, setReview] = useState(false), [filter, setFilter] = useState(''), [limit, setLimit] = useState(100), [confirmDelete, setConfirmDelete] = useState(false);
  const runKey = `project:${id}`, run = useGenerationRun(runKey);
  const busy = actionBusy || run.running;
  const alive = useRef(true), sequence = useRef(0), loading = useRef(null);
  const [loadProgress, setLoadProgress] = useState({ percent: 0, stage: 'Opening project' });
  const [trace, setTrace] = useState(null), [traceError, setTraceError] = useState('');
  const [traceProgress, setTraceProgress] = useState({ percent: 0, stage: 'Opening saved traceability' });
  const [traceRetry, setTraceRetry] = useState(0);
  const [traceView, setTraceView] = useState('diagram');
  const sourceRequest = useRef(null);
  const reload = useCallback(async () => {
    if (hasOverview) return;
    const version = ++sequence.current;
    setError('');
    loading.current?.abort(); const controller = new AbortController(); loading.current = controller;
    try {
      const value = await requestProjectLoad(id, { signal: controller.signal, onProgress: value => {
        if (alive.current && version === sequence.current) setLoadProgress(value);
      } });
      if (alive.current && version === sequence.current && !controller.signal.aborted) { setLoaded(value); setError(''); }
    } catch (error) {
      if (error.name !== 'AbortError' && alive.current && version === sequence.current) setError(error.message);
    }
  }, [id, hasOverview]);
  useEffect(() => {
    alive.current = true; setLoaded(null); setError(''); setTab('Documents'); setTraceView('diagram'); setReview(false); setTraceSource(null);
    setLoadProgress({ percent: 0, stage: 'Opening project' });
    return () => { alive.current = false; sourceRequest.current?.abort(); };
  }, [id]);
  useEffect(() => {
    if (hasOverview) return;
    reload();
    let timer;
    const update = () => { clearTimeout(timer); timer = setTimeout(reload, 75); };
    window.addEventListener(ARTIFACT_CHANGED, update);
    return () => { clearTimeout(timer); loading.current?.abort(); window.removeEventListener(ARTIFACT_CHANGED, update); };
  }, [hasOverview, reload]);
  const traceKey = data?.program.id === id ? JSON.stringify([id, data.program.version, data.program.state,
    data.records.map(({ meta }) => [meta.id, meta.revision, meta.updatedAt, meta.draftSummary])]) : '';
  useEffect(() => {
    setTrace(null); setTraceError('');
    if (tab !== 'Traceability' || !traceKey) return;
    const controller = new AbortController();
    setTraceProgress({ percent: 0, stage: 'Opening saved traceability' });
    requestProjectLoad(id, { trace: true, signal: controller.signal, onProgress: value => { if (!controller.signal.aborted) setTraceProgress(value); } })
      .then(graph => { if (!controller.signal.aborted) setTrace(graph); })
      .catch(error => { if (!controller.signal.aborted) setTraceError(error.message); });
    return () => controller.abort();
  }, [id, tab, traceKey, traceRetry]);
  const graph = trace || { nodes: [], links: [], gaps: [] };
  const nodes = useMemo(() => new Map((trace?.nodes || []).map(node => [node.id, node])), [trace]);
  const edges = useMemo(() => (trace?.links || []).filter(edge => `${edge.type} ${nodes.get(edge.from)?.title} ${nodes.get(edge.to)?.title}`.toLowerCase().includes(filter.toLowerCase())), [trace, nodes, filter]);
  const inspectSource = async nodeId => {
    sourceRequest.current?.abort(); const controller = new AbortController(); sourceRequest.current = controller;
    setTraceSource({ progress: { percent: 0, stage: 'Opening supporting source' } });
    try {
      const value = await requestProjectLoad(id, { trace: true, sourceNodeId: nodeId, signal: controller.signal,
        onProgress: progress => { if (!controller.signal.aborted) setTraceSource({ progress }); } });
      if (!controller.signal.aborted) setTraceSource(value);
    } catch (error) { if (!controller.signal.aborted) setTraceSource({ error: error.message }); }
  };
  const action = async fn => { setBusy(true); setError(''); try { await fn(); if (alive.current) await reload(); } catch (error) { if (alive.current) setError(error.message); } finally { if (alive.current) { setBusy(false); } } };
  const generate = reset => action(() => { setReview(false); return startEngineeringProjectGeneration(id, data.program.title, reset); });
  if (!data || data.program.id !== id) return error ? <div role="alert"><p>{error}</p><button onClick={reload}>Retry loading project</button></div>
    : <TablePreparationProgress label={`Loading systems engineering project · ${loadProgress.stage}`} progress={loadProgress.percent} />;
  const { program, records } = data;
  const projects = (() => { try { return availableProjects(); } catch { return []; } })();
  const nodeLabel = node => node?.type === 'owning-project' ? projects.find(project => ownerKey(project) === ownerKey(node.owner))?.name || node.title : node?.title || node?.description;
  const openTraceNode = node => {
    if (node.hasEvidence) inspectSource(node.id);
    else if (!node.historical) { const artifactId = node.artifactId || (node.type === 'artifact' ? node.id : null); if (artifactId) onOpenArtifact?.(artifactId, node.objectId || null); }
  };
  const renderNode = nodeId => { const node = nodes.get(nodeId); const artifactId = node?.artifactId || (node?.type === 'artifact' ? node.id : null); return node?.hasArchitectureEvidence ? <button className="text-indigo-700 underline text-left" onClick={() => inspectSource(nodeId)}>{nodeLabel(node)}</button> : artifactId && !node.historical ? <button className="text-indigo-700 underline text-left" onClick={() => onOpenArtifact(artifactId, node.objectId || (node.type === 'artifact' ? null : node.id))}>{nodeLabel(node)}</button> : <span>{nodeLabel(node) || nodeId}</span>; };
  const download = (backup = false) => action(async () => {
    const contents = await exportEngineeringProject(id, { includeHistory: backup });
    const blob = backup ? artifactJsonBlob(contents) : new Blob([engineeringProjectReport(contents)], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${program.title.replace(/[^a-z0-9_-]+/gi, '-')}.${backup ? 'json' : 'html'}`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  return <div className="artifact-editor" data-project-state={program.state}>
    {showTraceSettings && <ProjectTraceabilitySettings program={program} onClose={() => setShowTraceSettings(false)} />}
    {traceSource && <Modal title="Architecture source trace" onClose={() => { sourceRequest.current?.abort(); setTraceSource(null); }}>
      {traceSource.progress ? <TablePreparationProgress label={traceSource.progress.stage} progress={traceSource.progress.percent} />
        : traceSource.error ? <p role="alert">{traceSource.error}</p> : <ArchitectureEvidence source={traceSource.source} manifest={traceSource.manifest} />}</Modal>}
    {showDetails && <DocumentDetailsDialog key={id} meta={program} onClose={() => setShowDetails(false)} />}
    {showSources && <ArchitectureSourcesDialog meta={program} onClose={() => setShowSources(false)} onSaved={() => { void generate(false); }} />}
    <header className="artifact-header"><div><h2 title={program.title}>{program.title}</h2></div>
      <ArtifactActionsPopover key={id} primary label="Project actions" status={run.running ? 'Generating project…' : undefined}>
        {closeActions => <>
          <div className="design-actions-list">
            <button disabled={busy} onClick={() => { closeActions(); setShowDetails(true); }}>Edit details</button>
            {!records.some(record => record.meta.templateId === 'architecture') && !!program.config.architectureSources?.length && <button disabled={busy} onClick={() => { closeActions(); action(() => addProjectArchitecture(id, program.version)); }}>Add Architecture artifact</button>}
            {program.state === 'ready' && <button disabled={busy} onClick={() => { closeActions(); setReview(true); setTab('Traceability'); }}>Review project proposal</button>}
            {run.running ? <button onClick={() => { closeActions(); pauseGenerationRun(runKey); }}>Pause project generation</button> : !['ready', 'accepted'].includes(program.state) && <button onClick={() => { closeActions(); generate(false); }} disabled={busy}>Generate / resume project</button>}
          </div>
          <DesignActionGroup label="Generation and sources">
            <button disabled={busy} onClick={() => { closeActions(); generate(true); }}>Generate fresh update</button>
            {records.some(record => !isSafetyArtifact(record.meta.templateId)) && <button disabled={busy} onClick={() => { closeActions(); setShowSources(true); }}>Source diagrams</button>}
            {extraCodeHandoffDocuments(program).length > 0 && <button disabled={busy} onClick={() => {
              closeActions(); action(() => moveExtraCodeHandoffDocuments(id, program.version));
            }}>Move extra generated artifacts to library</button>}
          </DesignActionGroup>
          <DesignActionGroup label="Traceability">
            <button onClick={() => { closeActions(); setShowTraceSettings(true); }}>Project traceability profile</button>
            <button disabled={busy} onClick={() => { closeActions(); window.dispatchEvent(new CustomEvent('xhandle:create-traceability-matrix', { detail: program })); }}>Create traceability matrix</button>
          </DesignActionGroup>
          <DesignActionGroup label="Export">
            <button disabled={busy} onClick={() => { closeActions(); download(); }}>Export project and traceability</button>
            <button disabled={busy} onClick={() => { closeActions(); download(true); }}>Download project backup (JSON)</button>
          </DesignActionGroup>
          <div className="design-actions-list"><button className="danger" disabled={busy} onClick={() => { closeActions(); setConfirmDelete(true); }}>Delete project</button></div>
        </>}
      </ArtifactActionsPopover>
    </header>

    <div className="artifact-status">
    {program.description && <details><summary>Description</summary><p className="artifact-body">{program.description}</p></details>}
    <details className="project-owner-details"><summary>Derived from {program.ownerProjects.map(owner => ownerLabel(owner)).join(', ')}</summary>{program.ownerProjects.map(owner => <p key={ownerKey(owner)}>{ownerLabel(owner)} · {owner.workspaceType === 'code-architecture' ? 'Code-based architecture' : 'Project diagrams'}</p>)}</details>
    {(error || run.error || program.error) && <p role="alert" className="artifact-error">{error || run.error || program.error}</p>}

    </div>
      {run.running && <div className="my-2 rounded border border-indigo-200 bg-white/70 p-3" aria-label="Project generation progress">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><strong className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-indigo-600 animate-pulse" aria-hidden="true" />{generationStageLabel(run.details?.stage)}</strong><span>{generationProgressSummary(run.details)}</span></div>
        {run.details?.documentTitle && <p className="mt-1 text-sm">Document {run.details.documentIndex} of {run.details.totalDocuments}: <button className="underline text-indigo-700" onClick={() => onOpenArtifact(run.details.artifactId)}>{run.details.documentTitle}</button>{run.details.sectionTitle ? ` · ${run.details.sectionTitle}` : ''}{run.details.partTitle ? ` · ${run.details.partTitle}` : ''}</p>}
        {!!run.details?.totalSections && <progress className="mt-2 h-2 w-full accent-indigo-600" aria-label="Saved project sections" value={run.details.completedSections || 0} max={run.details.totalSections} />}
        {run.details?.retryReason && <p className="mt-1 text-xs text-amber-800">{run.details.retryReason}{run.details.retryDelaySeconds ? ` · retrying in ${run.details.retryDelaySeconds} seconds` : ''}. Saved work is retained.</p>}
      </div>}
    {review && program.state === 'ready' && <section className="artifact-proposal-controls" aria-label="Project proposal review">
      <div><strong>Review project proposal</strong><p>Inspect the document set, supporting sources and unresolved traceability before accepting.</p></div>
      <div className="artifact-actions"><button onClick={() => setReview(false)}>Close review</button><button className="primary" disabled={busy || !trace} onClick={() => action(async () => { await acceptEngineeringProject(id, program.version, program.runToken); setReview(false); })}>Accept complete project</button></div>
    </section>}
    <div className="flex items-center flex-wrap">
      <div className="project-view-tabs inline-flex rounded border my-3">{['Documents', 'Traceability'].map(value => <button key={value} aria-pressed={tab === value} className={`px-3 py-2 ${tab === value ? 'bg-gray-900 text-white' : ''}`} onClick={() => setTab(value)}>{value}</button>)}</div>
      {tab === 'Traceability' && <div className="project-trace-view-switch" role="group" aria-label="Traceability view">{['diagram', 'table'].map(value => <button key={value} aria-pressed={traceView === value} onClick={() => setTraceView(value)}>{value === 'diagram' ? 'Diagram' : 'Table'}</button>)}</div>}
    </div>
    <div className="design-view-scroll" data-view={tab === 'Traceability' && traceView === 'diagram' ? 'trace-diagram' : undefined} role="region" aria-label="Project content" tabIndex={0}>
    {tab === 'Documents' && <div className="overflow-auto rounded border"><table className="w-full text-sm"><thead className="bg-gray-50 text-left"><tr><th className="p-3">Document</th><th>Scope</th><th>Saved draft sections</th><th>Accepted revision</th><th>Source status</th></tr></thead><tbody>{records.map(record => <tr key={record.meta.id} className={`border-t ${run.running && run.details?.artifactId === record.meta.id ? 'bg-indigo-50' : ''}`}><td className="p-3"><button className="text-indigo-700 underline" onClick={() => onOpenArtifact(record.meta.id)}>{record.meta.title}</button></td><td>{record.meta.config.unallocatedSoftware ? 'Unallocated' : record.meta.config.csciScope ? csciMappingLabel(record.meta.config.csciScope.csciKeys[0]) : record.meta.config.subsystem || [record.meta.config.endpointA, record.meta.config.endpointB].filter(Boolean).join(' ↔ ') || record.meta.config.system}</td><td>{record.meta.draftSummary ? `${Math.min(record.meta.draftSummary.completedSections, getTemplate(record.meta.templateId, record.meta.config).sections.length)} / ${getTemplate(record.meta.templateId, record.meta.config).sections.length}${record.meta.draftSummary.partialParts ? ` · ${record.meta.draftSummary.partialParts} partial parts saved` : ''} · ${record.meta.draftSummary.reviewWarning || (record.meta.draftSummary.gaps ? `draft · ${record.meta.draftSummary.gaps} evidence gaps` : record.meta.draftSummary.state)}${record.meta.draftSummary.repositoryScan ? ` · ${record.meta.draftSummary.repositoryScan.files} repository files${record.meta.draftSummary.repositoryScan.unavailable ? ' · some reads unavailable' : ''}` : ''}` : '—'}</td><td>{record.meta.revision || '—'}</td><td>{record.meta.freshness}</td></tr>)}</tbody></table></div>}
    {tab === 'Traceability' && !trace && (traceError ? <div role="alert"><p>{traceError}</p><button onClick={() => setTraceRetry(value => value + 1)}>Retry loading traceability</button></div> : <TablePreparationProgress label={traceProgress.stage} progress={traceProgress.percent} />)}
    {tab === 'Traceability' && trace && traceView === 'diagram' && <ProjectTraceabilityDiagram key={id} graph={graph} records={records} labelForNode={nodeLabel} onOpenNode={openTraceNode} />}
    {tab === 'Traceability' && trace && traceView === 'table' && <><p className="my-2">{graph.nodes.length} nodes · {graph.links.length} links · {graph.gaps.length} unresolved coverage items</p><p className="text-sm text-gray-600">“Uses drafting input” records document dependencies. “Refines” links cite specific source objects. Ownership links identify the selected source projects; they do not establish verification or compliance.</p><label className="block my-3">Filter traceability<input className="block border rounded p-2 w-full" value={filter} onChange={e => { setFilter(e.target.value); setLimit(100); }} /></label><div className="overflow-auto rounded border"><table className="w-full text-sm"><thead className="bg-gray-50 text-left"><tr><th className="p-3">From</th><th>Relationship</th><th>To</th></tr></thead><tbody>{edges.slice(0, limit).map(edge => <tr className="border-t" key={edge.id}><td className="p-3">{renderNode(edge.from)}</td><td className="p-3">{relationshipLabel(edge.type)}</td><td className="p-3">{renderNode(edge.to)}</td></tr>)}</tbody></table></div>{edges.length > limit && <button className="border rounded p-2" onClick={() => setLimit(limit + 100)}>Show more links</button>}
      {!!graph.gaps.length && <PagedDetails title={`Unresolved traceability and evidence (${graph.gaps.length})`} items={graph.gaps} renderItem={(gap, index) => <p key={index}><button className="underline" onClick={() => onOpenArtifact(gap.artifactId, gap.objectId)}>{gap.message}</button></p>} />}</>}
    </div>
    {confirmDelete && <div className="artifact-modal" role="dialog" aria-modal="true" aria-label="Delete systems engineering project"><DesignDialogForm className="artifact-form" as="div" footer={<div className="artifact-actions"><button onClick={() => setConfirmDelete(false)}>Cancel</button><button disabled={busy} onClick={() => action(async () => { await deleteEngineeringProject(id); onDeleted(); })}>Delete complete project</button></div>}><h2>Delete {program.title}?</h2><p>This removes its generated documents, revisions and drafts. Owning projects and source modules are retained.</p></DesignDialogForm></div>}
  </div>;
}
