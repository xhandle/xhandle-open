import { defaultArchitectureKind } from './architectureSources';
import './engineeringProjectSetup.css';
import '../../scenario-catalog/sourceSelectionTable.css';
import { csciSoftwareArtifacts } from './codeCsciSources';
import ScenarioSourcePicker from '../../scenario-catalog/ScenarioSourcePicker';
import DesignDialogForm from '../../requirements/components/DesignDialogForm';
import { DesignSaveProgress, useDesignSaveActivity } from './DesignSaveActivity';
import { ProfileSelect } from '../traceability/TraceabilityProfilesDialog';
import { defaultSelection } from '../traceability/traceabilityRepository';
import { folderDestinations } from './folderDestinations';
import ArchitectureSourcePicker, { ArchitectureKindSelect } from './ArchitectureSourcePicker';
import React, { useEffect, useRef, useState } from 'react';
import { saveFolders } from '../../requirements/actions/requirementsState';
import { CREATABLE_ARTIFACT_TEMPLATES as ARTIFACT_TEMPLATES, getTemplate, newId } from './artifactModel';
import { availableProjects, ownerKey, readArray } from './artifactSources';
import { createEngineeringProject } from './engineeringProjectRepository';
import { startEngineeringProjectGeneration } from './engineeringProjectGeneration';
import { requirementDerivationMode, requirementPrerequisites, upstreamRequirementTemplate } from './requirementDerivation';

const makeDocument = template => ({ key: newId(), templateId: template.id, title: template.name, subsystem: '', endpointA: '', endpointB: '' });

export default function EngineeringProjectDialog({ activeFolderId, onClose, onCreated, libraryProjects = [] }) {
  const [catalog, setCatalog] = useState(() => { try { return { projects: availableProjects(), folders: readArray('xhandle:req-projects') }; } catch (error) { return { projects: [], folders: [], error: error.message }; } });
  const dialogRef = useRef(null);
  const [step, setStep] = useState(0);
  const [sourcePanel, setSourcePanel] = useState('projects');
  const [documentPanel, setDocumentPanel] = useState('types');
  useEffect(() => { const body = dialogRef.current?.querySelector('.design-dialog-body'); if (body) body.scrollTop = 0; }, [step, sourcePanel, documentPanel]);
  const [projectQuery, setProjectQuery] = useState('');
  const [projectArea, setProjectArea] = useState('all');
  const [projectPage, setProjectPage] = useState(0);
  const matchingProjects = catalog.projects.filter(project => project.name.toLowerCase().includes(projectQuery.toLowerCase()) && (projectArea === 'all' || project.workspaceType === projectArea));
  const projectPages = Math.max(1, Math.ceil(matchingProjects.length / 50));
  const currentProjectPage = Math.min(projectPage, projectPages - 1);
  const [name, setName] = useState('');
  const [system, setSystem] = useState('');
  const systemName = system.trim() || name.trim();
  const [folderId, setFolderId] = useState(activeFolderId || '');
  const [newFolder, setNewFolder] = useState(null);
  const [owners, setOwners] = useState([]);
  const [traceabilityProfile, setTraceabilityProfile] = useState(defaultSelection);
  const [architectureSources, setArchitectureSources] = useState([]);
  const [documentItems, setArtifacts] = useState(() => ['conops', 'system-spec'].map(id => makeDocument(getTemplate(id))));
  const artifacts = documentItems.map(item => item.templateId === 'architecture' && !item.architectureKind ? { ...item, architectureKind: defaultArchitectureKind(architectureSources) } : item);
  const [error, setError] = useState(catalog.error || '');
  const [busy, setBusy] = useState(false);
  const save = useDesignSaveActivity();
  const csciArtifacts = csciSoftwareArtifacts(architectureSources);
  const documentCount = csciArtifacts.length ? artifacts.filter(item => item.templateId !== 'software-spec').length + csciArtifacts.length : artifacts.length;
  const mode = requirementDerivationMode({ architectureSources, owners });
  useEffect(() => setArtifacts(items => {
    const next = requirementPrerequisites(items, { requirementDerivation: mode });
    return next.length === items.length ? items : next.map(item => item.key ? item : makeDocument(getTemplate(item.templateId)));
  }), [mode]);
  useEffect(() => { if (documentPanel !== 'types' && (!artifacts.some(item => item.templateId === documentPanel) || (documentPanel === 'software-spec' && csciArtifacts.length))) setDocumentPanel('types'); }, [artifacts, documentPanel, csciArtifacts.length]);
  const changeItem = (key, patch) => setArtifacts(items => items.map(item => item.key === key ? { ...item, ...patch } : item));
  const toggleDocument = (template, checked) => setArtifacts(items => {
    if (!checked) {
      const removed = new Set([template.id]);
      for (let index = 0; index < items.length; index++) for (const item of items) if (removed.has(upstreamRequirementTemplate({ ...item, requirementDerivation: mode }))) removed.add(item.templateId);
      return items.filter(item => !removed.has(item.templateId));
    }
    const next = [...items, makeDocument(template)];
    return requirementPrerequisites(next, { requirementDerivation: mode }).map(item => item.key ? item : makeDocument(getTemplate(item.templateId)));
  });
  const toggleOwner = project => {
    const key = ownerKey(project), selected = owners.some(owner => ownerKey(owner) === key);
    setOwners(selected ? owners.filter(owner => ownerKey(owner) !== key) : [...owners, { id: project.id, workspaceType: project.workspaceType }]);
    if (selected) setArchitectureSources(items => items.filter(item => !(item.projectId === project.id && item.workspaceType === project.workspaceType)));
  };
  const createDestination = () => {
    setError('');
    try {
      const name = newFolder.name.trim();
      if (!name || name.length > 200) throw new Error('Enter a folder name (up to 200 characters).');
      const folders = readArray('xhandle:req-projects');
      if (newFolder.parentId && !folders.some(folder => folder.id === newFolder.parentId)) throw new Error('The parent folder is unavailable.');
      const folder = { id: `FOL-${newId()}`, name, parentId: newFolder.parentId || null, modules: [], roles: { Owner: [], Editor: [], Viewer: [] }, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      saveFolders([...folders, folder], { source: 'engineering-project-dialog', folderId: folder.id });
      setCatalog(current => ({ ...current, folders: [...folders, folder] }));
      setFolderId(folder.id); setNewFolder(null);
    } catch (error) { setError(error.message); }
  };
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    const controls = step === 3 ? event.currentTarget : event.currentTarget.querySelector(`[data-setup-step="${step}"]`);
    const invalid = [...controls.querySelectorAll('input,select')].find(input => !input.checkValidity());
    if (invalid) { const documentType = invalid.closest('[data-document-type]')?.dataset.documentType; if (documentType) setDocumentPanel(documentType); setStep(Number(invalid.closest('[data-setup-step]')?.dataset.setupStep || 0)); setError('Complete the required fields before creating your project.'); return; }
    if ((step === 1 || step === 3) && (!owners.length || architectureSources.some(source => source.workspaceType === 'code-architecture' && !source.csciKeys?.length))) { setStep(1); setSourcePanel(!owners.length ? 'projects' : 'scope'); setError('Choose an owning project and select CSCIs for each included code architecture.'); return; }
    if (step === 1 && sourcePanel === 'projects') { setSourcePanel('scope'); setError(''); return; }
    if (step < 3) { setError(''); setStep(step + 1); return; }
    setBusy(true); setError('');
    try {
      const id = await save.run({ title: 'Saving engineering project', name }, onProgress =>
        createEngineeringProject({ name, system: systemName, folderId, owners, architectureSources, artifacts, traceabilityProfile }, { onProgress, deferSourceCapture: true }));
      if (id) {
        startEngineeringProjectGeneration(id, name.trim());
        onCreated(id);
        onClose();
      }
    }
    catch (error) { setError(error.message); } finally { setBusy(false); }
  };
  const steps = ['Project', 'Sources', 'Documents', 'Review'];
  const plannedDocuments = [...artifacts.filter(item => !csciArtifacts.length || item.templateId !== 'software-spec'), ...csciArtifacts];
  return <div ref={dialogRef} className="artifact-modal" role="dialog" aria-modal="true" aria-label="Generate systems engineering project"><DesignDialogForm noValidate className="artifact-form engineering-setup" onSubmit={submit}
    header={<><div className="setup-heading"><div><span className="setup-eyebrow">DESIGN MANAGEMENT</span><h2>Create an engineering project</h2><p>Define your scope. Build a connected set of engineering documents.</p></div><button type="button" aria-label="Close setup" disabled={busy} onClick={onClose}>×</button></div>
      <nav className="setup-steps" aria-label="Project setup steps">{steps.map((label,index) => <button type="button" key={label} disabled={busy} aria-current={step === index ? 'step' : undefined} onClick={() => {setStep(index);setError('');}}><span>{index+1}</span>{label}</button>)}</nav></>}
    footer={<><DesignSaveProgress save={save} /><div className="setup-footer"><span>{owners.length} projects · {csciArtifacts.length} CSCIs · {documentCount} documents</span><div className="artifact-actions"><button type="button" disabled={busy} onClick={onClose}>Cancel</button>{step > 0 && <button type="button" disabled={busy} onClick={() => setStep(step-1)}>Back</button>}<button type="submit" className="primary" hidden={step === 3}>{step === 1 && sourcePanel === 'projects' ? 'Configure sources →' : step === 2 ? 'Review project →' : 'Continue →'}</button><button className="primary" hidden={step !== 3} disabled={busy || !documentCount || documentCount > 24}>{busy ? 'Creating…' : 'Create systems engineering project'}</button></div></div></>}>
    {error && <p role="alert" className="artifact-error">{error}</p>}
    <section data-setup-step="0" hidden={step !== 0}><h3>Give your project a home</h3><p>Name the project and choose where its documents will live.</p>
    <label>Project name<input required maxLength={200} value={name} onChange={e => setName(e.target.value)} /></label>
    <details className="setup-system-override"><summary>Use a different system name</summary><p>By default, documents use the project name as the system name.</p><label>System name (optional)<input maxLength={200} placeholder={name || 'Same as project name'} value={system} onChange={e => setSystem(e.target.value)} /></label></details>
    <ProfileSelect value={traceabilityProfile} onChange={setTraceabilityProfile} />
    <div className="artifact-fields"><label>Destination folder<select required value={folderId} onChange={e => setFolderId(e.target.value)}><option value="">Choose folder</option>{folderDestinations(catalog.folders, libraryProjects).map(folder => <option key={folder.id} value={folder.id}>{folder.path}</option>)}</select></label></div>
    <button type="button" disabled={busy} onClick={() => setNewFolder({ name: '', parentId: folderId })}>Create destination folder</button>
    {newFolder && <fieldset><legend>New destination folder</legend><label className="block my-2">Folder name<input autoFocus maxLength={200} value={newFolder.name} onChange={e => setNewFolder({ ...newFolder, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); createDestination(); } }} /></label><label className="block my-2">Parent folder<select value={newFolder.parentId} onChange={e => setNewFolder({ ...newFolder, parentId: e.target.value })}><option value="">Top level</option>{folderDestinations(catalog.folders, libraryProjects).map(folder => <option key={folder.id} value={folder.id}>{folder.path}</option>)}</select></label><div className="artifact-actions"><button type="button" disabled={busy || !newFolder.name.trim()} onClick={createDestination}>Create folder</button><button type="button" onClick={() => setNewFolder(null)}>Cancel new folder</button></div></fieldset>}
    </section>
    <section data-setup-step="1" hidden={step !== 1}><div className="setup-section-nav" aria-label="Source configuration"><button type="button" aria-pressed={sourcePanel === 'projects'} onClick={() => setSourcePanel('projects')}>1. Projects <span>{owners.length} selected</span></button><button type="button" aria-pressed={sourcePanel === 'scope'} onClick={() => setSourcePanel('scope')}>2. Repositories &amp; CSCIs <span>{architectureSources.some(source => source.workspaceType === 'code-architecture' && !source.csciKeys?.length) ? 'Needs configuration' : `${architectureSources.length} sources · ${csciArtifacts.length} CSCIs`}</span></button></div>
    <div hidden={sourcePanel !== 'projects'}>
    <fieldset className="setup-project-list" aria-label="Owning source projects">
    <div className="setup-source-filters"><label className="setup-search">Find projects<input type="search" value={projectQuery} placeholder="Search by project name…" onChange={event => {setProjectQuery(event.target.value);setProjectPage(0);}} /></label><label className="setup-search">Source area<select value={projectArea} onChange={event => {setProjectArea(event.target.value);setProjectPage(0);}}><option value="all">All source areas</option><option value="code-architecture">Code-Based Architecture</option><option value="functional">Projects</option></select></label></div>
    <div className="artifact-source-picker selection-table-wrap"><table className="selection-table" aria-label="Source projects"><thead><tr><th scope="col" className="selection-check-column">Include</th><th scope="col">Project</th><th scope="col">Source area</th></tr></thead><tbody>{matchingProjects.slice(currentProjectPage*50,(currentProjectPage+1)*50).map(project => {
      const selected=owners.some(owner => ownerKey(owner) === ownerKey(project));
      const area=project.workspaceType === 'code-architecture' ? 'Code-Based Architecture' : 'Projects';
      const inputId='source-project-'+encodeURIComponent(ownerKey(project));
      return <tr key={ownerKey(project)} data-selected={selected}><td><input id={inputId} aria-label={`Include ${project.name} from ${area}`} type="checkbox" checked={selected} onChange={() => toggleOwner(project)} /></td><td><label htmlFor={inputId}>{project.name}</label></td><td><span className={`source-area-badge ${project.workspaceType === 'code-architecture' ? 'source-area-code' : 'source-area-project'}`}>{area}</span></td></tr>;
    })}</tbody></table></div>
    {!matchingProjects.length && <p>No projects match your search.</p>}
    {projectPages > 1 && <div className="setup-pagination"><button type="button" disabled={!currentProjectPage} onClick={() => setProjectPage(currentProjectPage-1)}>Previous projects</button><span>{currentProjectPage+1} / {projectPages}</span><button type="button" disabled={currentProjectPage+1 === projectPages} onClick={() => setProjectPage(currentProjectPage+1)}>Next projects</button></div>}
    </fieldset>
    </div><div hidden={sourcePanel !== 'scope'}><ArchitectureSourcePicker owners={owners} value={architectureSources} onChange={setArchitectureSources} showScopeFields={false} /></div>
    </section>
    <section data-setup-step="2" data-document-panel={documentPanel} hidden={step !== 2}>
    <div className="setup-documents-heading" hidden={documentPanel !== 'types'}><h3>Choose your documents</h3><p>Select the artifacts to create. Use Scenarios or Settings to customize an included document.</p></div>
    <fieldset><legend className="setup-visually-hidden">Artifacts to generate</legend><div hidden={documentPanel !== 'types'}>
      <div className="artifact-actions"><button type="button" onClick={() => setArtifacts(items => [...items, ...ARTIFACT_TEMPLATES.filter(template => !items.some(item => item.templateId === template.id)).map(makeDocument)])}>Select all document types</button><button type="button" onClick={() => setArtifacts([])}>Clear selection</button></div>
      <div className="selection-table-wrap"><table className="selection-table" aria-label="Document types"><thead><tr><th scope="col">Document type</th><th scope="col">Configuration</th></tr></thead><tbody>{ARTIFACT_TEMPLATES.map(template => {
        const automatic=template.id === 'software-spec' && csciArtifacts.length > 0;
        const selected=automatic || artifacts.some(item => item.templateId === template.id);
        return <tr key={template.id} data-selected={selected}><td><label><input type="checkbox" disabled={automatic} checked={selected} onChange={e => toggleDocument(template,e.target.checked)} /> {template.name}</label></td><td>{automatic ? <span>{csciArtifacts.length} documents · one per selected CSCI{csciArtifacts.some(item => item.templateId === 'interface-spec') && ' (external scopes use interface requirements)'}<br/><small>Available safety requirements included</small></span> : selected ? <button type="button" aria-label={`Configure ${template.name}`} aria-expanded={documentPanel === template.id} onClick={() => setDocumentPanel(documentPanel === template.id ? 'types' : template.id)}>{template.id === 'conops' ? `Scenarios (${artifacts.filter(item => item.templateId === template.id).reduce((count,item) => count+(item.scenarioSources?.length || 0),0)})` : 'Settings'}</button> : <span className="setup-not-included">Not included</span>}</td></tr>;
      })}</tbody></table></div>
      </div>{ARTIFACT_TEMPLATES.filter(template => !(template.id === 'software-spec' && csciArtifacts.length)).filter(template => artifacts.some(item => item.templateId === template.id)).map(template => <div key={template.id} data-document-type={template.id} hidden={documentPanel !== template.id} className="setup-document-editor"><div className="setup-editor-heading"><h3>{template.name}</h3><button type="button" onClick={() => setDocumentPanel('types')}>Back to documents</button></div>
        {artifacts.filter(item => item.templateId === template.id).map((item, index, instances) => <div key={item.key} className="setup-document-instance py-2"><label>Document title<input required maxLength={200} value={item.title} onChange={e => changeItem(item.key, { title: e.target.value })} /></label>
          {template.id === 'conops' && <ScenarioSourcePicker value={item.scenarioSources || []} onChange={scenarioSources => changeItem(item.key, {scenarioSources})}/>}
          {template.id === 'architecture' && <ArchitectureKindSelect value={item.architectureKind} onChange={architectureKind => changeItem(item.key, { architectureKind })} />}
          {template.scope === 'subsystem' && <label>Subsystem<input required value={item.subsystem} onChange={e => changeItem(item.key, { subsystem: e.target.value })} /></label>}
          {template.scope === 'interface' && <div className="artifact-fields"><label>Endpoint A<input required value={item.endpointA} onChange={e => changeItem(item.key, { endpointA: e.target.value })} /></label><label>Endpoint B<input required value={item.endpointB} onChange={e => changeItem(item.key, { endpointB: e.target.value })} /></label></div>}
          {instances.length > 1 && <button type="button" onClick={() => setArtifacts(items => items.filter(row => row.key !== item.key))}>Remove instance {index + 1}</button>}
        </div>)}
        {(template.scope === 'subsystem' || template.scope === 'interface' || template.scope === 'architecture') && <button type="button" disabled={artifacts.length >= 24} onClick={() => setArtifacts(items => [...items, makeDocument(template)])}>Add another {template.scope} — {template.name}</button>}
      </div>)}

    </fieldset></section>
    <section data-setup-step="3" hidden={step !== 3}><h3>Ready to create</h3><p>Your documents will retain links to their selected architecture and evidence.</p>
      <div className="setup-review-summary"><div><small>PROJECT</small><strong>{name || 'Not named yet'}</strong>{system.trim() && systemName !== name.trim() && <span>System: {systemName}</span>}</div><div><small>DESTINATION</small><strong>{folderDestinations(catalog.folders, libraryProjects).find(folder => folder.id === folderId)?.path || 'Choose a folder'}</strong></div></div>
      <h4>{documentCount} documents selected</h4><div className="selection-table-wrap"><table className="selection-table" aria-label="Documents to create"><thead><tr><th scope="col">Document</th><th scope="col">Scope</th></tr></thead><tbody>{plannedDocuments.map((item,index) => <tr key={item.key || index}><td>{item.title || getTemplate(item.templateId).name}</td><td>{item.csciScope ? JSON.parse(item.csciScope.csciKeys[0]).join(' / ') : getTemplate(item.templateId).name}</td></tr>)}</tbody></table></div>
      {documentCount > 24 && <p role="alert" className="artifact-error">Select fewer CSCIs or documents. A project supports up to 24 artifacts.</p>}
      <p className="setup-review-note">Creating the project starts document generation. Follow its progress in Activities.</p>
    </section>
  </DesignDialogForm></div>;
}
