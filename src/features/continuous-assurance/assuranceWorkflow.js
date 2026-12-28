import { ARCHITECTURE_STAGE, architectureFollowOnStages, FOLLOW_ON_STAGE } from '../code-architecture-context/architectureFollowOnStages';
import { runArchitectureFollowOn } from '../code-architecture-context/architectureFollowOn';
import { checkWorkAbort } from '../code-architecture-context/functionalWorkScheduler';
import { architectureFollowOnIdentity } from '../code-architecture-context/architectureFollowOnCheckpoint';
import { codeSourceProvenance } from '../code-architecture-context/codeSourceIdentity';
import {
  codeArchitectureRowsKey, flushArchitectureWrites, readCbaRowsFromIndexedDB, readPublishedArchitectureState,
} from '../code-architecture-assurance/codeArchitectureStorage';
import { activeSourceRevision, readSourceVersionRows } from './sourceVersions';

export const ASSURANCE_PREFERENCES_CHANGED = 'xhandle:assurance-preferences-changed';
export const assuranceSourceId = (project, repo) => JSON.stringify([project.id, repo.id, repo.branch]);
export const assurancePreferenceKey = source => 'xhandle:continuous-assurance:schedule:' + source;
const workflowKey = source => 'xhandle:continuous-assurance:workflow:' + source;

export function readAssuranceWorkflow(source, storage = localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(workflowKey(source)) || 'null');
    return saved?.id && saved.options && saved.rowsIdentity ? saved : null;
  } catch { return null; }
}

export async function enableCompletedRunAssurance({ project, repo, plan, signal }) {
  if (!project?.id || !repo?.id || repo.sourceType === 'local' || !repo.owner || !repo.repo || !repo.branch ||
      !/^[a-f0-9]{40}$/i.test(repo.commitSha || '')) return false;
  const scope = codeArchitectureRowsKey(project.id, repo.id);
  const saved = await readPublishedArchitectureState(scope, { summaryOnly: true, includeRowsIdentity: true, signal });
  if (!saved.hasAnalysis || (plan.identity && architectureFollowOnIdentity(saved.identity) !== plan.identity)) {
    throw new Error('The published architecture changed before Continuous Assurance was enabled.');
  }
  const { sequence } = await activeSourceRevision(scope);
  const source = assuranceSourceId(project, repo);
  const preference = assurancePreferenceKey(source);
  const previous = readAssuranceWorkflow(source);
  if (previous?.id === plan.id) return true;
  checkWorkAbort(signal);
  let frequency;
  try { frequency = JSON.parse(localStorage.getItem(preference))?.frequency; } catch { /* default to nightly */ }
  localStorage.setItem(preference, JSON.stringify({
    enabled: true, frequency: ['1', '6', '12', 'nightly', '168'].includes(frequency) ? frequency : 'nightly',
  }));
  localStorage.setItem(preference + ':architecture-updates', 'automatic');
  localStorage.setItem(workflowKey(source), JSON.stringify({
    id: plan.id, owner: repo.owner, name: repo.repo, options: plan.options,
    rowsIdentity: saved.rowsIdentity, sequence,
    hazardRunId: plan.completed[FOLLOW_ON_STAGE.safety],
    engineeringProjectId: plan.completed[FOLLOW_ON_STAGE.engineeringArtifacts],
  }));
  window.dispatchEvent(new Event(ASSURANCE_PREFERENCES_CHANGED));
  return true;
}

export function workflowForSource(project, repo, storage = localStorage) {
  const workflow = readAssuranceWorkflow(assuranceSourceId(project, repo), storage);
  return workflow?.owner === repo.owner && workflow.name === repo.repo ? workflow : null;
}

export function assuranceWorkflowStages(options) {
  const stages = architectureFollowOnStages(options);
  if (!stages.includes(FOLLOW_ON_STAGE.engineeringArtifacts)) stages.push(FOLLOW_ON_STAGE.engineeringArtifacts);
  return [ARCHITECTURE_STAGE, ...stages];
}

export async function updateAssuranceDownstream({
  project, repo, signal, organization, hazardRegistry, onProgress = () => {}, onSafetyState, resumeOnly = false,
}) {
  const source = assuranceSourceId(project, repo);
  let workflow = workflowForSource(project, repo);
  if (!workflow || !architectureFollowOnStages(workflow.options).length) return null;
  const scope = codeArchitectureRowsKey(project.id, repo.id);
  const readArchitecture = async () => {
    checkWorkAbort(signal);
    await flushArchitectureWrites(scope);
    return readPublishedArchitectureState(scope, { summaryOnly: true, includeRowsIdentity: true, signal });
  };
  const current = await readArchitecture();
  if (!current.hasAnalysis || current.metadata.assuranceUpdate?.synchronized === false) return null;
  if (current.rowsIdentity === workflow.rowsIdentity && !workflow.pending) return null;
  // A finalized architecture can be recovered even if the app quit before
  // starting the downstream workflow. Partial file reviews are fenced above.
  if (resumeOnly && !workflow.pending && !current.metadata.automaticAssurance) return null;
  const save = patch => {
    if (workflowForSource(project, repo)?.id !== workflow.id) throw new Error('A newer end-to-end run replaced this monitoring baseline.');
    workflow = { ...workflow, ...patch };
    localStorage.setItem(workflowKey(source), JSON.stringify(workflow));
  };
  if (!workflow.pending) save({
    pending: { id: crypto.randomUUID(), rowsIdentity: current.rowsIdentity, completed: {}, sequence: (await activeSourceRevision(scope)).sequence },
  });
  const pending = workflow.pending;
  const verifyArchitecture = async () => {
    const saved = await readArchitecture();
    if (!saved.hasAnalysis || saved.metadata.assuranceUpdate?.synchronized === false || saved.rowsIdentity !== pending.rowsIdentity) {
      throw new Error('The saved architecture changed during Continuous Assurance. Restore the pending source version or complete a new end-to-end run.');
    }
    if (workflowForSource(project, repo)?.id !== workflow.id) throw new Error('A newer end-to-end run replaced this monitoring baseline.');
  };
  await verifyArchitecture();
  const cbaRows = await readCbaRowsFromIndexedDB(scope, { signal, immutableEvidence: true });
  if (!cbaRows?.length) throw new Error('The monitored architecture has no saved relationships.');
  const stages = assuranceWorkflowStages(workflow.options);
  await runArchitectureFollowOn({
    options: workflow.options, completed: pending.completed, project,
    repo: { ...repo, ...codeSourceProvenance(current.metadata),
      commitSha: current.metadata.commitSha || repo.commitSha,
      repoId: current.metadata.repoId || repo.repoId || repo.owner + '/' + repo.repo,
      operationalContext: current.metadata.operationalContext || repo.operationalContext,
    },
    cbaRows, signal, organization, hazardRegistry, onSafetyState, verifyArchitecture,
    onProgress: progress => onProgress({ ...progress, stages, completedStages:stages.indexOf(progress.stage) }),
    hazardRunId: 'cba-hazard-' + pending.id, previousHazardRunId: workflow.hazardRunId,
    continuousAssurance: {
      revision: pending.id, engineeringProjectId: workflow.engineeringProjectId,
      includeHazardDocuments: Boolean(workflow.options.safety),
      readPreviousArchitecture: () => readSourceVersionRows(scope, workflow.sequence, workflow.rowsIdentity, signal),
    },
    onStageComplete: (stage, result) => {
      save({ pending: { ...workflow.pending, completed: {
        ...workflow.pending.completed, [stage]: stage === FOLLOW_ON_STAGE.safety ? result.id : result,
      } } });
    },
  });
  await verifyArchitecture();
  save({
    rowsIdentity: pending.rowsIdentity,
    sequence: pending.sequence,
    hazardRunId: workflow.pending.completed[FOLLOW_ON_STAGE.safety] || workflow.hazardRunId,
    pending: null,
  });
  return { updated: true };
}
