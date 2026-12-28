import { ARTIFACT_DEFINITIONS, ARTIFACT_KINDS } from '../code-architecture-assurance/artifactDefinitions';
import { DERIVE_BY_KIND } from '../code-architecture-assurance/artifactAI';
import { artifactDerivationScope, getArtifactDerivationJob, runArtifactDerivation } from '../code-architecture-assurance/artifactDerivationJobs';
import { beginArtifactStorageWork, ensureArtifactStorageReady, saveArtifactRowsAsync } from '../code-architecture-assurance/artifactUtils';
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
import { PAGED_HAZARD } from '../code-architecture-hazard-analysis/hazardRowIndex';
import { isHazardCsvImportBusy } from '../code-architecture-hazard-analysis/hazardCsvActivity';
import { checkWorkAbort } from './functionalWorkScheduler';
import { architectureFollowOnStages, FOLLOW_ON_STAGE } from './architectureFollowOnStages';

export const hasArchitectureFollowOn = options => architectureFollowOnStages(options || {}).length > 0;

async function runSourceSafety({ projectId, repo, cbaRows, operationalContexts, organization, signal, hazardRegistry,
  confirmContinuation, onSafetyState, onProgress }) {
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
      enableScenarioResume: true,
      confirmScenarioRequests: () => !safetySignal.aborted,
      confirmScenarioReuse: () => !safetySignal.aborted,
      confirmScenarioContinuation: input => !safetySignal.aborted && confirmContinuation(input),
      onScenarioRecovery: scenarioRecovery => { record.progress = { ...record.progress, scenarioRecovery }; },
      setProgress: progress => {
        if (safetySignal.aborted) return;
        record.progress = { ...record.progress, ...progress, method: SCENARIO_STPA };
        onProgress(record.progress);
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
  confirmContinuation = () => false, verifyArchitecture, onProgress = () => {}, onSafetyState = () => {}, onStageComplete = () => {},
}) {
  const selectedStages = architectureFollowOnStages(options || {});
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
        onStageComplete(label);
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
    const readSoftwareParentIds = async () => referencedSoftwareRequirementIds(
      await readArtifactRowsWithRecovery(ARTIFACT_KINDS.SYSTEM, projectId, repoId, { signal })
    );
    const save = async (kind, rows, { protectedIds, beforePublish = check } = {}) => {
      const title = ARTIFACT_DEFINITIONS[kind].title;
      const incomplete = rows.derivationReport?.failedBatches || (kind === ARTIFACT_KINDS.SYSTEM && rows.derivationReport?.partialRows);
      if (!rows.length || rows.derivationReport?.failedArchitectureGeneration ||
          (incomplete && rows.every(row => row.derivationStatus === 'partial'))) {
        throw new Error(rows.derivationReport?.failures?.[0] || `No complete ${title.toLowerCase()} drafts were generated.`);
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
    try {
      const result = {};
      if (selectedStages.includes(FOLLOW_ON_STAGE.safety)) {
        result.safety = await stage(FOLLOW_ON_STAGE.safety, async onProgress => createHazardRequirementSource(await runSourceSafety({
          projectId, repo, cbaRows, operationalContexts: options.operationalContexts, organization, signal, hazardRegistry, confirmContinuation, onSafetyState, onProgress,
        })));
      }
      if (selectedStages.includes(FOLLOW_ON_STAGE.software)) {
        result.software = await stage(FOLLOW_ON_STAGE.software, async progress => {
          await ensureArtifactStorageReady();
          const protectedIds = await readSoftwareParentIds();
          const beforePublish = async () => {
            const currentIds = await readSoftwareParentIds();
            if (JSON.stringify(currentIds) !== JSON.stringify(protectedIds)) {
              throw new Error('Saved system requirement links changed during generation. Retry with the current requirements.');
            }
            await check();
          };
          const hazardAnalysis = result.safety || await resolveSoftwareHazardSource({
            projectId, repo, cbaRows, organizationContext: organization.context || '', compatibleOnly: true,
          });
          const generate = derive(ARTIFACT_KINDS.SOFTWARE, progress);
          if (hazardAnalysis?.[PAGED_HAZARD]?.kind === 'ordinal') {
            const kind = ARTIFACT_KINDS.SOFTWARE;
            const oldPaged = await latestBoundedArtifact(kind, projectId, repoId);
            const legacyRows = oldPaged ? [] : await readArtifactRowsWithRecovery(kind, projectId, repoId, { signal });
            const run = await deriveBoundedSoftwareRequirements({
              projectId, repoId, cbaRows, hazardAnalysis, projectName: project.name, repoName: repo.repoName, onProgress: progress,
              legacyRows, beforePublish, protectedParentIds: protectedIds,
            });
            if (run.metadata.derivationReport?.failedBatches) {
              throw new Error(['Derivation incomplete. Available results were saved.', run.metadata.derivationReport.failures?.[0]].filter(Boolean).join(' '));
            }
            return run.committed;
          }
          return save(ARTIFACT_KINDS.SOFTWARE, await generate({ cbaRows, hazardAnalysis }), { protectedIds, beforePublish });
        });
      }
      if (selectedStages.includes(FOLLOW_ON_STAGE.system)) {
        result.system = await stage(FOLLOW_ON_STAGE.system, async progress => {
          const parents = await readArtifactRowsWithRecovery(ARTIFACT_KINDS.SOFTWARE, projectId, repoId, { signal });
          return save(ARTIFACT_KINDS.SYSTEM, await derive(ARTIFACT_KINDS.SYSTEM, progress)({ softwareRequirements: parents }));
        });
      }
      if (selectedStages.includes(FOLLOW_ON_STAGE.engineeringArtifacts)) {
        result.engineeringProjectId = await stage(FOLLOW_ON_STAGE.engineeringArtifacts, async onProgress => {
          const { createCodeEngineeringProject } = await import('../design-management/artifacts/codeEngineeringProject');
          return createCodeEngineeringProject({ project, repo, signal, verifyArchitecture: check, onProgress });
        });
      }
      return result;
    } finally { release(); }
  });
}
