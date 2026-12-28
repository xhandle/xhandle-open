import { captureLiveSources } from '../design-management/artifacts/artifactSources';
import { generateArtifact } from '../design-management/artifacts/artifactGeneration';
import { generationRunState, startGenerationRun } from '../design-management/artifacts/generationRuns';
import { ENGINEERING_PROJECT_TYPE } from '../design-management/artifacts/engineeringProjectModel';
import { makeArtifactJob, loadArtifact, readArtifactStorage, writeArtifactStorage } from '../design-management/artifacts/artifactRepository';
import { reconcileArtifactJob, priorArtifactJob } from '../design-management/artifacts/incrementalArtifactJob';
import { putArtifactJob } from '../design-management/artifacts/artifactJobSummary';
import { getTemplate, newId } from '../design-management/artifacts/artifactModel';
import { readCodeCsciCatalog, resolveCodeCsciSource } from '../design-management/artifacts/codeCsciSources';
import { requestArtifactWorker } from '../design-management/artifacts/requestArtifactWorker';
import { CODE_REQUIREMENT_IMPORT } from '../design-management/artifacts/requirementDerivation';
import { isSafetyArtifact } from '../design-management/artifacts/safetyArtifactTypes';
import { requirementCsciKeys } from '../code-architecture-assurance/requirementCsciMapping';
import { checkWorkAbort } from '../code-architecture-context/functionalWorkScheduler';

function linkedToSource(item, projectId, repoId, includeHazardDocuments) {
  const config = item.config || {};
  const requirementSource = config.codeRequirementSource;
  if (requirementSource?.projectId === projectId && requirementSource.repoId === repoId) return true;
  if (includeHazardDocuments && isSafetyArtifact(config.templateId) &&
      (config.ownerProjects || [config]).some(owner => owner.workspaceType === 'code-architecture' && (owner.id || owner.projectId) === projectId)) return true;
  return [...(config.architectureSources || []), config.csciScope].some(source =>
    source?.workspaceType === 'code-architecture' && source.projectId === projectId && source.repoId === repoId);
}

async function updateCodeHandoffScope(tx, program, source, keys) {
  const store = tx.objectStore('metadata'), jobs = tx.objectStore('jobs');
  const sameSource = item => item?.workspaceType === source.workspaceType && item.projectId === source.projectId && item.repoId === source.repoId;
  const allSources = sources => (sources || []).map(item => sameSource(item) ? { ...item, csciKeys:keys } : item);
  const config = { ...program.config, architectureSources: allSources(program.config.architectureSources) };
  const softwareKeys = new Set(requirementCsciKeys({ csciKeys: keys }));
  const removed = new Set();
  const members = [];
  for (const member of program.members) {
    const existing = await store.get(member.id);
    if (!existing || existing.deleted) throw new Error('A linked Design Management document is missing.');
    if (member.config.templateId === 'software-spec' && sameSource(member.config.csciScope)) {
      const key = member.config.csciScope.csciKeys[0];
      if (!softwareKeys.has(key)) {
        const { programId, dependsOn, ...archived } = existing;
        const { programId: configProgram, ...archiveConfig } = existing.config;
        const job = await jobs.get(member.id);
        const draftCheckpoint = job ? { token:newId(), version:job.version + 1 } : null;
        if (job) await jobs.put({ ...job, ...draftCheckpoint, projectId:archiveConfig.projectId,
          workspaceType:archiveConfig.workspaceType, programRunToken:null });
        await store.put({ ...archived, projectId:archiveConfig.projectId, workspaceType:archiveConfig.workspaceType,
          config:archiveConfig, draftCheckpoint, assuranceScopeRetired:true });
        removed.add(member.id);
        continue;
      }
      softwareKeys.delete(key);
      members.push(member);
      continue;
    }
    const memberConfig = {
      ...member.config, architectureSources: allSources(member.config.architectureSources),
      ...(member.config.templateId === 'system-spec' && member.config.codeRequirementSource?.repoId === source.repoId
        ? { codeScopeKeys:keys } : {}),
    };
    await store.put({ ...existing, config:memberConfig });
    members.push({ ...member, config:memberConfig });
  }
  for (const key of softwareKeys) {
    const [, name] = JSON.parse(key);
    const csciScope = { ...source, csciKeys:[key], abstraction:'csci' };
    const memberConfig = {
      title: `${name.slice(0, 175)} — Software Requirements`, templateId:'software-spec', csciScope,
      codeRequirementSource:{ projectId:source.projectId, repoId:source.repoId }, architectureSources:[],
      projectId:source.projectId, workspaceType:source.workspaceType, ownerProjects:program.ownerProjects,
      programId:program.id, system:config.system, folderId:program.folderId, requirementDerivation:CODE_REQUIREMENT_IMPORT,
      sources:[], notes:'', projectNotes:{},
    };
    const id = newId(), template = getTemplate('software-spec');
    await store.add({ id, programId:program.id, projectId:program.id, workspaceType:'systems-engineering',
      folderId:program.folderId, title:memberConfig.title, templateId:template.id, templateVersion:template.version,
      config:memberConfig, revision:0, dependsOn:[], freshness:'pending', updatedAt:new Date().toISOString() });
    members.push({ id, config:memberConfig, dependsOn:[] });
  }
  return { ...program, config, members:members.map(member => ({
    ...member, dependsOn:(member.dependsOn || []).filter(id => !removed.has(id)),
  })) };
}

async function prepareProject(id, revision, handoff, verifyArchitecture) {
  let keys;
  if (handoff) {
    const groups = typeof Worker === 'undefined' ? await readCodeCsciCatalog(handoff, localStorage, { signal:handoff.signal })
      : await requestArtifactWorker('csci-catalog', { keys:resolveCodeCsciSource(handoff).keys }, { signal:handoff.signal });
    keys = groups.map(group => group.key);
    if (!keys.length) throw new Error('No saved software configuration items are available for the architecture artifact.');
    await verifyArchitecture();
  }
  return writeArtifactStorage(['metadata', 'jobs'], async tx => {
    const store = tx.objectStore('metadata');
    let project = await store.get(id);
    if (!project || project.deleted || project.recordType !== ENGINEERING_PROJECT_TYPE) return null;
    if (project.assuranceRevision === revision) {
      return ['ready', 'accepted'].includes(project.state) ? null : project;
    }
    if (keys && project.requirementDerivation === CODE_REQUIREMENT_IMPORT &&
        project.config.architectureSources?.some(item => item.workspaceType === handoff.workspaceType &&
          item.projectId === handoff.projectId && item.repoId === handoff.repoId && item.csciKeys?.length)) {
      const { signal, ...source } = handoff;
      const earlier = project.config.architectureSources.find(item => item.projectId === source.projectId && item.repoId === source.repoId);
      if (earlier.csciKeys.length !== keys.length || keys.some(key => !earlier.csciKeys.includes(key))) {
        project = await updateCodeHandoffScope(tx, project, source, keys);
      }
    }
    // All members recheck their live inputs. Existing section checkpoints are
    // reused by the incremental generator where the evidence matches.
    for (const member of project.members) {
      const meta = await store.get(member.id);
      if (meta && !meta.deleted) await store.put({ ...meta, sourceUpdatePending: true });
    }
    const prepared = {
      ...project, assuranceRevision: revision, sourceUpdatesPending: true,
      state: 'paused', runToken: null, error: null, version: project.version + 1,
    };
    await store.put(prepared);
    return prepared;
  });
}

async function prepareDocument(id, revision, signal, verifyArchitecture) {
  const previous = await loadArtifact(id);
  if (previous.meta.assuranceRevision === revision) return previous.job?.state !== 'ready' && Boolean(previous.job);
  // Accepted or completed documents are managed automatically. Leave an
  // unrelated, unfinished manual draft available to its author.
  if (!previous.meta.revision && previous.job?.state !== 'ready') return false;
  const sources = await captureLiveSources(previous.meta.config, localStorage, { signal });
  await verifyArchitecture();
  const prior = priorArtifactJob(previous);
  if (prior?.state === 'ready' && (prior.sources.baseHash || prior.sources.hash) === sources.hash) return false;
  return writeArtifactStorage(['metadata', 'jobs'], async tx => {
    const store = tx.objectStore('metadata');
    const current = await store.get(id);
    if (!current || current.deleted || current.programId || current.revision !== previous.meta.revision ||
        current.draftCheckpoint?.token !== previous.meta.draftCheckpoint?.token ||
        current.draftCheckpoint?.version !== previous.meta.draftCheckpoint?.version ||
        current.updatedAt !== previous.meta.updatedAt) throw new Error('The design document changed during preparation. Retry Continuous Assurance.');
    const job = reconcileArtifactJob(makeArtifactJob(current, sources), prior);
    await store.put({ ...current, assuranceRevision: revision });
    await putArtifactJob(tx, job);
    return job.state !== 'ready';
  });
}

export async function refreshAssuranceDesign({ project, repo, signal, verifyArchitecture, onProgress, revision, engineeringProjectId, includeHazardDocuments }) {
  const metadata = await readArtifactStorage(db => db.getAll('metadata'));
  const linked = metadata.filter(item => !item.deleted && !item.assuranceScopeRetired && linkedToSource(item, project.id, repo.id, includeHazardDocuments));
  const projectIds = new Set(linked.filter(item => item.recordType === ENGINEERING_PROJECT_TYPE || item.programId)
    .map(item => item.programId || item.id));
  if (engineeringProjectId) projectIds.add(engineeringProjectId);
  const standalone = linked.filter(item => item.recordType !== ENGINEERING_PROJECT_TYPE && !item.programId);
  let count = 0;
  const total = projectIds.size + standalone.length;
  for (const id of projectIds) {
    await verifyArchitecture();
    if (generationRunState(`project:${id}`).running) throw new Error('The linked Design Management project is already generating.');
    const completed = count;
    // Preparation has the same lock as the normal Design Management action.
    await startGenerationRun(`project:${id}`, async options => {
      const handoff = id === engineeringProjectId ? { workspaceType:'code-architecture', projectId:project.id, repoId:repo.id, signal:options.signal } : null;
      const pending = await prepareProject(id, revision, handoff, verifyArchitecture);
      if (!pending) return;
      const { generateEngineeringProject } = await import('../design-management/artifacts/engineeringProjectGeneration');
      await generateEngineeringProject(id, { ...options, beforeReady: verifyArchitecture, onProgress: message => {
        options.onProgress(message);
        onProgress({ message, completed, total, engineeringProjectId: id });
      } });
    }, { signal, activity: false });
    count++;
  }
  for (const item of standalone) {
    await verifyArchitecture();
    if (generationRunState(`artifact:${item.id}`).running) throw new Error('The linked design document is already generating.');
    const completed = count;
    await startGenerationRun(`artifact:${item.id}`, async options => {
      if (!await prepareDocument(item.id, revision, options.signal, verifyArchitecture)) return;
      await generateArtifact(item.id, { ...options, onProgress: message => {
        options.onProgress(message);
        onProgress({ message, completed, total });
      } });
    }, { signal, activity: false });
    count++;
  }
  checkWorkAbort(signal);
  return count;
}
