import { readStoredArtifact, readStoredArtifactSourceIdentity } from './artifactRecordStorage';
import { scopedArtifact } from './codeCsciSources';
import { reconcileArtifactJob, priorArtifactJob } from './incrementalArtifactJob';
import { usesCompactEvidence } from './evidenceFingerprint';
import { sameEvidence } from './sameEvidence';
import { createProjectEvidenceHash, PROJECT_EVIDENCE_VERSION } from './projectEvidenceHash';
import { defaultArchitectureKind, ARCHITECTURE_KINDS } from './architectureSources';
import { listArchitecturePresentations } from './architecturePresentation';
import { artifactJobSummary, putArtifactJob, deleteArtifactJob } from './artifactJobSummary';
import { folderProject, libraryParents, libraryDescendants } from '../../requirements/components/designLibraryHierarchy';
import { ARTIFACT_STORES, listRevisions, loadArtifact, loadArtifactContent, makeArtifactJob, moveArtifactInLibrary, publishArtifactRevision, readArtifactStorage, writeArtifactStorage } from './artifactRepository';
import { artifactStorageSnapshot, assertOwner, checkedCapturedSources, captureLiveSources, captureLiveSourceHash, configOwners, ownerKey } from './artifactSources';
import { getTemplate, newId, semanticHash, validateConfig } from './artifactModel';
import { importsCodeRequirements, upstreamRequirementTemplate } from './requirementDerivation';
import { ENGINEERING_PROJECT_TYPE, extraCodeHandoffDocuments, generationMembers, engineeringProjectTrace, planEngineeringProject, projectInputSources, projectUsesDependencyReferences, proposedRevision, sameProjectInputs, systemRequirementDerivation, verifyProjectDraftInputs } from './engineeringProjectModel';

export const listEngineeringProjects = () => readArtifactStorage(async db => (await db.getAll('metadata')).filter(m => m.recordType === ENGINEERING_PROJECT_TYPE && !m.deleted));
export async function loadEngineeringProject(id, { contentOnly = false } = {}) {
  const program = await readArtifactStorage(db => db.get('metadata', id));
  if (!program || program.deleted || program.recordType !== ENGINEERING_PROJECT_TYPE) throw new Error('This systems engineering project no longer exists.');
  const records = [];
  for (const member of program.members) records.push(await (contentOnly ? loadArtifactContent : loadArtifact)(member.id));
  return { program, records };
}
export async function createEngineeringProject(input, { id, onProgress, deferSourceCapture = false } = {}) {
  if (input.traceabilityProfile) await (await import('../traceability/traceabilityRepository')).getProfile(input.traceabilityProfile);
  const program = planEngineeringProject(input, { id });
  const total = program.members.length;
  let step = 0;
  const report = (stage, detail) => onProgress?.({
    stage, step, total, progressLabel: [`${step} of ${total} document sources checked`, detail].filter(Boolean).join(' · '),
  });
  let snapshots;
  if (!deferSourceCapture) {
    report('Preparing document sources');
    snapshots = new Map(await Promise.all(program.members.map(async member => {
      const sources = await captureLiveSources(member.config, localStorage, {
        hashOnly: true,
        reportSaveStages: !!onProgress,
        onProgress: progress => report(progress.stage || 'Reading document sources', [member.config.title, progress.progressLabel].filter(Boolean).join(' · ')),
      });
      step++;
      if (step < total) report('Preparing document sources');
      return [member.id, sources];
    })));
  }
  onProgress?.({ stage: 'Saving the project and its documents', progressLabel: snapshots ? `${total} of ${total} document sources checked` : undefined });
  await writeArtifactStorage(['metadata'], async tx => {
    assertOwner(program.config);
    await tx.objectStore('metadata').add(program);
    for (const member of program.members) {
      const config = member.config, template = getTemplate(config.templateId);
      const sourceHash = snapshots ? checkedCapturedSources(config, snapshots.get(member.id)).hash : null;
      await tx.objectStore('metadata').add({ id: member.id, programId: program.id, projectId: program.id, workspaceType: 'systems-engineering',
        folderId: program.folderId, title: config.title, templateId: template.id, templateVersion: template.version,
        config, draftSummary: null, dependsOn: member.dependsOn, revision: 0, sourceHash, baseSourceHash: sourceHash, freshness: snapshots ? 'current' : 'pending', updatedAt: program.updatedAt });
    }
  });
  return program.id;
}
// Add an architecture from the project's saved scope without recreating its documents.
export async function addProjectArchitecture(id, expectedVersion) {
  const { program } = await loadEngineeringProject(id);
  if (program.version !== expectedVersion || program.state === 'generating') throw new Error('The project changed. Reload before adding an architecture.');
  const architectureKind = defaultArchitectureKind(program.config.architectureSources);
  const config = { ...program.config, templateId: 'architecture', title: ARCHITECTURE_KINDS[architectureKind], architectureKind,
    ownerProjects: program.ownerProjects, folderId: program.folderId,
    architectureSources: (program.config.architectureSources || []).filter(source => (source.workspaceType === 'code-architecture') === (architectureKind === 'code-based')) };
  const template = validateConfig(config);
  const sources = await captureLiveSources(config);
  const artifactId = newId(), updatedAt = new Date().toISOString();
  await writeArtifactStorage(['metadata', 'jobs'], async tx => {
    const store = tx.objectStore('metadata'), current = await store.get(id);
    if (!current || current.deleted || current.version !== expectedVersion || current.state === 'generating') throw new Error('The project changed. Reload before adding an architecture.');
    const captured = checkedCapturedSources(config, sources);
    await store.add({ id: artifactId, projectId: config.projectId, workspaceType: config.workspaceType, folderId: program.folderId,
      title: config.title, templateId: template.id, templateVersion: template.version, config, revision: 0,
      sourceHash: captured.hash, baseSourceHash: captured.hash, freshness: 'current', draftSummary: null, updatedAt });
    await adoptArtifact(tx, artifactId, id, program.folderId);
    const updated = await store.get(id);
    // Architecture is the first generation stage; preserve existing dependencies.
    await store.put({ ...updated, members: [updated.members.find(member => member.id === artifactId), ...updated.members.filter(member => member.id !== artifactId)] });
  });
  return artifactId;
}

export async function beginEngineeringGeneration(id, expectedVersion, reset = false) {
  const before = await readArtifactStorage(db => db.get('metadata', id));
  if (!before || before.deleted || before.version !== expectedVersion) throw new Error('The project changed in another window. Reload before generating.');
  // Preserve accepted document identities and resume existing checkpoints as-is.
  const members = reset ? await readArtifactStorage(async db => Promise.all(before.members.map(async member => {
    const {config} = member;
    if (config.templateId !== 'software-spec' || !config.csciScope || importsCodeRequirements(config)) return member;
    const item = scopedArtifact(config.csciScope,config.system);
    if (item.templateId === config.templateId || (await db.get('metadata',member.id))?.revision) return member;
    return {...member,config:{...config,...item}};
  }))) : before.members;
  const planned = systemRequirementDerivation({...before,members});
  const changed = semanticHash(planned.members) !== semanticHash(before.members);
  if (changed && !reset && !before.sourceUpdatesPending) throw new Error('Choose Generate fresh update to apply the requirement derivation order for the selected source diagrams. Existing revisions and saved drafts are retained.');
  const existingIds = new Set(before.members.map(member => member.id));
  const added = planned.members.filter(member => !existingIds.has(member.id));
  const snapshots = new Map(await Promise.all(added.map(async member => [member.id, await captureLiveSources(member.config)])));
  return writeArtifactStorage(['metadata', 'jobs'], async tx => {
    const program = await tx.objectStore('metadata').get(id);
    if (!program || program.deleted || program.version !== expectedVersion) throw new Error('The project changed in another window. Reload before generating.');
    assertOwner(program.config);
    const next = { ...planned, incrementalUpdate: !reset && !!(before.sourceUpdatesPending || before.incrementalUpdate), sourceUpdatesPending: false, version: program.version + 1, runToken: newId(), state: 'generating', error: null, updatedAt: new Date().toISOString() };
    if (changed) for (const member of planned.members) {
      const meta = await tx.objectStore('metadata').get(member.id);
      if (meta) {
        const reclassify = meta.templateId !== member.config.templateId;
        if (reclassify && meta.revision) throw new Error('An accepted document changed during preparation. Reload the project.');
        await tx.objectStore('metadata').put({ ...meta, ...(reclassify ? {templateId:member.config.templateId,
          templateVersion:getTemplate(member.config.templateId).version,title:member.config.title} : {}),
          config: member.config, dependsOn: member.dependsOn });
      }
      else {
        const sources = checkedCapturedSources(member.config, snapshots.get(member.id));
        await tx.objectStore('metadata').add({ id: member.id, programId: id, projectId: id, workspaceType: 'systems-engineering',
          folderId: member.config.folderId, title: member.config.title, templateId: member.config.templateId, templateVersion: getTemplate(member.config.templateId).version,
          config: member.config, dependsOn: member.dependsOn, revision: 0, sourceHash: sources.hash, baseSourceHash: sources.hash, freshness: 'current', updatedAt: next.updatedAt });
      }
    }
    if (reset) for (const member of generationMembers(program)) await deleteArtifactJob(tx, member.id);
    await tx.objectStore('metadata').put(next); return next;
  });
}
function preparedDocumentMeta(meta, sourceHash) {
  const prepared = { ...meta, sourceUpdatePending: false, sourceUpdateConfigChanged: false };
  if (meta.baseSourceHash != null || meta.sourceHash != null) return prepared;
  return { ...prepared, sourceHash, baseSourceHash: sourceHash, freshness: 'current', freshnessError: null };
}

function reconcileEngineeringDocument(meta, sources, initial, job) {
  const snapshot = meta.templateId === 'architecture' || importsCodeRequirements(meta.config);
  const force = meta.sourceUpdateConfigChanged || (snapshot && (job?.sources || initial.revision?.sources)?.hash !== sources.hash);
  return reconcileArtifactJob(makeArtifactJob(meta, sources), priorArtifactJob({ ...initial, job }), { force });
}

export async function prepareEngineeringDocument(program, artifactId, upstream) {
  const initial = await loadArtifact(artifactId);
  const expectedHash = program.incrementalUpdate ? undefined : initial.job?.sources.baseHash || initial.job?.sources.hash;
  const live = await captureLiveSources(initial.meta.config, localStorage, { expectedHash });
  return writeArtifactStorage(['metadata', 'jobs', 'revisions'], async tx => {
    const current = await tx.objectStore('metadata').get(program.id);
    if (!current || current.deleted || current.runToken !== program.runToken) throw new Error('This project generation was replaced.');
    const meta = await tx.objectStore('metadata').get(artifactId);
    if (!meta || meta.deleted || meta.programId !== program.id) throw new Error('A project document is missing.');
    let job = await readStoredArtifact(tx.objectStore('jobs'), artifactId);
    const captured = checkedCapturedSources(meta.config, live);
    const reuse = !program.incrementalUpdate && job?.sources.projectEvidenceVersion >= 2;
    const sources = reuse ? job.sources : projectInputSources(meta.config, upstream, captured, { evidenceVersion: job ? job.sources.projectEvidenceVersion || 1 : undefined, savedSources: program.incrementalUpdate ? undefined : job?.sources });
    if (!program.incrementalUpdate && job && (job.baseRevision !== meta.revision ||
        (reuse ? !verifyProjectDraftInputs(meta.config, upstream, captured.hash, sources) : !sameProjectInputs(job.sources, sources)))) throw new Error('Project sources or documents changed. Choose Generate fresh update to rebuild proposals; accepted edits are preserved.');
    if (program.incrementalUpdate) job = reconcileEngineeringDocument(meta, sources, initial, job);
    else if (!job) job = makeArtifactJob(meta, sources);
    job = { ...job, version: job.version + 1, programRunToken: program.runToken };
    await tx.objectStore('metadata').put(preparedDocumentMeta(meta, live.hash));
    await putArtifactJob(tx, job); return job;
  });
}
// The worker reads large checkpoints directly from IndexedDB. Never transfer
// upstream evidence through the UI just to calculate hashes and prepare a job.
export async function prepareEngineeringDocumentWorker(program, artifactId, storage, onProgress = () => {}, { sourceSession } = {}) {
  const initial = await readArtifactStorage(async db => {
    const tx = db.transaction(['metadata', 'jobs', 'revisions']);
    const meta = await tx.objectStore('metadata').get(artifactId);
    if (!meta || meta.deleted) throw new Error('A project document is missing.');
    const job = await readStoredArtifact(tx.objectStore('jobs'), artifactId, program.incrementalUpdate ? undefined : ['sources', 'sections'],
      { draft: !program.incrementalUpdate });
    const revision = program.incrementalUpdate && !job && meta.revision
      ? await readStoredArtifact(tx.objectStore('revisions'), `${meta.id}:${meta.revision}`, ['objects', 'sources']) : null;
    await tx.done;
    return { meta, job, revision };
  });
  const config = initial.meta.config;
  const { captureLiveSourcesInline } = await import('./artifactSourceCapture');
  onProgress({ stage: 'Reading selected sources', percent: 0 });
  const expectedHash = program.incrementalUpdate ? undefined : initial.job?.sources.baseHash || initial.job?.sources.hash;
  const reuse = !program.incrementalUpdate && initial.job?.sources.projectEvidenceVersion >= 2;
  const evidenceVersion = initial.job ? initial.job.sources.projectEvidenceVersion || 1 : PROJECT_EVIDENCE_VERSION;
  const live = await captureLiveSourcesInline(config, storage, { onProgress, sourceSession, expectedHash, reuseEvidence: reuse });
  const upstream = [], identities = [];
  for (const id of initial.meta.dependsOn || []) {
    onProgress({ stage: `Reading upstream document ${upstream.length + 1} of ${initial.meta.dependsOn.length}`, percent: 10 });
    const member = program.members.find(member => member.id === id);
    const referenceEvidence = evidenceVersion >= 3 && (reuse || projectUsesDependencyReferences(config, member?.config));
    const data = await loadArtifactContent(id, { referenceEvidence });
    upstream.push(data);
    identities.push({ id, revision: data.meta.revision, checkpoint: data.meta.draftCheckpoint, config: semanticHash(data.meta.config) });
  }
  await onProgress({ stage: 'Checking document evidence and source links', percent: 40 });
  const sources = reuse ? initial.job.sources : projectInputSources(config, upstream, live,
    { evidenceVersion, savedSources: program.incrementalUpdate ? undefined : initial.job?.sources, onProgress });
  if (!program.incrementalUpdate && initial.job && (initial.job.baseRevision !== initial.meta.revision ||
      (reuse ? !verifyProjectDraftInputs(config, upstream, live.hash, sources, completed => onProgress({
        percent: 40, stage: 'Checking upstream document citations', progressLabel: `${completed.toLocaleString()} values checked`,
      })) : !sameProjectInputs(initial.job.sources, sources)))) {
    throw new Error('Project sources or documents changed. Choose Generate fresh update to rebuild proposals; accepted edits are preserved.');
  }
  onProgress({ stage: 'Saving prepared document', percent: 90 });
  return writeArtifactStorage(['metadata', 'jobs'], async tx => {
    const store = tx.objectStore('metadata'), current = await store.get(program.id), meta = await store.get(artifactId);
    if (!current || current.deleted || current.runToken !== program.runToken) throw new Error('This project generation was replaced.');
    if (!meta || meta.deleted || meta.programId !== program.id || meta.revision !== initial.meta.revision || semanticHash(meta.config) !== semanticHash(config)) throw new Error('A project document changed during preparation. Retry with the current sources.');
    for (const identity of identities) {
      const upstreamMeta = await store.get(identity.id);
      if (!upstreamMeta || upstreamMeta.deleted || upstreamMeta.revision !== identity.revision || JSON.stringify(upstreamMeta.draftCheckpoint) !== JSON.stringify(identity.checkpoint) || semanticHash(upstreamMeta.config) !== identity.config) throw new Error('An upstream document changed during preparation. Saved work is retained; retry.');
    }
    const saved = await tx.objectStore('jobs').get(artifactId), job = initial.job;
    if (saved?.token !== job?.token || saved?.version !== job?.version) throw new Error('The document draft changed during preparation. Retry.');
    const prepared = program.incrementalUpdate ? reconcileEngineeringDocument(meta, sources, initial, job) : job || makeArtifactJob(meta, sources);
    const next = { ...prepared, version: prepared.version + 1, programRunToken: program.runToken };
    await store.put(preparedDocumentMeta(meta, live.hash));
    await putArtifactJob(tx, next, false, prepared === job ? { changedFields: [] } : undefined);
    return artifactJobSummary(next);
  }, { notify: false });
}

export async function finishEngineeringGeneration(program, state, error = null, options = {}) {
  if (state === 'ready') {
    // Read one checkpoint at a time; a project can retain gigabytes of shared
    // evidence while its freshness decision needs only one hash per document.
    for (const member of generationMembers(program)) {
      options.onProgress?.({ stage: 'Verifying completed document sources', percent: 50 });
      const { meta, job } = await readArtifactStorage(async db => {
        const tx = db.transaction(['metadata', 'jobs']);
        const meta = await tx.objectStore('metadata').get(member.id);
        const job = await readStoredArtifactSourceIdentity(tx.objectStore('jobs'), member.id);
        await tx.done;
        return { meta, job };
      });
      if (!meta || meta.deleted || !job || job.state !== 'ready') throw new Error('A project document is incomplete. Resume the project to finish saved drafts.');
      const expectedHash = job.baseHash || job.hash;
      const liveHash = options.storage
        ? (await (await import('./artifactSourceCapture')).captureLiveSourcesInline(meta.config, options.storage, { ...options, expectedHash, reuseEvidence: true })).hash
        : await captureLiveSourceHash(meta.config, { ...options, expectedHash });
      if (liveHash !== expectedHash) throw new Error('Project sources changed during generation. Saved drafts are retained; generate a fresh update before review.');
    }
  }
  return writeArtifactStorage(['metadata', 'jobs'], async tx => {
    const current = await tx.objectStore('metadata').get(program.id);
    if (!current || current.deleted || current.runToken !== program.runToken) {
      if (state === 'ready') throw new Error('This project generation was replaced.');
      return;
    }
    if (state === 'ready') for (const member of generationMembers(current)) {
      const meta = await tx.objectStore('metadata').get(member.id), job = await readStoredArtifact(tx.objectStore('jobs'), member.id, ['sections']);
      if (!meta || meta.deleted || !job || job.state !== 'ready' || job.programRunToken !== program.runToken || job.baseRevision !== meta.revision || getTemplate(meta.templateId, meta.config).sections.some(section => !job.sections[section.id]?.length)) throw new Error('A project document is incomplete or changed. Resume the project to finish saved drafts.');
    }
    await tx.objectStore('metadata').put({ ...current, ...(state === 'ready' ? { incrementalUpdate: false } : {}), state, error, version: current.version + 1, updatedAt: new Date().toISOString() });
  }, { notify: typeof window !== 'undefined' });
}
export async function acceptEngineeringProject(id, expectedVersion, expectedToken) {
  const { readProjectOverview } = await import('./engineeringProjectLoading');
  const { records: summaries } = await readProjectOverview(id);
  const snapshots = new Map();
  for (const { meta } of summaries) {
    if (meta.templateId === 'traceability-matrix') continue;
    const identity = await readArtifactStorage(db => readStoredArtifactSourceIdentity(db.transaction('jobs').store, meta.id));
    const expectedHash = identity?.baseHash || identity?.hash;
    const inputs = artifactStorageSnapshot(meta.config, localStorage);
    const hashOnly = identity?.projectEvidenceVersion >= 2 || usesCompactEvidence(expectedHash);
    const live = hashOnly ? { hash: await captureLiveSourceHash(meta.config, { expectedHash }) }
      : await captureLiveSources(meta.config, localStorage, { expectedHash });
    snapshots.set(meta.id, { live, inputs, hashOnly });
  }
  return writeArtifactStorage(['metadata', 'jobs', 'revisions'], async tx => {
    const program = await tx.objectStore('metadata').get(id);
    if (!program || program.deleted || program.version !== expectedVersion || program.runToken !== expectedToken || program.state !== 'ready') throw new Error('Reload and review the current complete project proposal.');
    assertOwner(program.config);
    const members = generationMembers(program);
    const metadata = new Map(), acceptedRevisions = {};
    const jobs = tx.objectStore('jobs'), revisions = tx.objectStore('revisions');
    for (const member of members) metadata.set(member.id, await tx.objectStore('metadata').get(member.id));
    // Keep the original drafts available through publication. Published
    // revisions and draft deletions remain atomic with the project update.
    for (const member of members) {
      const meta = metadata.get(member.id);
      const job = await readStoredArtifact(jobs, member.id, ['sources', 'sections']);
      if (!meta || meta.deleted || !job || job.programRunToken !== program.runToken || job.baseRevision !== meta.revision || job.state !== 'ready') throw new Error('A document changed or is incomplete. Generate a fresh project update.');
      const revision = meta.revision ? await readStoredArtifact(revisions, `${meta.id}:${meta.revision}`, ['objects'], { citedOnly: true }) : null;
      const upstream = [];
      for (const dep of meta.dependsOn) {
        const parent = metadata.get(dep);
        if (!parent || parent.deleted) throw new Error('An input document is missing.');
        const referenceEvidence = job.sources.projectEvidenceVersion >= 3;
        upstream.push({ meta: parent,
          job: await readStoredArtifact(jobs, dep, ['sections'], { citedOnly: true, referenceEvidence }),
          revision: parent.revision ? await readStoredArtifact(revisions, `${dep}:${parent.revision}`, ['objects'], { citedOnly: true, referenceEvidence }) : null });
      }
      const { live, inputs, hashOnly } = snapshots.get(meta.id);
      if (!sameEvidence(inputs, artifactStorageSnapshot(meta.config, localStorage))) throw new Error('Source inputs changed while the snapshot was being prepared. Retry with the current sources.');
      const unchanged = hashOnly ? verifyProjectDraftInputs(meta.config, upstream, live.hash, job.sources)
        : sameProjectInputs(projectInputSources(meta.config, upstream, checkedCapturedSources(meta.config, live),
          { evidenceVersion: job.sources.projectEvidenceVersion || 1, savedSources: job.sources }), job.sources);
      if (!unchanged) throw new Error('Sources or upstream documents changed since generation. Generate a fresh project update.');
      const next = proposedRevision({ meta, job, revision });
      await publishArtifactRevision(tx, { ...meta, freshness: 'current', freshnessError: null }, next.objects, job.sources.hash, job.sources, 'Accepted systems engineering project proposal');
      acceptedRevisions[meta.id] = next.number;
    }
    for (const member of members) await deleteArtifactJob(tx, member.id);
    const published = { ...program, acceptedRevisions, updatedAt: new Date().toISOString(), state: 'accepted', version: program.version + 1, acceptedAt: new Date().toISOString(), error: null };
    await tx.objectStore('metadata').put(published);
    return published;
  });
}
export async function engineeringDependencyStatus(meta, sources) {
  if (!meta.programId) return 'current';
  for (const ref of sources?.dependencies || []) {
    try {
      const projectEvidenceVersion = sources.projectEvidenceVersion;
      const data = await loadArtifactContent(ref.artifactId, { referenceEvidence: projectEvidenceVersion >= 3 });
      if (!data.revision) return 'stale';
      // Revision identity changes even if a text-only edit happens to preserve meaning.
      if (data.revision.number !== ref.revision) return 'stale';
      const { orderedObjects } = await import('./artifactExport');
      if ((projectEvidenceVersion >= 2 ? createProjectEvidenceHash({ projectEvidenceVersion }) : semanticHash)(orderedObjects(data.revision.objects)) !== ref.contentHash) return 'stale';
    } catch { return 'unavailable'; }
  }
  return 'current';
}
export async function exportEngineeringProject(id, { includeHistory = true } = {}) {
  const { program, records } = await loadEngineeringProject(id, { contentOnly: !includeHistory });
  if (includeHistory) for (const record of records) {
    record.revisions = await listRevisions(record.meta.id, record.revision);
    record.presentations = await listArchitecturePresentations(record.meta.id);
  }
  return { format: 'xhandle-systems-engineering-project', schemaVersion: 1, program, records,
    traceability: engineeringProjectTrace(program, records, program.state === 'ready') };
}
export async function deleteEngineeringProject(id) {
  return writeArtifactStorage(ARTIFACT_STORES, async tx => {
    const program = await tx.objectStore('metadata').get(id);
    if (!program || program.deleted) return;
    for (const member of program.members) {
      await tx.objectStore('metadata').put({ id: member.id, projectId: id, deleted: true });
      for (const name of ['jobs', 'revisions', 'baselines', 'presentations']) for (const key of await tx.objectStore(name).index('artifactId').getAllKeys(member.id)) await tx.objectStore(name).delete(key);
    }
    await tx.objectStore('metadata').put({ id, projectId: id, recordType: ENGINEERING_PROJECT_TYPE, deleted: true });
  });
}

export async function moveExtraCodeHandoffDocuments(id, expectedVersion) {
  return writeArtifactStorage(['metadata', 'jobs'], async tx => {
    const store = tx.objectStore('metadata'), jobs = tx.objectStore('jobs');
    const program = await store.get(id);
    if (program?.recordType !== ENGINEERING_PROJECT_TYPE || program.deleted || program.version !== expectedVersion) {
      throw new Error('The project changed. Reopen it before moving artifacts.');
    }
    if (program.state === 'generating') throw new Error('Finish project generation before moving artifacts.');
    const extras = extraCodeHandoffDocuments(program);
    if (!extras.length) return;
    const extraIds = new Set(extras.map(member => member.id));
    const members = program.members.filter(member => !extraIds.has(member.id));
    if (members.some(member => (member.dependsOn || []).some(dependency => extraIds.has(dependency)))) {
      throw new Error('A project artifact still uses one of these documents as a drafting input.');
    }
    const { folderId } = program;
    const updatedAt = new Date().toISOString();
    for (const member of extras) {
      const meta = await store.get(member.id), job = await jobs.get(member.id);
      if (!meta || meta.deleted || meta.programId !== id) throw new Error('A project artifact changed. Reopen the project before moving artifacts.');
      if (job?.state === 'generating') throw new Error('Finish document generation before moving artifacts.');
      const document = { ...meta }, config = { ...meta.config, folderId };
      delete document.programId;
      delete document.dependsOn;
      delete config.programId;
      const { projectId, workspaceType } = config;
      // Keep each draft and its evidence pages intact. A new token invalidates stale editors.
      const draftCheckpoint = job ? { token: newId(), version: job.version + 1 } : null;
      if (job) await jobs.put({ ...job, ...draftCheckpoint, projectId, workspaceType, programRunToken: null });
      await store.put({ ...document, projectId, workspaceType, folderId, config, draftCheckpoint, updatedAt });
    }
    await store.put({ ...program, members, updatedAt, version: program.version + 1 });
  });
}

// Joining a project changes library membership, not the artifact's source ownership.
// Keep existing revisions, baselines, object IDs and saved section evidence intact.
export async function addArtifactToEngineeringProject(artifactId, programId, folderId) {
  return writeArtifactStorage(['metadata', 'jobs'], tx => adoptArtifact(tx, artifactId, programId, folderId));
}
async function adoptArtifact(tx, artifactId, programId, folderId) {
  const store = tx.objectStore('metadata');
  const program = await store.get(programId), meta = await store.get(artifactId);
  if (!program || program.deleted || program.recordType !== ENGINEERING_PROJECT_TYPE) throw new Error('The destination project no longer exists.');
  if (!meta || meta.deleted || meta.recordType === ENGINEERING_PROJECT_TYPE) throw new Error('This artifact no longer exists.');
  const destinationId = folderId || program.folderId;
  if (meta.programId === programId && program.members.some(member => member.id === artifactId)) {
    if (meta.folderId !== destinationId) {
      const folders = JSON.parse(localStorage.getItem('xhandle:req-projects') || '[]');
      const destination = folders.find(folder => folder.id === destinationId);
      if (!destination) throw new Error('The destination folder no longer exists.');
      if (destination.engineeringProjectId && !configOwners(meta.config).some(owner => String(owner.id) === String(destination.engineeringProjectId))) throw new Error('The destination folder belongs to another owning project.');
      await store.put({ ...meta, folderId: destinationId, config: { ...meta.config, folderId: destinationId } });
      await store.put({ ...program, version: program.version + 1, members: program.members.map(member => member.id === artifactId ? { ...member, config: { ...member.config, folderId: destinationId } } : member) });
    }
    return;
  }
  if (meta.programId) throw new Error('This artifact already belongs to another systems engineering project.');
  const job = await readStoredArtifact(tx.objectStore('jobs'), artifactId);
  if (program.state === 'generating' || job?.state === 'generating') throw new Error('Pause generation before moving this artifact into the project.');
  if (program.members.length >= 24) throw new Error('A systems engineering project can contain up to 24 artifacts.');
  const artifactOwners = configOwners(meta.config);
  const owners = [...new Map([...program.ownerProjects, ...artifactOwners].map(owner => [ownerKey(owner), owner])).values()];
  if (owners.length > 20) throw new Error('A systems engineering project can have up to 20 owning projects.');
  const folders = JSON.parse(localStorage.getItem('xhandle:req-projects') || '[]');
  const folder = folders.find(item => item.id === destinationId);
  if (!folder) throw new Error('The destination folder no longer exists.');
  const projectFolder = folders.find(item => item.id === program.folderId);
  if (!projectFolder) throw new Error('The project folder no longer exists.');
  for (const destination of [folder, projectFolder]) if (destination.engineeringProjectId && !artifactOwners.some(owner => String(owner.id) === String(destination.engineeringProjectId))) throw new Error('The destination folder belongs to another owning project.');
  const config = { ...meta.config, folderId: destinationId, ownerProjects: artifactOwners, ...(meta.templateId === 'traceability-matrix' ? { programId, scopeId: programId, bindings: {}, lineageSources: null } : {}) };
  assertOwner(config); assertOwner(program.config);
  const updatedAt = new Date().toISOString();
  const next = { ...meta, programId, projectId: programId, workspaceType: 'systems-engineering', folderId: destinationId, config, dependsOn: [], updatedAt };
  await store.put(next);
  if (job) await putArtifactJob(tx, { ...job, projectId: programId, workspaceType: 'systems-engineering',
    sources: upstreamRequirementTemplate(config) ? job.sources : projectInputSources(config, [], job.sources), token: newId(), version: job.version + 1, programRunToken: null, updatedAt });
  // Existing document dependencies and checkpoints remain valid. Adding a member
  // does not fabricate claims that the other documents already cite its content.
  await store.put({ ...program, ownerProjects: owners, config: { ...program.config, ownerProjects: owners },
    members: [...program.members, { id: artifactId, config, dependsOn: [] }],
    state: 'paused', error: null, runToken: null, version: program.version + 1, updatedAt });
}

// Adopt the whole subtree in one transaction. Existing members keep their jobs,
// revisions, links and folder locations; standalone artifacts join the project.
export async function moveFolderIntoEngineeringProject(folderId, programId, destinationFolderId = null) {
  const folders = JSON.parse(localStorage.getItem('xhandle:req-projects') || '[]');
  if (!folders.some(folder => folder.id === folderId)) throw new Error('This folder no longer exists.');
  return writeArtifactStorage(['metadata', 'jobs'], async tx => {
    const store = tx.objectStore('metadata'), records = (await store.getAll()).filter(record => !record.deleted);
    const projects = records.filter(record => record.recordType === ENGINEERING_PROJECT_TYPE);
    const parents = libraryParents(folders, projects);
    const subtree = libraryDescendants(parents, `folder:${folderId}`);
    const targetProjectId = programId || (destinationFolderId && folderProject(destinationFolderId, folders, projects));
    const target = programId ? `project:${programId}` : destinationFolderId ? `folder:${destinationFolderId}` : 'library';
    if (subtree.has(target)) throw new Error('A folder cannot be moved into itself or its contents.');
    if (targetProjectId) {
      const project = projects.find(project => project.id === targetProjectId);
      if (!project) throw new Error('The destination project no longer exists.');
      if ([...subtree].some(key => key.startsWith('project:'))) throw new Error('Move the projects out of this folder before placing it inside a project.');
      const members = records.filter(record => subtree.has(`folder:${record.folderId}`));
      for (const member of members) await adoptArtifact(tx, member.id, targetProjectId, member.folderId);
    }
    for (const project of projects) {
      const current = await store.get(project.id);
      const ids = (current.libraryFolderIds || []).filter(id => id !== folderId);
      if (project.id === programId) ids.push(folderId);
      if (JSON.stringify(ids) !== JSON.stringify(current.libraryFolderIds || [])) await store.put({ ...current, libraryFolderIds: ids, version: current.version + 1 });
    }
  });
}

export async function moveDesignArtifact(id, folderId, programId) {
  if (programId) return addArtifactToEngineeringProject(id, programId);
  const projects = await listEngineeringProjects();
  const folders = JSON.parse(localStorage.getItem('xhandle:req-projects') || '[]');
  const owner = folderProject(folderId, folders, projects);
  if (owner) return addArtifactToEngineeringProject(id, owner, folderId);
  return moveArtifactInLibrary(id, folderId);
}
