import { csciSoftwareArtifacts, readCodeCsciCatalog, requireCsciSelections, resolveCodeCsciSource } from './codeCsciSources';
import { architectureSourceKey } from './architectureSources';
import { putArtifactJob } from './artifactJobSummary';
import { captureLiveSources, assertOwner } from './artifactSources';
import { semanticHash, newId, getTemplate, validateConfig } from './artifactModel';
import { makeArtifactJob, readArtifactStorage, writeArtifactStorage } from './artifactRepository';
import { ENGINEERING_PROJECT_TYPE } from './engineeringProjectModel';
import { isSafetyArtifact } from './safetyArtifactTypes';
import { CODE_REQUIREMENT_IMPORT, importsCodeRequirements, requirementDerivationMode } from './requirementDerivation';
import { requestArtifactWorker } from './requestArtifactWorker';

// Update evidence selection without discarding accepted objects or historical links.
// Invalidate old run tokens so late generation responses cannot publish old sources.
export async function updateArchitectureSources(id, selections, {scenarioSources, scenarioSourcesByArtifact, onProgress} = {}) {
  onProgress?.({ stage: 'Checking the selected sources' });
  requireCsciSelections(selections);
  const initial = await readArtifactStorage(db => db.get('metadata', id));
  if (!initial || initial.deleted) throw new Error('This design item no longer exists.');
  if (initial.programId) throw new Error('Change source diagrams from the owning systems engineering project.');
  const isProgram = initial.recordType === ENGINEERING_PROJECT_TYPE;
  const codeImport = initial.config.requirementDerivation === CODE_REQUIREMENT_IMPORT;
  const mode = codeImport ? CODE_REQUIREMENT_IMPORT : requirementDerivationMode({ architectureSources: selections, ownerProjects: initial.ownerProjects || initial.config.ownerProjects, workspaceType: initial.config.workspaceType });
  const records = isProgram ? await readArtifactStorage(db => Promise.all(initial.members.map(member => db.get('metadata', member.id)))) : [initial];
  const scopedArtifacts = codeImport ? [] : csciSoftwareArtifacts(selections,initial.config.system);
  const scopeId = source => source && JSON.stringify([architectureSourceKey(source),source.csciKeys?.[0]]);
  for (const meta of records.filter(meta => meta.config.csciScope)) {
    const retained = codeImport
      ? selections.some(source => architectureSourceKey(source) === architectureSourceKey(meta.config.csciScope) &&
        source.csciKeys?.includes(meta.config.csciScope.csciKeys[0]))
      : scopedArtifacts.some(item => scopeId(item.csciScope) === scopeId(meta.config.csciScope));
    if (!retained) throw new Error(codeImport ? 'Remove the artifacts for the deselected CSCI before removing its source scope.'
      : 'Remove the deselected CSCI’s Software Requirements artifact from the project before removing its source scope. Its accepted revisions will not be overwritten.');
  }
  const assigned = new Map(records.filter(meta => meta.config.csciScope).map(meta => [meta.id,scopedArtifacts.find(item => scopeId(item.csciScope) === scopeId(meta.config.csciScope))]));
  const pending = scopedArtifacts.filter(item => ![...assigned.values()].includes(item));
  if (isProgram) for (const meta of records.filter(meta => meta.templateId === 'software-spec' && !meta.config.csciScope)) {
    const index = pending.findIndex(item => item.templateId === meta.templateId);
    if (index >= 0) assigned.set(meta.id,pending.splice(index,1)[0]);
  }
  const additions = isProgram ? pending.map(item => {
    const config = {...initial.config,...item,programId:id,architectureSources:[item.csciScope],requirementDerivation:'code-first'};
    return {id:newId(),programId:id,projectId:id,workspaceType:'systems-engineering',folderId:initial.folderId,title:item.title,templateId:item.templateId,templateVersion:getTemplate(item.templateId).version,revision:0,dependsOn:[],config};
  }) : [];
  if (!codeImport && records.length + additions.length > 24) throw new Error('Select fewer CSCIs: this project supports up to 24 artifacts. No sources were changed.');
  if (isProgram) {
    // Program edits defer full snapshots until generation. Validate the keys
    // against the current saved revision before publishing the new configuration.
    await Promise.all(selections.filter(source => source.workspaceType === 'code-architecture').map(async source => {
      const groups = typeof Worker === 'undefined' ? await readCodeCsciCatalog(source)
        : await requestArtifactWorker('csci-catalog', { keys: resolveCodeCsciSource(source).keys }, { onProgress });
      const available = new Set(groups.map(group => group.key));
      if (source.csciKeys.some(key => !available.has(key))) {
        throw new Error('A selected CSCI is no longer available. Review the source selection before saving.');
      }
    }));
  }
  const updates = await Promise.all([...records,...additions].map(async meta => {
    const assignedScope = assigned.get(meta.id);
    const item = assignedScope?.templateId === meta.templateId ? assignedScope : null;
    const scope = item?.csciScope || meta.config.csciScope;
    const selectedScenarios = scenarioSourcesByArtifact?.[meta.id] ?? scenarioSources;
    const config = { ...meta.config, ...(item || {}), ...(selectedScenarios !== undefined && meta.templateId === 'conops' ? {scenarioSources: selectedScenarios} : {}), requirementDerivation: mode, architectureSources: isSafetyArtifact(meta.templateId) || importsCodeRequirements(meta.config) ? [] : (scope ? [scope] : selections).filter(source => meta.templateId !== 'architecture' || (source.workspaceType === 'code-architecture') === (meta.config.architectureKind === 'code-based')) };
    try { validateConfig(config); assertOwner(config); return { meta, config, sources: isProgram ? null : await captureLiveSources(config, localStorage, { onProgress, reportSaveStages: !!onProgress }) }; }
    catch (error) { throw new Error(`${config.title || meta.title || 'Document'}: ${error.message}`); }
  }));
  onProgress?.({ stage: 'Saving the source selections' });
  return writeArtifactStorage(['metadata', 'jobs'], async tx => {
    const current = await tx.objectStore('metadata').get(id);
    if (!current || current.deleted || semanticHash(current) !== semanticHash(initial)) throw new Error('This design item changed. Reload before updating its sources.');
    assertOwner(current.config);
    for (const update of updates) {
      const existing = await tx.objectStore('metadata').get(update.meta.id);
      const added = additions.some(item => item.id === update.meta.id);
      if (added && existing) throw new Error('A new document identity is already in use. Retry.');
      const meta = added ? update.meta : existing;
      if (!meta || meta.deleted || semanticHash(meta) !== semanticHash(update.meta)) throw new Error('A document changed. Reload before updating its sources.');
      const contentConfig = ({ architectureSources, scenarioSources, ...value }) => value;
      const next = { ...meta, ...(isProgram ? { sourceUpdatePending: true, sourceUpdateConfigChanged: !!meta.sourceUpdateConfigChanged || semanticHash(contentConfig(meta.config)) !== semanticHash(contentConfig(update.config)) } : {}), ...(!isProgram && !meta.revision ? { sourceHash: update.sources.hash, baseSourceHash: update.sources.hash } : {}), config: update.config, title:update.config.title, freshness: meta.revision ? 'stale' : 'current', freshnessError: null, updatedAt: new Date().toISOString() };
      await tx.objectStore('metadata').put(next);
      if (!isProgram) await putArtifactJob(tx, makeArtifactJob(next, update.sources));
    }
    if (isProgram) await tx.objectStore('metadata').put({ ...current, requirementDerivation: mode, config: { ...updates[0].config, architectureSources: selections }, members: [...current.members,...additions.map(meta => ({id:meta.id,config:meta.config,dependsOn:[]}))].map(member => ({ ...member, config: updates.find(update => update.meta.id === member.id).config })), sourceUpdatesPending: true, version: current.version + 1, state: 'paused', runToken: null, error: null });
  });
}
