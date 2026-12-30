import { webcrypto } from 'crypto';
import { runArchitectureFollowOn } from './architectureFollowOn';
import { architectureFollowOnStatus, readArchitectureFollowOnCheckpoint, saveArchitectureFollowOnCheckpoint, startArchitectureFollowOnCheckpoint } from './architectureFollowOnCheckpoint';
import { FOLLOW_ON_STAGE } from './architectureFollowOnStages';
import { ARTIFACT_KINDS } from '../code-architecture-assurance/artifactDefinitions';
import { DERIVE_BY_KIND } from '../code-architecture-assurance/artifactAI';
import { beginArtifactStorageWork, saveArtifactRowsAsync } from '../code-architecture-assurance/artifactUtils';
import { readArtifactRowsWithRecovery } from '../code-architecture-assurance/artifactReadRecovery';
import { deriveBoundedSoftwareRequirements, latestBoundedArtifact } from '../code-architecture-assurance/boundedSoftwareRequirements';
import { resolveSoftwareHazardSource } from '../code-architecture-assurance/softwareHazardSource';
import { createHazardRunRegistry } from '../code-architecture-hazard-analysis/hazardRunRegistry';
import { runCodeArchitectureHazardAnalysis } from '../code-architecture-hazard-analysis/codeArchitectureHazardRunner';
import { getCodeArchitectureHazardRunById } from '../code-architecture-hazard-analysis/codeArchitectureHazardStore';
import { SCENARIO_STPA } from '../code-architecture-hazard-analysis/codeArchitectureHazardTypes';
import { createRequirementCheckpoint } from '../code-architecture-transfer/requirementCheckpoint';
import { buildTraceabilityRows } from '../code-architecture-assurance/TraceabilityMatrixPanel';
import { createCodeEngineeringProject } from '../design-management/artifacts/codeEngineeringProject';
import { refreshAssuranceDesign } from '../continuous-assurance/assuranceDesign';

jest.mock('../code-architecture-assurance/artifactAI',()=>({DERIVE_BY_KIND:{
  'software-requirements':jest.fn(),'system-requirements':jest.fn(),
}}));
jest.mock('../code-architecture-assurance/artifactUtils',()=>({
  ...jest.requireActual('../code-architecture-assurance/artifactUtils'),
  beginArtifactStorageWork:jest.fn(), ensureArtifactStorageReady:jest.fn(), saveArtifactRowsAsync:jest.fn(),
}));
jest.mock('../code-architecture-assurance/artifactReadRecovery',()=>({readArtifactRowsWithRecovery:jest.fn()}));
jest.mock('../code-architecture-assurance/boundedSoftwareRequirements',()=>({deriveBoundedSoftwareRequirements:jest.fn(),latestBoundedArtifact:jest.fn()}));
jest.mock('../code-architecture-assurance/softwareHazardSource',()=>({resolveSoftwareHazardSource:jest.fn()}));
jest.mock('../code-architecture-hazard-analysis/codeArchitectureHazardRunner',()=>({runCodeArchitectureHazardAnalysis:jest.fn()}));
jest.mock('../code-architecture-hazard-analysis/codeArchitectureHazardStore',()=>({
 ...jest.requireActual('../code-architecture-hazard-analysis/codeArchitectureHazardStore'),
 getCodeArchitectureHazardRunById:jest.fn(),
}));
jest.mock('../code-architecture-transfer/requirementCheckpoint',()=>({createRequirementCheckpoint:jest.fn()}));
jest.mock('../design-management/artifacts/codeEngineeringProject',()=>({createCodeEngineeringProject:jest.fn()}));
jest.mock('../continuous-assurance/assuranceDesign',()=>({refreshAssuranceDesign:jest.fn()}));

const { SOFTWARE, SYSTEM } = ARTIFACT_KINDS;
const project={id:'synthetic-project',name:'Synthetic project'};
const repo={id:'source',repoId:'synthetic/source',repoName:'Synthetic source'};
const cbaRows=[
 {traceId:'FD-1',from:'Sampler',action:'Send sample',to:'Observer',architecture:{csci:'Acquisition'}},
 {traceId:'FD-2',from:'Logger',action:'Store sample',to:'Storage',architecture:{csci:'Logging'}},
];
const operationalContexts=[
 {id:'scenario-1',scenario:'Synthetic run',mode:'Normal',conditions:'Clear',assumptions:''},
 {id:'scenario-2',scenario:'Failover',mode:'Degraded',conditions:'Network loss',assumptions:''},
];
const safety={id:'HAZ-1',projectId:project.id,repoId:repo.repoId,hazardMethod:SCENARIO_STPA,runState:'complete'};
const software=[{id:'SWR-1',internalId:'sw-row',requirementText:'The monitor shall validate a sample.'}];
const system=[{id:'SYS-1',internalId:'sys-row',parentSwRequirement:'SWR-1',requirementText:'The system shall report invalid samples.'}];
const completedStageNames = callback => callback.mock.calls.map(([stage]) => stage);
let stored, release, args;
beforeEach(()=>{
 jest.clearAllMocks();
 stored=new Map();release=jest.fn();
 beginArtifactStorageWork.mockReturnValue(release);
 readArtifactRowsWithRecovery.mockImplementation(async kind=>stored.get(kind)||[]);
 saveArtifactRowsAsync.mockImplementation(async (kind,_project,_repo,rows)=>stored.set(kind,rows));
 latestBoundedArtifact.mockResolvedValue(null);
 runCodeArchitectureHazardAnalysis.mockResolvedValue(safety);
 createRequirementCheckpoint.mockImplementation(()=>jest.fn());
 DERIVE_BY_KIND[SOFTWARE].mockResolvedValue(software);
 DERIVE_BY_KIND[SYSTEM].mockResolvedValue(system);
 resolveSoftwareHazardSource.mockResolvedValue(null);
 args={project,repo,cbaRows,hazardRegistry:createHazardRunRegistry(),verifyArchitecture:jest.fn(),onStageComplete:jest.fn()};
});

test('leaves all optional stages idle when the selections are off', async ()=>{
 await expect(runArchitectureFollowOn({...args,options:{}})).resolves.toBeUndefined();
 expect(beginArtifactStorageWork).not.toHaveBeenCalled();
 expect(runCodeArchitectureHazardAnalysis).not.toHaveBeenCalled();
 expect(DERIVE_BY_KIND[SOFTWARE]).not.toHaveBeenCalled();
 expect(DERIVE_BY_KIND[SYSTEM]).not.toHaveBeenCalled();
});

test('runs safety for the analyzed source, saves software with that safety, and derives system from saved software', async ()=>{
 const progress=jest.fn();
 runCodeArchitectureHazardAnalysis.mockImplementationOnce(async ({confirmScenarioContinuation,setProgress})=>{
  setProgress({indeterminate:true,message:'Planning STPA requests'});
  expect(confirmScenarioContinuation({calls:8})).toBe(true);
  setProgress({indeterminate:true,message:'Validating STPA',completedParts:2,plannedParts:4,progressLabel:'2 of 4 parts processed'});
  setProgress({indeterminate:true,message:'Saving STPA results',completedParts:4,plannedParts:4,progressLabel:'10 findings'});
  return safety;
 });
 const result=await runArchitectureFollowOn({...args,onProgress:progress,options:{safety:true,software:true,system:true,operationalContexts}});
 expect(runCodeArchitectureHazardAnalysis).toHaveBeenCalledWith(expect.objectContaining({
  projectId:project.id,repoMeta:repo,cbaRows,method:SCENARIO_STPA,selectedOperationalContextId:'all',
  operationalContexts,scenarioSelectionScope:'run',focusedEvidence:false,
 }));
 expect(progress).toHaveBeenCalledWith(expect.objectContaining({message:'Planning STPA requests',indeterminate:true}));
 expect(progress).toHaveBeenCalledWith(expect.objectContaining({message:'Validating STPA',step:2,total:4,indeterminate:false,progressLabel:'2 of 4 parts processed'}));
 expect(progress).toHaveBeenCalledWith(expect.objectContaining({message:'Saving STPA results',indeterminate:true,progressLabel:'10 findings'}));
 expect(DERIVE_BY_KIND[SOFTWARE]).toHaveBeenCalledWith(expect.objectContaining({
  cbaRows,hazardAnalysis:expect.objectContaining({id:safety.id}),
 }));
 expect(DERIVE_BY_KIND[SOFTWARE].mock.calls[0][0].onProgress.requestCheckpoint).toEqual(expect.any(Function));
 expect(resolveSoftwareHazardSource).not.toHaveBeenCalled();
 expect(DERIVE_BY_KIND[SYSTEM]).toHaveBeenCalledWith(expect.objectContaining({softwareRequirements:stored.get(SOFTWARE)}));
 expect(createRequirementCheckpoint.mock.calls.map(call=>call.slice(0,3))).toEqual([[project.id,repo.id,SOFTWARE],[project.id,repo.id,SYSTEM]]);
 expect(completedStageNames(args.onStageComplete)).toEqual(['Safety analysis','Software Requirements','System Requirements']);
 expect(result).toEqual({safety,software:1,system:1});
 expect(release).toHaveBeenCalledTimes(1);
});

test('stopping the follow-on run prevents further hazard recovery requests', async ()=>{
 const controller=new AbortController();
 runCodeArchitectureHazardAnalysis.mockImplementationOnce(async ({confirmScenarioContinuation,signal})=>{
  expect(confirmScenarioContinuation({calls:8})).toBe(true);
  controller.abort();
  expect(signal.aborted).toBe(true);
  expect(confirmScenarioContinuation({calls:8})).toBe(false);
  return safety;
 });
 await expect(runArchitectureFollowOn({...args,signal:controller.signal,options:{safety:true,system:true,operationalContexts}}))
  .rejects.toMatchObject({name:'AbortError'});
 expect(args.onStageComplete).not.toHaveBeenCalled();
 expect(DERIVE_BY_KIND[SOFTWARE]).not.toHaveBeenCalled();
 expect(release).toHaveBeenCalledTimes(1);
});

test('engineering artifacts alone runs both requirement stages and hands off only after both saves', async () => {
 const checkpoints = [];
 args.onStageComplete.mockImplementation(stage => checkpoints.push(['saved', stage]));
 createCodeEngineeringProject.mockImplementationOnce(async ({ project: owner, repo: source }) => {
  expect(owner).toBe(project);
  expect(source).toBe(repo);
  expect(stored.get(SOFTWARE)).toEqual(software);
  expect(stored.get(SYSTEM)).toEqual(system);
  return 'se-project:synthetic';
 });
 await expect(runArchitectureFollowOn({ ...args, options: { engineeringArtifacts: true },
  onProgress: ({stage}) => checkpoints.push(['working', stage]),
 })).resolves.toEqual({
  software: 1, system: 1, engineeringProjectId: 'se-project:synthetic',
 });
 expect(completedStageNames(args.onStageComplete)).toEqual(['Software Requirements', 'System Requirements', 'Systems Engineering Artifacts']);
 expect(checkpoints).toEqual([
  ['working', 'Software Requirements'], ['saved', 'Software Requirements'],
  ['working', 'System Requirements'], ['saved', 'System Requirements'],
  ['working', 'Systems Engineering Artifacts'], ['saved', 'Systems Engineering Artifacts'],
 ]);
 expect(runCodeArchitectureHazardAnalysis).not.toHaveBeenCalled();
});

test('a failed system requirement save prevents the engineering handoff', async () => {
 saveArtifactRowsAsync.mockImplementation(async (kind, _project, _repo, rows) => {
  if (kind === SYSTEM) throw new Error('Storage unavailable');
  stored.set(kind, rows);
 });
 await expect(runArchitectureFollowOn({ ...args, options: { engineeringArtifacts: true } })).rejects.toThrow('System Requirements: Storage unavailable');
 expect(createCodeEngineeringProject).not.toHaveBeenCalled();
 expect(stored.get(SOFTWARE)).toEqual(software);
});

test.each([true, false])('handles a rejected system merge before the engineering handoff when separate drafts are available: %s', async recoverySucceeds => {
 const parents = ['Sensor', 'Recorder', 'Display'].map((name, index) => ({
  id: `SWR-${index + 1}`,
  requirementText: `The ${name} shall report its status.`, allocatedArchitecture: name,
  engineeringObligation: { identity: name },
 }));
 DERIVE_BY_KIND[SOFTWARE].mockResolvedValueOnce(parents);
 DERIVE_BY_KIND[SYSTEM].mockImplementationOnce(jest.requireActual('../code-architecture-assurance/artifactAI').DERIVE_BY_KIND[SYSTEM]);
 createRequirementCheckpoint.mockImplementation(() => (_basis, generate) => generate());
 const requests = [];
 const previousFetch = global.fetch;
 global.fetch = jest.fn(async (_url, options) => {
  const payload = JSON.parse(JSON.parse(options.body).messages[1].content);
  requests.push(payload);
  const reply = value => ({ ok: true, json: async () => ({ answer: JSON.stringify(value) }) });
  if (payload.proposals) return reply({
   reviews: payload.proposals.map(({ id }) => ({ id, accepted: false, reason: 'Two separate status indicators are required.' })),
  });
  const draft = (sourceIds, text) => ({
   actor: 'System', text, sourceIds, trigger: '', applicability: '', reviewIssues: [],
   verificationObjectives: ['Observe the matching status indicator.'],
  });
  if (payload.sources.length === 3) return reply({
   obligations: [draft(['P-1', 'P-2'], 'The system shall display combined status.')],
  });
  if (payload.separateSources && !recoverySucceeds) return reply({ obligations: [] });
  return reply({ obligations: payload.sources.map(({ id, allocation }) =>
   draft([id], `The system shall display the ${allocation} status.`)) });
 });
 try {
  createCodeEngineeringProject.mockImplementationOnce(async () => {
   expect(stored.get(SYSTEM).map(row => [row.parentSwRequirement, row.requirementText])).toEqual([
    ['SWR-3', 'The system shall display the Display status.'],
    ['SWR-1', 'The system shall display the Sensor status.'],
    ['SWR-2', 'The system shall display the Recorder status.'],
   ]);
   expect(stored.get(SYSTEM).every(row => row.derivationStatus !== 'partial')).toBe(true);
   return 'se-project:recovered';
  });
  const run = runArchitectureFollowOn({ ...args, options: { engineeringArtifacts: true } });
  if (recoverySucceeds) {
   await expect(run).resolves.toMatchObject({ system: 3, engineeringProjectId: 'se-project:recovered' });
   expect(completedStageNames(args.onStageComplete)).toEqual(['Software Requirements', 'System Requirements', 'Systems Engineering Artifacts']);
  } else {
   await expect(run).rejects.toThrow('System Requirements: Derivation incomplete. Available results were saved.');
   expect(stored.get(SYSTEM).filter(row => row.derivationStatus === 'partial')).toHaveLength(2);
   expect(createCodeEngineeringProject).not.toHaveBeenCalled();
   expect(completedStageNames(args.onStageComplete)).toEqual(['Software Requirements']);
  }
  expect(requests[1].sources.map(({ id }) => id)).toEqual(['P-3']);
  const retry = requests.find(payload => payload.separateSources);
  expect(retry.sources.map(({ id }) => id)).toEqual(['P-1', 'P-2']);
 } finally {
  global.fetch = previousFetch;
  createCodeEngineeringProject.mockReset();
 }
});

test('the automatic workflow reaches system requirements after targeted recovery of missing software evidence', async () => {
 const real = jest.requireActual('../code-architecture-assurance/artifactAI').DERIVE_BY_KIND;
 DERIVE_BY_KIND[SOFTWARE].mockImplementationOnce(real[SOFTWARE]);
 DERIVE_BY_KIND[SYSTEM].mockImplementationOnce(real[SYSTEM]);
 createRequirementCheckpoint.mockImplementation(() => (_basis, generate) => generate());
 const arch = Array.from({length:49}, (_,i) => ({
  traceId:`FD-${i+1}`, from:'Sampler', action:`Send sample from channel ${i+1}`, to:'Observer',
  architecture: {subsystem:'Sampling',csci:'Intake'},
 }));
 const header = ['Source Trace IDs','Trace ID','Derived Safety Constraint ID','Software Safety Requirement','Verification','Safety Significant'];
 const findings = Array.from({length:28}, (_,i) => [
  i<20 ? `FD-${i+1}; FD-${i+2}` : '', i===20 ? 'FD-21' : '', `DSC-${i+1}`,
  `The sampler shall reject expired samples on channel ${i+1}.`, `Inject an expired sample on channel ${i+1}.`, 'Yes',
 ]);
 runCodeArchitectureHazardAnalysis.mockResolvedValue({...safety, generatedSheets:{Summary:[header,...findings]}});
 let omitted;
 const previousFetch = global.fetch;
 global.fetch = jest.fn(async (_url, options) => {
  const payload = JSON.parse(JSON.parse(options.body).messages[1].content);
  let sources = payload.sources;
  if (payload.artifact==='software requirements' && !omitted) {
   omitted=sources[1].id;
   sources=sources.filter(source=>source.id!==omitted);
  }
  if (payload.targets) return {ok:true,json:async()=>({answer:JSON.stringify({obligations:sources.map(source=>({
   owner:source.from, text:`The sampler shall report rejection for ${source.id}.`,
   sourceIds:[source.id], basis:'interaction', type:'Functional', title:'Report rejection', verificationMethod:'Test',
   acceptanceCriteria:`Inject a rejected sample for ${source.id} and observe the report.`,
   rationale:'', openItems:'',
  }))})})};
  const obligations=sources.map(source=>({
   actor:'Sampler', text:`The sampler shall report rejection for ${source.sourceId}.`,
   verificationObjectives:[`Inject a rejected sample for ${source.sourceId} and observe the report.`],
   sourceIds:[source.id], trigger:'', applicability:'', reviewIssues:[],
  }));
  return {ok:true,json:async()=>({answer:JSON.stringify({obligations})})};
 });
 try {
  await expect(runArchitectureFollowOn({...args,cbaRows:arch,options:{safety:true,system:true,operationalContexts}}))
   .resolves.toMatchObject({software:77,system:77});
  const sw=stored.get(SOFTWARE), sys=stored.get(SYSTEM);
  expect(sw.filter(row=>row.derivationStatus==='partial')).toHaveLength(7);
  const carried=new Map(sys.flatMap(row=>row.obligationEvidence
   .filter(item=>item.type==='hazard').map(item=>[item.sourceId,item.verificationText])));
  expect(carried).toEqual(new Map(findings.map(row=>[row[2],row[4]])));
  expect(sys.every(row=>row.rationale==='' && row.derivationStatus!=='partial')).toBe(true);
  const requests=global.fetch.mock.calls.map(([,options])=>JSON.parse(JSON.parse(options.body).messages[1].content));
  const softwareRequests = requests.filter(payload => payload.artifact === 'software requirements');
  expect(softwareRequests.every(payload => !payload.proposals && payload.sources.every(source => source.id.startsWith('A-')))).toBe(true);
  expect(requests.some(payload=>payload.artifact==='software requirements' &&
   payload.sources.length===1 && payload.sources[0].id===omitted)).toBe(true);
  expect(completedStageNames(args.onStageComplete)).toEqual(['Safety analysis','Software Requirements','System Requirements']);
 } finally {
  global.fetch=previousFetch;
 }
});

test('software alone uses only a compatible saved safety source and leaves saved system requirements in place', async ()=>{
 stored.set(SYSTEM,system);
 await runArchitectureFollowOn({...args,options:{software:true}});
 expect(resolveSoftwareHazardSource).toHaveBeenCalledWith(expect.objectContaining({projectId:project.id,repo,cbaRows,compatibleOnly:true}));
 expect(runCodeArchitectureHazardAnalysis).not.toHaveBeenCalled();
 expect(DERIVE_BY_KIND[SYSTEM]).not.toHaveBeenCalled();
 expect(stored.get(SYSTEM)).toBe(system);
});

test('regenerating software preserves an unchanged parent and does not rebind a changed parent', async () => {
 const original = {...software[0],sourceTraceId:'FD-1',engineeringObligation:{identity:'sample-check'}};
 const stable = {...software[0],id:'SWR-2',sourceTraceId:'FD-2',engineeringObligation:{identity:'sample-store'}};
 const systems = [
  system[0],
  {...system[0],id:'SYS-2',parentSwRequirement:'',traceLinks:[{targetType:'software-requirement',targetId:stable.id}]},
 ];
 const regenerated = [
  {...stable,id:original.id,internalId:'new-draft'},
  {...original,id:stable.id,requirementText:'The logger shall archive a sample.',sourceTraceId:'FD-2',engineeringObligation:{identity:'sample-archive'}},
 ];
 stored.set(SOFTWARE,[original,stable]);
 stored.set(SYSTEM,systems);
 DERIVE_BY_KIND[SOFTWARE].mockResolvedValue(regenerated);
 for (let run=0;run<2;run++) {
  await runArchitectureFollowOn({...args,options:{software:true}});
  expect(stored.get(SOFTWARE).map(row=>row.id)).toEqual(['SWR-2','SWR-003']);
  expect(stored.get(SYSTEM)).toBe(systems);
 }
 const matrix = buildTraceabilityRows({cbaRows,softwareRows:stored.get(SOFTWARE),systemRows:systems});
 expect(matrix.find(row=>row.systemRequirement==='SYS-1')).toMatchObject({
  softwareRequirement:'SWR-1',traceCompleteness:'Broken Child Software Requirement Link',
 });
 expect(matrix.find(row=>row.systemRequirement==='SYS-2')).toMatchObject({
  softwareRequirement:'SWR-2',sourceFunction:'Logger',traceCompleteness:'Complete',
 });
});

test('a change to system parent IDs during generation prevents software publication', async () => {
 stored.set(SYSTEM,system);
 DERIVE_BY_KIND[SOFTWARE].mockImplementationOnce(async () => {
  stored.set(SYSTEM,[{...system[0],parentSwRequirement:'SWR-2'}]);
  return software;
 });
 await expect(runArchitectureFollowOn({...args,options:{software:true}}))
  .rejects.toThrow('Saved system requirement links changed during generation');
 expect(saveArtifactRowsAsync).not.toHaveBeenCalled();
});

test('safety alone runs without opening the requirements sources', async ()=>{
 await runArchitectureFollowOn({...args,options:{safety:true,operationalContexts}});
 expect(readArtifactRowsWithRecovery).not.toHaveBeenCalled();
 expect(saveArtifactRowsAsync).not.toHaveBeenCalled();
 expect(DERIVE_BY_KIND[SOFTWARE]).not.toHaveBeenCalled();
});

test('keeps published software and stops before sending system requests if paged software cannot be loaded whole', async ()=>{
 const pagedSafety={...safety,__xhandlePagedHazard:{kind:'ordinal'}};
 runCodeArchitectureHazardAnalysis.mockResolvedValue(pagedSafety);
 deriveBoundedSoftwareRequirements.mockResolvedValue({committed:30000,metadata:{derivationReport:{}}});
 let softwareReads=0;
 readArtifactRowsWithRecovery.mockImplementation(async kind=>{
  if(kind===SOFTWARE && ++softwareReads===2)throw new Error('The saved table exceeds the size limit.');
  return [];
 });
 await expect(runArchitectureFollowOn({...args,options:{safety:true,system:true,operationalContexts}})).rejects.toThrow('System Requirements: The saved table exceeds the size limit.');
 expect(deriveBoundedSoftwareRequirements).toHaveBeenCalledWith(expect.objectContaining({cbaRows,hazardAnalysis:expect.objectContaining({id:safety.id}),beforePublish:expect.any(Function)}));
 expect(DERIVE_BY_KIND[SYSTEM]).not.toHaveBeenCalled();
 expect(completedStageNames(args.onStageComplete)).toEqual(['Safety analysis','Software Requirements']);
});

test('does not start dependent stages after the selected safety analysis fails', async ()=>{
 runCodeArchitectureHazardAnalysis.mockRejectedValue(new Error('Synthetic failure'));
 await expect(runArchitectureFollowOn({...args,options:{safety:true,system:true,operationalContexts}})).rejects.toThrow('Safety analysis: Synthetic failure');
 expect(DERIVE_BY_KIND[SOFTWARE]).not.toHaveBeenCalled();
 expect(DERIVE_BY_KIND[SYSTEM]).not.toHaveBeenCalled();
 expect(saveArtifactRowsAsync).not.toHaveBeenCalled();
 expect(release).toHaveBeenCalledTimes(1);
});

test('saves recoverable software results and reports the blocker before system derivation', async () => {
 const partial = [
  ...software,
  {id:'SWR-2',requirementText:'The monitor shall acknowledge a sample.',derivationStatus:'partial'},
 ];
 partial.derivationReport={failedBatches:1,partialRows:1,failures:['A draft was missing an observable verification objective.']};
 DERIVE_BY_KIND[SOFTWARE].mockResolvedValueOnce(partial);
 await expect(runArchitectureFollowOn({...args,options:{system:true}}))
  .rejects.toThrow('Derivation incomplete. Available results were saved. A draft was missing an observable verification objective.');
 expect(stored.get(SOFTWARE)).toHaveLength(2);
 expect(DERIVE_BY_KIND[SYSTEM]).not.toHaveBeenCalled();
});

test('checks the architecture again before publishing generated requirements', async ()=>{
 DERIVE_BY_KIND[SOFTWARE].mockImplementationOnce(async ()=>{
  args.verifyArchitecture.mockRejectedValue(new Error('Source changed'));
  return software;
 });
 await expect(runArchitectureFollowOn({...args,options:{system:true}})).rejects.toThrow('Software Requirements: Source changed');
 expect(saveArtifactRowsAsync).not.toHaveBeenCalled();
 expect(DERIVE_BY_KIND[SYSTEM]).not.toHaveBeenCalled();
});

test('a stopped pipeline resumes from its saved stage and uses its original hazard results', async ()=>{
 const controller=new AbortController();
 const storage = {
  values: new Map(),
  getItem(key) { return this.values.get(key); },
  setItem(key, value) { this.values.set(key, value); },
 };
 const previousCrypto = Object.getOwnPropertyDescriptor(window, 'crypto');
 Object.defineProperty(window, 'crypto', { configurable:true, value:webcrypto });
 const scope = 'cba:synthetic-project:source';
 const options = {safety:true,engineeringArtifacts:true,operationalContexts};
 let plan;
 try { plan = startArchitectureFollowOnCheckpoint(scope, {options, identity:'saved-architecture'}, storage); }
 finally {
  if (previousCrypto) Object.defineProperty(window, 'crypto', previousCrypto);
  else delete window.crypto;
 }
 args.onStageComplete.mockImplementation((label, result) => {
  saveArchitectureFollowOnCheckpoint(scope, {...plan, completed:{[label]:result.id}}, storage);
  controller.abort();
 });
 await expect(runArchitectureFollowOn({...args,signal:controller.signal,options})).rejects.toMatchObject({name:'AbortError'});
 expect(DERIVE_BY_KIND[SOFTWARE]).not.toHaveBeenCalled();
 const restored = readArchitectureFollowOnCheckpoint(scope, storage);
 expect(restored).toMatchObject({options, completed:{[FOLLOW_ON_STAGE.safety]:safety.id}});
 expect(architectureFollowOnStatus(scope, restored)).toMatchObject({state:'canceled', completedStages:2, safetySaved:true});
 expect(readArchitectureFollowOnCheckpoint('cba:synthetic-project:other-source', storage)).toBeNull();

 getCodeArchitectureHazardRunById.mockResolvedValueOnce(safety);
 createCodeEngineeringProject.mockResolvedValueOnce('se-project:resumed');
 const onStageComplete = jest.fn();
 await runArchitectureFollowOn({...args, options:restored.options, completed:restored.completed, onStageComplete, engineeringProjectId:'se-project:resumed'});
 expect(runCodeArchitectureHazardAnalysis).toHaveBeenCalledTimes(1);
 expect(getCodeArchitectureHazardRunById).toHaveBeenCalledWith(safety.id, expect.objectContaining({paged:true}));
 expect(DERIVE_BY_KIND[SOFTWARE]).toHaveBeenCalledWith(expect.objectContaining({hazardAnalysis:safety}));
 expect(resolveSoftwareHazardSource).not.toHaveBeenCalled();
 expect(stored.get(SOFTWARE)).toHaveLength(1);
 expect(completedStageNames(onStageComplete)).toEqual([FOLLOW_ON_STAGE.software,FOLLOW_ON_STAGE.system,FOLLOW_ON_STAGE.engineeringArtifacts]);
 expect(createCodeEngineeringProject).toHaveBeenCalledWith(expect.objectContaining({id:'se-project:resumed'}));
 saveArchitectureFollowOnCheckpoint(scope, {...restored,finished:true}, storage);
 expect(readArchitectureFollowOnCheckpoint(scope, storage)).toBeNull();
 expect(() => saveArchitectureFollowOnCheckpoint(scope, restored, storage)).toThrow(/replaced/);
});

test('a run interrupted in the artifact handoff skips both saved requirements stages', async () => {
 const options = {engineeringArtifacts:true};
 const completed = {[FOLLOW_ON_STAGE.software]:1,[FOLLOW_ON_STAGE.system]:1};
 createCodeEngineeringProject.mockResolvedValueOnce('se-project:saved');
 await runArchitectureFollowOn({...args, options, completed, engineeringProjectId:'se-project:saved'});
 expect(DERIVE_BY_KIND[SOFTWARE]).not.toHaveBeenCalled();
 expect(DERIVE_BY_KIND[SYSTEM]).not.toHaveBeenCalled();
 expect(args.onStageComplete).toHaveBeenCalledTimes(1);
 expect(args.onStageComplete).toHaveBeenCalledWith(FOLLOW_ON_STAGE.engineeringArtifacts, 'se-project:saved');
});

test('a run interrupted after hazard publication recovers its saved hazards without new requests', async () => {
 const hazardRunId = 'cba-hazard-synthetic-resume';
 const saved = {...safety,id:hazardRunId};
 getCodeArchitectureHazardRunById.mockResolvedValueOnce(saved);
 await runArchitectureFollowOn({...args, options:{safety:true,software:true,operationalContexts}, hazardRunId});
 expect(runCodeArchitectureHazardAnalysis).not.toHaveBeenCalled();
 expect(args.onStageComplete).toHaveBeenCalledWith(FOLLOW_ON_STAGE.safety,saved);
 expect(DERIVE_BY_KIND[SOFTWARE]).toHaveBeenCalledWith(expect.objectContaining({hazardAnalysis:saved}));
});

test('Continuous Assurance updates hazards, requirements and linked design in publish order', async () => {
 const old = {...safety,id:'prior-safety'};
 const refreshed = {...safety,id:'cba-hazard-update'};
 getCodeArchitectureHazardRunById.mockImplementation(async id => id === old.id ? old : null);
 runCodeArchitectureHazardAnalysis.mockResolvedValueOnce(refreshed);
 const phases = [];
 refreshAssuranceDesign.mockImplementationOnce(async () => {
  expect(stored.get(SOFTWARE)).toHaveLength(1);
  expect(stored.get(SYSTEM)).toHaveLength(1);
  phases.push('design');
  return 1;
 });
 DERIVE_BY_KIND[SOFTWARE].mockImplementationOnce(async input => {
  expect(input.hazardAnalysis).toEqual(refreshed);
  phases.push('software');
  return software;
 });
 DERIVE_BY_KIND[SYSTEM].mockImplementationOnce(async input => {
  expect(input.softwareRequirements).toEqual(stored.get(SOFTWARE));
  phases.push('system');
  return system;
 });
 await runArchitectureFollowOn({...args, options:{safety:true,system:true,operationalContexts}, previousHazardRunId:old.id,
  hazardRunId:refreshed.id, continuousAssurance:{ revision:'fixture-update' }});
 expect(runCodeArchitectureHazardAnalysis).toHaveBeenCalledWith(expect.objectContaining({ previousRun:old, incremental:true, hazardRunId:refreshed.id }));
 expect(phases).toEqual(['software','system','design']);
 expect(completedStageNames(args.onStageComplete)).toEqual([
  FOLLOW_ON_STAGE.safety,FOLLOW_ON_STAGE.software,FOLLOW_ON_STAGE.system,FOLLOW_ON_STAGE.engineeringArtifacts,
 ]);
 expect(createCodeEngineeringProject).not.toHaveBeenCalled();
});

test('does not run Hazard Analysis until scenarios have been explicitly selected',async()=>{
 await expect(runArchitectureFollowOn({...args,options:{safety:true,system:true}})).rejects.toThrow('Select at least one scenario');
 expect(runCodeArchitectureHazardAnalysis).not.toHaveBeenCalled();
 expect(DERIVE_BY_KIND[SOFTWARE]).not.toHaveBeenCalled();
});
