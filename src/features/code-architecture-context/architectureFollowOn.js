import { ARTIFACT_DEFINITIONS, ARTIFACT_KINDS } from '../code-architecture-assurance/artifactDefinitions';
import { DERIVE_BY_KIND } from '../code-architecture-assurance/artifactAI';
import { artifactDerivationScope, getArtifactDerivationJob, runArtifactDerivation } from '../code-architecture-assurance/artifactDerivationJobs';
import { beginArtifactStorageWork, ensureArtifactStorageReady, getUnsavedArtifactRows, readArtifactStorageRevision, saveArtifactRowsAsync } from '../code-architecture-assurance/artifactUtils';
import { readArtifactRowsWithRecovery } from '../code-architecture-assurance/artifactReadRecovery';
import { deriveBoundedSoftwareRequirements, latestBoundedArtifact } from '../code-architecture-assurance/boundedSoftwareRequirements';
import { mergeGeneratedRows } from '../code-architecture-assurance/mergeGeneratedRows';
import { resolveSoftwareHazardSource } from '../code-architecture-assurance/softwareHazardSource';
import { protectSoftwareRequirementIds, referencedSoftwareRequirementIds } from '../code-architecture-assurance/softwareRequirementIds';
import { createRequirementCheckpoint } from '../code-architecture-transfer/requirementCheckpoint';
import { runCodeArchitectureHazardAnalysis } from '../code-architecture-hazard-analysis/codeArchitectureHazardRunner';
import { SCENARIO_STPA } from '../code-architecture-hazard-analysis/codeArchitectureHazardTypes';
import { normalizeHazardOperationalContexts } from '../project-hazard-analysis/hazardOperationalContexts';
import { createHazardRequirementSource } from '../code-architecture-hazard-analysis/hazardRequirementSummary';
import { getCodeArchitectureHazardRunById } from '../code-architecture-hazard-analysis/codeArchitectureHazardStore';
import { PAGED_HAZARD } from '../code-architecture-hazard-analysis/hazardRowIndex';
import { isHazardCsvImportBusy } from '../code-architecture-hazard-analysis/hazardCsvActivity';
import { checkWorkAbort } from './functionalWorkScheduler';
import { architectureFollowOnStages, FOLLOW_ON_STAGE } from './architectureFollowOnStages';
import { assuranceRequirementSequence, planAssuranceSystemRequirements, reconcileAssuranceRequirements } from '../continuous-assurance/assuranceRequirements';

export const hasArchitectureFollowOn = options => architectureFollowOnStages(options || {}).length > 0;

async function runSourceSafety({ projectId, repo, cbaRows, operationalContexts, organization, signal, hazardRegistry,
  onSafetyState, onProgress, hazardRunId, previousRun }) {
  const scenarios = normalizeHazardOperationalContexts(operationalContexts);
  if (!scenarios.length) throw new Error('Select at least one scenario before starting Hazard Analysis.');
  if (isHazardCsvImportBusy(projectId, repo.repoId)) throw new Error('Finish or cancel the safety CSV import before starting safety analysis.');
  const scope = `${projectId}:${repo.id}`;
  if (hazardRegistry.get(scope)?.workPending) throw new Error('Safety analysis is already running for this source.');
  const record = hazardRegistry.start(scope);
  if (!record) throw new Error('Safety analysis is already running for this source.');
  record.scenarioContexts = scenarios;
  const stop = () => hazardRegistry.stop(scope);
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  const safetySignal = record.controller.signal;
  const canContinue = () => !safetySignal.aborted;
  try {
    checkWorkAbort(safetySignal);
    onSafetyState(scope, record);
    const run = await hazardRegistry.track(scope, record, () => runCodeArchitectureHazardAnalysis({
      cbaRows, projectId, repoMeta: repo, method: SCENARIO_STPA,
      operationalContexts: scenarios,
      selectedOperationalContextId: 'all',
      scenarioSelectionScope: 'run',
      focusedEvidence: false,
      organizationContext: organization.context,
      organizationProfileProvenance: organization.context ? {
        profileId: organization.profileId, profileIdentity: organization.profileIdentity,
        profileUpdatedAt: organization.profileUpdatedAt, projectOverrideUpdatedAt: organization.projectOverrideUpdatedAt,
        appliedAt: new Date().toISOString(),
      } : null,
      signal: safetySignal,
      hazardRunId,
      incremental: Boolean(previousRun),
      previousRun,
      enableScenarioResume: true,
      evidenceScopedProfile: true,
      confirmScenarioRequests: canContinue,
      confirmScenarioReuse: canContinue,
      confirmScenarioContinuation: canContinue,
      onScenarioRecovery: scenarioRecovery => { record.progress = { ...record.progress, scenarioRecovery }; },
      setProgress: progress => {
        if (safetySignal.aborted) return;
        record.progress = { ...record.progress, ...progress, method: SCENARIO_STPA };
        const { completedParts, plannedParts } = progress;
        // Use validated parts for the activity meter. Report validation and
        // saving remain indeterminate until the hazard results are published.
        onProgress(completedParts > 0 && completedParts < plannedParts
          ? { ...progress, step: completedParts, total: plannedParts, indeterminate: false }
          : progress);
        onSafetyState(scope, record);
      },
      onPartialRunUpdate: run => {
        if (hazardRegistry.acceptUpdate(scope, record, run)) onSafetyState(scope, record);
      },
    }));
    checkWorkAbort(safetySignal);
    if (!run || run.finalSavePending || (run.runState && run.runState !== 'complete')) {
      throw new Error('Safety analysis must finish saving before requirements can use its results.');
    }
    hazardRegistry.acceptUpdate(scope, record, run);
    record.progress = { ...record.progress, scenarioRecovery: undefined };
    return run;
  } catch (error) {
    record.progress = { ...record.progress, error: true, message: error.message };
    if (error.recoveryRun) hazardRegistry.acceptUpdate(scope, record, error.recoveryRun);
    checkWorkAbort(safetySignal);
    throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
    hazardRegistry.finish(scope, record);
    onSafetyState(scope, record);
  }
}

export async function runArchitectureFollowOn({
  options, project, repo, cbaRows, organization = {}, signal, hazardRegistry,
  completed = {}, engineeringProjectId, hazardRunId, previousHazardRunId, continuousAssurance,
  verifyArchitecture, onProgress = () => {}, onSafetyState = () => {}, onStageComplete = () => {},
}) {
  const selectedStages = architectureFollowOnStages(options || {});
  if (continuousAssurance && !selectedStages.includes(FOLLOW_ON_STAGE.engineeringArtifacts)) {
    selectedStages.push(FOLLOW_ON_STAGE.engineeringArtifacts);
  }
  if (!selectedStages.length) return;
  const projectId = project.id, repoId = repo.id;
  const scope = artifactDerivationScope(projectId, repoId);
  if (getArtifactDerivationJob(scope).running) throw new Error('Requirements derivation is already running for this source.');
  return runArtifactDerivation(scope, async publish => {
    const release = beginArtifactStorageWork(projectId, repoId);
    const check = async () => {
      checkWorkAbort(signal);
      await verifyArchitecture();
      checkWorkAbort(signal);
    };
    const report = (stage, progress) => {
      const message = progress.message || stage;
      publish(message);
      onProgress({ ...progress, stage, message });
    };
    const stage = async (label, work) => {
      try {
        report(label, { message: `Starting ${label.toLowerCase()}…` });
        await check();
        const result = await work(progress => report(label, progress));
        await check();
        await onStageComplete(label, result);
        return result;
      } catch (error) {
        if (signal?.aborted || error.name === 'AbortError') throw error;
        throw new Error(`${label}: ${error.message}`, { cause: error });
      }
    };
    const derive = (kind, progress) => {
      progress.signal = signal;
      progress.requestCheckpoint = createRequirementCheckpoint(projectId, repoId, kind);
      return args => DERIVE_BY_KIND[kind]({ ...args, projectName: project.name || '', repoName: repo.repoName || repo.repoId, onProgress: progress });
    };
    const checkUnsavedRequirements = kind => {
      if (continuousAssurance && getUnsavedArtifactRows(kind, projectId, repoId)) {
        throw new Error(`Save the pending ${ARTIFACT_DEFINITIONS[kind].title.toLowerCase()} edits before retrying Continuous Assurance.`);
      }
    };
    const readRequirements = kind => {
      checkUnsavedRequirements(kind);
      return readArtifactRowsWithRecovery(kind, projectId, repoId, { signal, ...(continuousAssurance ? { savedOnly:true } : {}) });
    };
    const readSoftwareParentIds = async () => referencedSoftwareRequirementIds(await readRequirements(ARTIFACT_KINDS.SYSTEM));
    const readSavedSafety = async id => {
      const run = await getCodeArchitectureHazardRunById(id, { signal, paged: true });
      return run?.projectId === projectId && run.repoId === repo.repoId && run.hazardMethod === SCENARIO_STPA &&
        !run.finalSavePending && run.runState === 'complete' ? run : null;
    };
    const save = async (kind, rows, { protectedIds, beforePublish = check, baseline, retained } = {}) => {
      const title = ARTIFACT_DEFINITIONS[kind].title;
      const incomplete = rows.derivationReport?.failedBatches || (kind === ARTIFACT_KINDS.SYSTEM && rows.derivationReport?.partialRows);
      if ((!rows.length && !baseline) || rows.derivationReport?.failedArchitectureGeneration ||
          (continuousAssurance && incomplete) ||
          (incomplete && rows.every(row => row.derivationStatus === 'partial'))) {
        throw new Error(rows.derivationReport?.failures?.[0] || `No complete ${title.toLowerCase()} drafts were generated.`);
      }
      if (baseline) {
        const updated = reconcileAssuranceRequirements(kind, rows, baseline.rows, retained ?? rows.assuranceRetained,
          assuranceRequirementSequence(scope, kind));
        await beforePublish();
        checkUnsavedRequirements(kind);
        if (await readArtifactStorageRevision(kind, projectId, repoId) !== baseline.revision) {
          throw new Error(`Saved ${title.toLowerCase()} changed during Continuous Assurance. Retry with the current results.`);
        }
        if (updated.length !== baseline.rows.length || updated.some((row, index) => row !== baseline.rows[index])) {
          await saveArtifactRowsAsync(kind, projectId, repoId, updated, { expectedRevision: baseline.revision });
        }
        return updated.length;
      }
      const paged = kind === ARTIFACT_KINDS.SOFTWARE && await latestBoundedArtifact(kind, projectId, repoId);
      const previous = paged ? [] : await readArtifactRowsWithRecovery(kind, projectId, repoId, { signal });
      const identified = protectedIds ? protectSoftwareRequirementIds(rows, previous, protectedIds) : rows;
      await beforePublish();
      await saveArtifactRowsAsync(kind, projectId, repoId, mergeGeneratedRows(identified, previous, kind));
      if (incomplete) {
        const reason = rows.derivationReport.failures?.[0];
        throw new Error(['Derivation incomplete. Available results were saved.', reason].filter(Boolean).join(' '));
      }
      return rows.length;
    };
    const readRequirementBaseline = async kind => {
      const revision = await readArtifactStorageRevision(kind, projectId, repoId);
      const rows = await readRequirements(kind);
      return { revision, rows };
    };
    const softwareSourceRevision = async () => {
      const kind = ARTIFACT_KINDS.SOFTWARE;
      const legacy = await readArtifactStorageRevision(kind, projectId, repoId);
      const paged = await latestBoundedArtifact(kind, projectId, repoId);
      return JSON.stringify([legacy, paged?.id, paged?.revision]);
    };
    try {
      const result = {};
      const pending = label => selectedStages.includes(label) && !Object.hasOwn(completed, label);
      const savedSafetyId = completed[FOLLOW_ON_STAGE.safety];
      if (pending(FOLLOW_ON_STAGE.safety)) {
        result.safety = await stage(FOLLOW_ON_STAGE.safety, async onProgress => {
          const saved = hazardRunId && await readSavedSafety(hazardRunId);
          const previousRun = !saved && previousHazardRunId ? await readSavedSafety(previousHazardRunId) : undefined;
          return createHazardRequirementSource(saved || await runSourceSafety({
            projectId, repo, cbaRows, operationalContexts: options.operationalContexts, organization, signal,
            hazardRegistry, onSafetyState, onProgress, hazardRunId, previousRun,
          }));
        });
      }
      if (pending(FOLLOW_ON_STAGE.software)) {
        result.software = await stage(FOLLOW_ON_STAGE.software, async progress => {
          await ensureArtifactStorageReady();
          const kind = ARTIFACT_KINDS.SOFTWARE;
          checkUnsavedRequirements(kind);
          const sourceRevision = continuousAssurance ? await softwareSourceRevision() : null;
          const protectedIds = await readSoftwareParentIds();
          const beforePublish = async () => {
            const currentIds = await readSoftwareParentIds();
            if (JSON.stringify(currentIds) !== JSON.stringify(protectedIds)) {
              throw new Error('Saved system requirement links changed during generation. Retry with the current requirements.');
            }
            await check();
            checkUnsavedRequirements(kind);
            if (continuousAssurance && await softwareSourceRevision() !== sourceRevision) {
              throw new Error('Saved software requirements changed during Continuous Assurance. Retry with the current results.');
            }
          };
          let savedSafety;
          if (savedSafetyId) {
            savedSafety = await readSavedSafety(savedSafetyId);
            if (!savedSafety) {
              throw new Error('The saved Hazard Analysis for this end-to-end run is unavailable.');
            }
          }
          const hazardAnalysis = result.safety || (savedSafety && createHazardRequirementSource(savedSafety)) || await resolveSoftwareHazardSource({
            projectId, repo, cbaRows, organizationContext: organization.context || '', compatibleOnly: true,
          });
          const generate = derive(ARTIFACT_KINDS.SOFTWARE, progress);
          if (hazardAnalysis?.[PAGED_HAZARD]?.kind === 'ordinal') {
            const oldPaged = await latestBoundedArtifact(kind, projectId, repoId);
            const legacyRows = oldPaged ? [] : await readRequirements(kind);
            const run = await deriveBoundedSoftwareRequirements({
              projectId, repoId, cbaRows, hazardAnalysis, projectName: project.name, repoName: repo.repoName, onProgress: progress,
              legacyRows, beforePublish, protectedParentIds: protectedIds, requireComplete: Boolean(continuousAssurance),
            });
            if (run.metadata.derivationReport?.failedBatches) {
              throw new Error(['Derivation incomplete. Available results were saved.', run.metadata.derivationReport.failures?.[0]].filter(Boolean).join(' '));
            }
            return run.committed;
          }
          const baseline = continuousAssurance ? await readRequirementBaseline(ARTIFACT_KINDS.SOFTWARE) : undefined;
          let previous;
          if (baseline?.rows.length) {
            const earlier = previousHazardRunId && await readSavedSafety(previousHazardRunId);
            previous = { cbaRows: await continuousAssurance.readPreviousArchitecture?.(), softwareRows: baseline.rows,
              requiresHazards: Boolean(previousHazardRunId), hazardAnalysis: earlier ? createHazardRequirementSource(earlier) : null };
          }
          return save(ARTIFACT_KINDS.SOFTWARE, await generate({ cbaRows, hazardAnalysis, ...(previous ? { previous } : {}) }),
            { protectedIds, beforePublish, baseline });
        });
      }
      if (pending(FOLLOW_ON_STAGE.system)) {
        result.system = await stage(FOLLOW_ON_STAGE.system, async progress => {
          const parentRevision = continuousAssurance ? await softwareSourceRevision() : null;
          const parents = await readRequirements(ARTIFACT_KINDS.SOFTWARE);
          if (continuousAssurance) {
            const baseline = await readRequirementBaseline(ARTIFACT_KINDS.SYSTEM);
            const { inputs, retained } = planAssuranceSystemRequirements(parents, baseline.rows);
            const beforePublish = async () => {
              await check();
              checkUnsavedRequirements(ARTIFACT_KINDS.SOFTWARE);
              if (await softwareSourceRevision() !== parentRevision) {
                throw new Error('Saved software requirements changed during system requirement generation.');
              }
            };
            const rows = inputs.length ? await derive(ARTIFACT_KINDS.SYSTEM, progress)({ softwareRequirements: inputs }) : [];
            return save(ARTIFACT_KINDS.SYSTEM, rows, { baseline, retained, beforePublish });
          }
          return save(ARTIFACT_KINDS.SYSTEM, await derive(ARTIFACT_KINDS.SYSTEM, progress)({ softwareRequirements: parents }));
        });
      }
      if (pending(FOLLOW_ON_STAGE.engineeringArtifacts)) {
        result.engineeringProjectId = await stage(FOLLOW_ON_STAGE.engineeringArtifacts, async onProgress => {
          if (continuousAssurance) {
            const { refreshAssuranceDesign } = await import('../continuous-assurance/assuranceDesign');
            return refreshAssuranceDesign({ project, repo, signal, verifyArchitecture: check, onProgress, ...continuousAssurance });
          }
          const { createCodeEngineeringProject } = await import('../design-management/artifacts/codeEngineeringProject');
          return createCodeEngineeringProject({ project, repo, signal, verifyArchitecture: check, onProgress, id: engineeringProjectId });
        });
      }
      return result;
    } finally { release(); }
  });
}
