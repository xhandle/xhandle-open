import { PROJECT_WIDTH, runProjectDocuments } from './generationWork';
import { artifactStorageSnapshot } from './artifactSources';
import { notifyArtifactChange } from './artifactRepository';
import { requestArtifactWorker } from './requestArtifactWorker';
import { generationMembers } from './engineeringProjectModel';
import { createGenerationBudget } from './generationBudget';
import { getTemplate } from './artifactModel';
import { generateArtifact } from './artifactGeneration';
import { loadArtifact } from './artifactRepository';
import { beginEngineeringGeneration, finishEngineeringGeneration, loadEngineeringProject, prepareEngineeringDocument } from './engineeringProjectRepository';
import { startGenerationRun } from './generationRuns';
import { sourcePreparationMessage } from './generationProgress';
import { sameEvidence } from './sameEvidence';

export function startEngineeringProjectGeneration(id, title, reset = false, { signal, onProgress, beforeReady } = {}) {
  return startGenerationRun(`project:${id}`, options => generateEngineeringProject(id, {
    reset, ...options, beforeReady,
    onProgress: (message, details) => { options.onProgress(message, details); onProgress?.(message, details); },
  }), {
    title: `Generate project: ${title}`,
    project: { workspace: 'design', id, name: title, artifactId: id },
    signal, activity: !onProgress,
  });
}

export async function generateEngineeringProject(id, options = {}) {
  const budget = createGenerationBudget(options.signal);
  // The saved member/dependency plan is finite. A single elapsed-time or request
  // allowance must not stop later specifications after earlier ones complete.
  // Each provider request and recovery loop retains its own bounded policy.
  try { return await budget.runFiniteWork(() => generateEngineeringProjectWork(id, { ...options, signal: budget.signal, budget })); }
  catch (error) { throw budget.error() || error; }
  finally { budget.close(); }
}
async function generateEngineeringProjectWork(id, { reset = false, signal, request, hazardRequest, budget, beforeReady, onProgress = () => {} }) {
  const background = typeof Worker !== 'undefined';
  const { program: before, records } = background ? await requestArtifactWorker('project-overview', { id }, { signal }) : await loadEngineeringProject(id);
  const program = await beginEngineeringGeneration(id, before.version, reset);
  const generated = new Map(), empty = new Set(), repositoryCache = new Map();
  const documents = records.filter(record => record.meta.templateId !== 'traceability-matrix');
  const members = generationMembers(program);
  const counts = new Map(documents.map(record => [record.meta.id, reset ? 0 : background ? record.meta.draftSummary?.completedSections || 0 : Object.keys(record.job?.sections || {}).length]));
  const ready = new Set(reset ? [] : documents.filter(record => !record.meta.sourceUpdatePending && (background ? record.meta.draftSummary : record.job)?.state === 'ready').map(record => record.meta.id));
  const totalSections = members.reduce((sum, member) => sum + getTemplate(member.config.templateId, member.config).sections.length, 0);
  const report = (message, details = {}) => onProgress(message, { projectTitle: program.title, incrementalUpdate: !!program.incrementalUpdate,
    completedDocuments: ready.size, totalDocuments: members.length,
    completedSections: [...counts.values()].reduce((sum, value) => sum + value, 0), totalSections, ...details });
  report('Preparing the project document set…', { stage: 'preparing' });
  try {
    await runProjectDocuments(members, async member => {
      if (signal?.aborted) throw new DOMException('Project generation paused.', 'AbortError');
      const document = { artifactId: member.id, documentTitle: member.config.title, documentIndex: members.indexOf(member) + 1, sectionTitle: null, partTitle: null, retryReason: null, savedParts: 0 };
      report(`Preparing ${member.config.title}…`, { ...document, stage: 'preparing' });
      const upstream = member.dependsOn.map(id => generated.get(id));
      let job;
      if (background) {
        const storage = artifactStorageSnapshot(member.config, localStorage);
        job = await requestArtifactWorker('project-prepare-document', { program, artifactId: member.id, storage }, {
          signal, onProgress: details => report(`${member.config.title}: ${sourcePreparationMessage(details)}…`, { ...document, stage: 'preparing' }),
        });
        if (!sameEvidence(storage, artifactStorageSnapshot(member.config, localStorage))) throw new Error('Source inputs changed during preparation. Saved work is retained; retry.');
        notifyArtifactChange({ artifactId: member.id });
      } else job = await prepareEngineeringDocument(program, member.id, upstream);
      if (job.state !== 'ready') job = await generateArtifact(member.id, { repositoryCache, width: PROJECT_WIDTH, signal, request, hazardRequest, budget, programRunToken: program.runToken, onProgress: (message, details = {}) => {
        counts.set(member.id, details.completedSections || 0);
        const { completedSections, totalSections: documentTotalSections, ...location } = details;
        report(`${member.config.title}: ${message}`, { ...document, ...location, stage: location.stage === 'complete' ? 'saving' : location.stage,
          documentCompletedSections: completedSections, documentTotalSections });
      } });
      if (!background) generated.set(member.id, await loadArtifact(member.id));
      ready.add(member.id); counts.set(member.id, getTemplate(member.config.templateId, member.config).sections.length);
      if (job.reviewWarning) empty.add(member.id);
      report(job.reviewWarning || `${member.config.title} is saved and ready for review.`, { ...document, stage: 'saving' });
    }, signal);
    report('Checking all documents and source references…', { stage: 'verifying', artifactId: null, documentTitle: null, sectionTitle: null, partTitle: null, savedParts: 0, retryReason: null });
    await beforeReady?.();
    if (background) {
      const storage = Object.assign({}, ...members.map(member => artifactStorageSnapshot(member.config, localStorage)));
      await requestArtifactWorker('project-finish-generation', { program, storage }, {
        signal, onProgress: details => report(`${sourcePreparationMessage(details)}…`, { stage: 'verifying' }),
      });
      if (!sameEvidence(storage, Object.assign({}, ...members.map(member => artifactStorageSnapshot(member.config, localStorage))))) throw new Error('Source inputs changed during verification. Saved work is retained; retry.');
      notifyArtifactChange();
    } else await finishEngineeringGeneration(program, 'ready', null, { signal });
    if (empty.size) {
      const reviewWarning = 'No supported requirements in ' + members.filter(member => empty.has(member.id)).map(member => member.config.title).join(', ') + '. Drafts saved. Review the gaps before acceptance.';
      report(reviewWarning, { stage: 'complete', reviewWarning });
      return { reviewWarning };
    }
    report('All selected documents are ready for review.', { stage: 'complete' });
  } catch (cause) {
    const error = budget.error() || cause;
    await finishEngineeringGeneration(program, 'paused', error.name === 'AbortError' ? 'Paused. Completed documents and sections are saved.' : error.message);
    throw error;
  }
}
