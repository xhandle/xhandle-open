import { ARTIFACT_KINDS } from '../code-architecture-assurance/artifactDefinitions';
import { softwareObligationInputs } from '../code-architecture-assurance/evidenceObligationDraft';
import { planSoftwareCatalogUpdate, softwareRequirementCatalog } from '../code-architecture-assurance/softwareRequirementCatalog';
import { assuranceRequirementSequence, planAssuranceSystemRequirements, reconcileAssuranceRequirements } from './assuranceRequirements';

test('software impact isolates a changed interface and retains requirements from independent CSCIs', () => {
  const rows = [
    { traceId:'input', from:'Sampler', action:'Publish sample', to:'Monitor', architecture:{ subsystem:'Fixture', csci:'Acquisition' } },
    { traceId:'archive', from:'Logger', action:'Write log', to:'Storage', architecture:{ subsystem:'Fixture', csci:'Recording' } },
  ];
  const catalog = source => softwareRequirementCatalog(softwareObligationInputs(source).entries);
  const before = catalog(rows);
  const after = catalog([{ ...rows[0], action:'Publish validated sample' }, rows[1]]);
  const saved = [...before.functions.values()].filter(fn => fn.owner).map(fn => ({
    id: fn.id, allocatedFunctionId: fn.sourceId, engineeringObligation:{ identity:fn.sourceId }, source:'ai-generated',
  }));
  const plan = planSoftwareCatalogUpdate(after, before, saved);
  const retainedOwner = [...before.functions.values()].find(fn => fn.name === 'Logger').sourceId;
  expect(plan.retained.map(row => row.allocatedFunctionId)).toEqual([retainedOwner]);
  expect(after.payload(plan.targets).sources.every(source => source.action !== 'Write log')).toBe(true);
  expect(planSoftwareCatalogUpdate(before, before, saved).targets).toEqual([]);
});

test('system impact keeps independent requirements and retires generated rows with removed parents', () => {
  const system = (id, parent, revision) => ({ id, source:'ai-generated', parentSwRequirement:parent,
    obligationEvidence:[{ type:'parent', role:'supports', sourceId:parent, revision }] });
  const previous = [system('SYS-001', 'SWR-001', 'old'), system('SYS-002', 'SWR-002', 'same'),
    system('SYS-003', 'SWR-003', 'removed'), { id:'manual', source:'manual', requirementText:'A reviewed requirement.' }];
  const software = [{ id:'SWR-001', updatedAt:'changed' }, { id:'SWR-002', updatedAt:'same' }];
  const plan = planAssuranceSystemRequirements(software, previous);
  expect(plan.inputs).toEqual([software[0]]);
  const rows = reconcileAssuranceRequirements(ARTIFACT_KINDS.SYSTEM, [
    { ...system('SYS-001', 'SWR-001', 'changed'), requirementText:'The system shall report validated samples.' },
  ], previous, plan.retained);
  expect(rows).toEqual([previous[1], previous[3], expect.objectContaining({ id:'SYS-004', parentSwRequirement:'SWR-001' })]);
});

test('a later update never reuses a removed requirement ID', () => {
  const kind = ARTIFACT_KINDS.SYSTEM;
  const scope = 'fixture:requirements';
  const latest = () => assuranceRequirementSequence(scope, kind);
  const old = [{ id:'SYS-010', source:'ai-generated' }];
  expect(reconcileAssuranceRequirements(kind, [], old, [], latest())).toEqual([]);
  expect(reconcileAssuranceRequirements(kind, [{ id:'SYS-001' }], [], [], latest())[0].id).toBe('SYS-011');
});
