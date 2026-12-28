import { saveFolders } from '../../requirements/actions/requirementsState';
import { checkWorkAbort } from '../../code-architecture-context/functionalWorkScheduler';
import { readArray } from './artifactSources';
import { ARCHITECTURE_KINDS } from './architectureSources';
import { newId } from './artifactModel';
import { readCodeCsciCatalog, resolveCodeCsciSource } from './codeCsciSources';
import { startEngineeringProjectGeneration } from './engineeringProjectGeneration';
import { createEngineeringProject } from './engineeringProjectRepository';
import { readArtifactStorage } from './artifactRepository';
import { ENGINEERING_PROJECT_TYPE } from './engineeringProjectModel';
import { CODE_REQUIREMENT_IMPORT } from './requirementDerivation';
import { requestArtifactWorker } from './requestArtifactWorker';
import { requirementCsciKeys } from '../../code-architecture-assurance/requirementCsciMapping';

function codeArchitectureDestination() {
  const folders = readArray('xhandle:req-projects');
  const existing = folders.find(folder => folder.codeArchitectureHandoff && !folder.parentId && !folder.engineeringProjectId);
  if (existing) return existing.id;
  const now = new Date().toISOString();
  const folder = {
    id: `FOL-${newId()}`, name: 'Code-Based Architecture', parentId: null, codeArchitectureHandoff: true,
    modules: [], roles: { Owner: [], Editor: [], Viewer: [] }, createdAt: now, updatedAt: now,
  };
  saveFolders([...folders, folder], { source: 'code-architecture-handoff', folderId: folder.id });
  return folder.id;
}

export async function createCodeEngineeringProject({ project, repo, signal, verifyArchitecture, onProgress, id }) {
  const owner = { workspaceType: 'code-architecture', id: String(project.id) };
  const codeRequirementSource = { projectId: owner.id, repoId: String(repo.id) };
  const source = { workspaceType: owner.workspaceType, ...codeRequirementSource };
  const existing = id && await readArtifactStorage(db => db.get('metadata', id));
  if (existing) {
    if (existing.deleted || existing.recordType !== ENGINEERING_PROJECT_TYPE || existing.requirementDerivation !== CODE_REQUIREMENT_IMPORT ||
        !existing.config.architectureSources?.some(diagram => diagram.workspaceType === source.workspaceType &&
          diagram.projectId === source.projectId && diagram.repoId === source.repoId)) {
      throw new Error('The Design Management project saved for this run is unavailable.');
    }
    await verifyArchitecture();
    onProgress({ message: 'Resuming the saved Design Management project…', engineeringProjectId: id });
    if (existing.state !== 'ready' && existing.state !== 'accepted') {
      await generateCodeEngineeringProject(id, existing.title, signal, verifyArchitecture, onProgress);
    }
    return id;
  }
  const progress = ({ stage, progressLabel }) => onProgress({ message: [stage, progressLabel].filter(Boolean).join(' · ') });
  onProgress({ message: 'Selecting all saved CSCIs…' });
  const groups = typeof Worker === 'undefined'
    ? await readCodeCsciCatalog(source, localStorage, { signal, onProgress: progress })
    : await requestArtifactWorker('csci-catalog', { keys: resolveCodeCsciSource(source).keys }, { signal, onProgress: progress });
  if (!groups.length) throw new Error('No saved CSCIs are available for the architecture artifact.');
  const codeScopeKeys = groups.map(group => group.key);
  const overview = { templateId: 'architecture', title: ARCHITECTURE_KINDS['code-based'], architectureKind: 'code-based' };
  const softwareSpecifications = requirementCsciKeys({ csciKeys: codeScopeKeys }).map(key => {
    const csciScope = { ...source, csciKeys: [key], abstraction: 'csci' };
    const [, name] = JSON.parse(key);
    return { templateId: 'software-spec', title: `${name.slice(0, 175)} — Software Requirements`, codeRequirementSource, csciScope };
  });
  await verifyArchitecture();
  const system = project.name?.trim() || 'Code-Based Architecture';
  const repoName = repo.repoName || repo.repoId;
  const name = (repoName && repoName !== system ? `${system} — ${repoName}` : system).slice(0, 200);
  const savedId = await createEngineeringProject({
    name, system, folderId: codeArchitectureDestination(), owners: [owner],
    requirementDerivation: CODE_REQUIREMENT_IMPORT,
    architectureSources: [{ ...source, csciKeys: codeScopeKeys, abstraction: 'csci' }],
    artifacts: [
      overview,
      { templateId: 'system-spec', codeRequirementSource, codeScopeKeys },
      ...softwareSpecifications,
    ],
  }, { id, deferSourceCapture: true });
  onProgress({ message: 'Saved the Design Management project. Preparing its artifacts…', engineeringProjectId: savedId });
  await generateCodeEngineeringProject(savedId, name, signal, verifyArchitecture, onProgress);
  return savedId;
}

async function generateCodeEngineeringProject(id, name, signal, verifyArchitecture, onProgress) {
  checkWorkAbort(signal);
  await startEngineeringProjectGeneration(id, name, false, { signal, beforeReady: verifyArchitecture, onProgress: (message, details) => onProgress({
    message, engineeringProjectId: id, completed: details.completedSections, total: details.totalSections,
  }) });
}
