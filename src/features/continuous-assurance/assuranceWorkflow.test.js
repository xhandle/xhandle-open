import { IDBFactory } from 'fake-indexeddb';
import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import { serialize, deserialize } from 'v8';
import { runArchitectureFollowOn } from '../code-architecture-context/architectureFollowOn';
import { FOLLOW_ON_STAGE } from '../code-architecture-context/architectureFollowOnStages';
import {
  codeArchitectureRowsKey, openCbaIndexedDB, writeCbaRowsToIndexedDB, XHANDLE_IDB_CBA_STORE,
} from '../code-architecture-assurance/codeArchitectureStorage';
import { putRawRecord } from '../code-architecture-storage/chunkedRecord';
import { protectSourceCheckpoint } from './sourceCheckpoints';
import { assurancePreferenceKey, assuranceSourceId, enableCompletedRunAssurance, updateAssuranceDownstream, workflowForSource } from './assuranceWorkflow';

jest.mock('../code-architecture-context/architectureFollowOn', () => ({ runArchitectureFollowOn: jest.fn() }));
const project = { id: 'fixture-project' };
const repo = { id: 'fixture-source', repoId: 'fixture/repository', owner: 'fixture', repo: 'repository', branch: 'main', commitSha:'a'.repeat(40) };
const scope = codeArchitectureRowsKey(project.id, repo.id);
const before = [{ from:'Sampler', action:'Send data', to:'Monitor' }];
const after = [{ from:'Sampler', action:'Send validated data', to:'Monitor' }];
const plan = { id:'initial-run', options:{ safety:true, engineeringArtifacts:true, operationalContexts:[{ id:'sample', scenario:'Sampling' }] },
  completed:{ [FOLLOW_ON_STAGE.safety]:'baseline-safety', [FOLLOW_ON_STAGE.engineeringArtifacts]:'se-project:fixture' } };

beforeEach(async () => {
  global.indexedDB = new IDBFactory();
  global.TextEncoder = TextEncoder;
  global.structuredClone = value => deserialize(serialize(value));
  Object.defineProperty(window, 'crypto', { value:webcrypto, configurable:true });
  localStorage.clear();
  runArchitectureFollowOn.mockReset();
  expect(await writeCbaRowsToIndexedDB(scope, before)).toBe(true);
});

async function metadata(value) {
  const db = await openCbaIndexedDB();
  try { await putRawRecord(db, XHANDLE_IDB_CBA_STORE, scope + ':metadata', value); }
  finally { db.close(); }
}

test('a completed run enables its schedule and skips unchanged or partially published architecture', async () => {
  const key = assurancePreferenceKey(assuranceSourceId(project, repo));
  localStorage.setItem(key, JSON.stringify({ enabled:false, frequency:'6' }));
  await expect(enableCompletedRunAssurance({ project, repo, plan })).resolves.toBe(true);
  expect(JSON.parse(localStorage.getItem(key))).toEqual({ enabled:true, frequency:'6' });
  expect(localStorage.getItem(key + ':architecture-updates')).toBe('automatic');
  expect(workflowForSource(project, { ...repo, branch:'another' })).toBeNull();
  expect(workflowForSource(project, { ...repo, owner:'different' })).toBeNull();
  expect(await updateAssuranceDownstream({ project, repo })).toBeNull();
  await writeCbaRowsToIndexedDB(scope, after);
  await metadata({ assuranceUpdate:{ synchronized:false } });
  expect(await updateAssuranceDownstream({ project, repo })).toBeNull();
  expect(runArchitectureFollowOn).not.toHaveBeenCalled();
});

test('retry keeps the published target and its finished hazard stage', async () => {
  await enableCompletedRunAssurance({ project, repo, plan });
  await protectSourceCheckpoint(scope, { baselineSha:repo.commitSha });
  await writeCbaRowsToIndexedDB(scope, after);
  await metadata({ assuranceUpdate:{ synchronized:true }, automaticAssurance:{ id:'fixture-update' } });

  runArchitectureFollowOn.mockImplementationOnce(async args => {
    expect(args.cbaRows).toEqual(after);
    expect(args.previousHazardRunId).toBe('baseline-safety');
    expect(await args.continuousAssurance.readPreviousArchitecture()).toEqual(before);
    expect(args.continuousAssurance.engineeringProjectId).toBe('se-project:fixture');
    await args.onStageComplete(FOLLOW_ON_STAGE.safety, { id:'updated-safety' });
    throw new Error('Synthetic software interruption');
  });
  await expect(updateAssuranceDownstream({ project, repo })).rejects.toThrow('Synthetic software interruption');
  const pending = workflowForSource(project, repo).pending;
  expect(pending.completed).toEqual({ [FOLLOW_ON_STAGE.safety]:'updated-safety' });
  runArchitectureFollowOn.mockImplementationOnce(async args => {
    expect(args.completed).toEqual(pending.completed);
    expect(args.hazardRunId).toBe('cba-hazard-' + pending.id);
    await args.onStageComplete(FOLLOW_ON_STAGE.software, 2);
    await args.onStageComplete(FOLLOW_ON_STAGE.system, 1);
    await args.onStageComplete(FOLLOW_ON_STAGE.engineeringArtifacts, 3);
  });
  await expect(updateAssuranceDownstream({ project, repo, resumeOnly:true })).resolves.toEqual({ updated:true });
  expect(workflowForSource(project, repo)).toMatchObject({ pending:null, hazardRunId:'updated-safety' });
  expect(await updateAssuranceDownstream({ project, repo })).toBeNull();
  expect(runArchitectureFollowOn).toHaveBeenCalledTimes(2);
});
