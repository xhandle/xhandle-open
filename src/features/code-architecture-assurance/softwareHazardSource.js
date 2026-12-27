import {prepareCompactCodeArchitectureHazardInput} from '../code-architecture-hazard-analysis/codeArchitectureHazardUtils';
import {PAGED_HAZARD} from '../code-architecture-hazard-analysis/hazardRowIndex';
import {organizationProfileContextIdentity} from '../organization-profile/organizationProfile';
import { isCodeArchitectureHazardAnalysisStale } from '../code-architecture-hazard-analysis/codeArchitectureHazardUtils';
import { getLatestCodeArchitectureHazardRun } from '../code-architecture-hazard-analysis/codeArchitectureHazardStore';
import { createHazardRequirementSource } from '../code-architecture-hazard-analysis/hazardRequirementSummary';

export async function resolveSoftwareHazardSource({ projectId, repo = {}, current = null, cbaRows, organizationContext, compatibleOnly = false }) {
  const ids = [...new Set([repo.repoId, repo.repoName, repo.id].filter(Boolean))];
  if (!projectId || !ids.length) return createHazardRequirementSource(current);
  const saved = await Promise.all(ids.map(repoId => getLatestCodeArchitectureHazardRun({ projectId, repoId }, { metadataOnly: true })));
  const candidates = [...saved, current].filter(run => run && (!run.projectId || run.projectId === projectId) && (!run.repoId || ids.includes(run.repoId)));
  const latest = candidates.sort((a,b) => (Date.parse(b.updatedAt || b.createdAt) || 0) - (Date.parse(a.updatedAt || a.createdAt) || 0))[0] || null;
  const loaded = latest && latest !== current
    ? await getLatestCodeArchitectureHazardRun({ projectId, repoId: latest.repoId }, { workingSet: true, paged: true, summaryOnly: true, expectedRevision: latest.storageRevision })
    : latest;
  if (latest && (!loaded || loaded.id !== latest.id || loaded.updatedAt !== latest.updatedAt)) throw new Error('Saved hazard analysis changed. Refresh sources and retry derivation.');
  const selected = createHazardRequirementSource(loaded);
  if (compatibleOnly && (selected?.runState === 'reviewing' || selected?.runState === 'incomplete' || selected?.finalSavePending)) return null;
  if(selected?.[PAGED_HAZARD]?.kind==='ordinal'){
    const input=await prepareCompactCodeArchitectureHazardInput({cbaRows:cbaRows||[]});
    const savedOrganization=selected.organizationProfileProvenance?.effectiveContextIdentity;
    const organizationChanged = organizationContext !== undefined && Boolean(organizationContext || savedOrganization) &&
      organizationProfileContextIdentity(organizationContext || '') !== savedOrganization;
    if (input.architectureSnapshotHash!==selected.architectureSnapshotHash || input.functionalModelSnapshotHash!==selected.functionalModelSnapshotHash || organizationChanged) {
      if (compatibleOnly) return null;
      throw Error('The latest hazard analysis uses outdated architecture or organization guidance. Update the hazard analysis before deriving software requirements.');
    }
    return selected;
  }
  if (organizationContext !== undefined && isCodeArchitectureHazardAnalysisStale({ run: selected, cbaRows: cbaRows || [], organizationContext })) {
    if (compatibleOnly) return null;
    throw new Error("The latest hazard analysis uses outdated architecture or organization guidance. Update the hazard analysis before deriving software requirements.");
  }
  if (cbaRows && /^(HARA|FHA)$/i.test(selected?.hazardMethod || '') &&
      isCodeArchitectureHazardAnalysisStale({ run: selected, cbaRows, organizationContext })) {
    if (compatibleOnly) return null;
    throw new Error(`The latest ${selected.hazardMethod} analysis uses an older architecture. Update that hazard analysis before deriving software requirements.`);
  }
  return selected;
}
