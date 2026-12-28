import {SCENARIO_CATALOG_KEY,scenarioCatalogSnapshot} from '../../scenario-catalog/scenarioCatalog';
import { captureLiveSourcesInline, configOwners } from './artifactSourceCapture';
import { PROJECT_DELETION_PREFIX } from '../../../lib/projectDeletionRegistry';
import { requestArtifactWorker } from './requestArtifactWorker';
import { importsCodeRequirements, requirementDiagramSources, upstreamRequirementTemplate } from './requirementDerivation';
import { codeRequirementStorageKey } from './codeRequirementImport';
import { CSCI_OVERVIEW_LAYOUT_FIELDS } from '../../../components/csciOverview';
import { hazardRequirementOwners } from './requirementSafety';
import { sameEvidence } from './sameEvidence';
export * from './artifactSourceCapture';

// Workers read code repositories directly from IndexedDB. Only the selected
// localStorage inputs cross threads, never the full code repository or workspace.
export function artifactStorageSnapshot(config, storage) {
  const keys = new Set(['xhandle.projects', 'xhandle.codeArchitectureProjects', 'xhandle:req-projects', 'xhandle.organizationProfile']);
  const codeImport = importsCodeRequirements(config);
  if (codeImport) keys.add(codeRequirementStorageKey(config));
  const hazardOwners = codeImport ? [] : hazardRequirementOwners(config);
  if(hazardOwners.some(owner=>owner.workspaceType==='functional'))keys.add('xhandle.projectData');
  if(hazardOwners.some(owner=>owner.workspaceType==='code-architecture'))keys.add('xhandle:code-architecture-hazard-analysis:v1');
  if (!upstreamRequirementTemplate(config) && config.sources?.length) keys.add('xhandle:requirements');
  if (config.templateId === 'hazard-tracking-list') {
    if (configOwners(config).some(owner => owner.workspaceType === 'functional')) keys.add('xhandle.projectData');
    if (configOwners(config).some(owner => owner.workspaceType === 'code-architecture')) keys.add('xhandle:code-architecture-hazard-analysis:v1');
  }
  for (const owner of configOwners(config)) keys.add(`${PROJECT_DELETION_PREFIX}${encodeURIComponent(owner.workspaceType)}:${encodeURIComponent(String(owner.id))}`);
  for (const source of requirementDiagramSources(config)) {
    if (source.workspaceType === 'code-architecture') {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!(key?.startsWith('diagram:github:repo:main:') || key?.startsWith(`functional-v4:[${JSON.stringify(source.projectId)},`))) continue;
        if (key.includes(':csci-overview:interfaces:')) {
          if (config.templateId === 'architecture' && source.abstraction === 'csci' &&
              CSCI_OVERVIEW_LAYOUT_FIELDS.includes(key.slice(key.lastIndexOf(']') + 1))) keys.add(key);
        } else if (/:(notes:v1|comments:v1|csu-edge-routing)$/.test(key)) keys.add(key);
      }
    }
    if (source.workspaceType !== 'functional') continue;
    keys.add('xhandle.projectData');
    const prefix = `diagram:positions:${source.projectId}`;
    for (const suffix of ['', ':groups:v1', ':manual:v1', ':comments:v1', ':deleted-auto-groups:v1', ':ungrouped-auto-nodes:v1', ':edge-aggregation:v1', ':edge-routing:v1', ':auto-categories:v1']) keys.add(prefix + suffix);
  }
  const result = Object.fromEntries([...keys].map(key => [key, storage.getItem(key)]));
  if (config.scenarioSources?.length) result[SCENARIO_CATALOG_KEY] = scenarioCatalogSnapshot(config.scenarioSources,storage);
  return result;
}
const capturedInputs = new WeakMap();
export function checkedCapturedSources(config, sources, storage = localStorage) {
  const saved = capturedInputs.get(sources);
  if (!saved || JSON.stringify(config) !== saved.config || !sameEvidence(artifactStorageSnapshot(config, storage), saved.inputs)) throw new Error('Source inputs changed while the snapshot was being prepared. Retry with the current sources.');
  return sources;
}
export async function captureLiveSources(config, storage = localStorage, options = {}) {
  const { hashOnly = false, reportSaveStages = false, expectedHash, ...workerOptions } = options;
  const inputs = artifactStorageSnapshot(config, storage), configKey = JSON.stringify(config);
  // Project setup persists fingerprints. Keep the full evidence in the worker
  // when the caller only needs a validated identity.
  let result;
  if (typeof Worker === 'undefined') {
    const sources = await captureLiveSourcesInline(config, storage, { ...workerOptions, reportSaveStages, expectedHash });
    result = hashOnly ? { hash: sources.hash } : sources;
  } else if (hashOnly) {
    result = { hash: await requestArtifactWorker('source-hash', { config, storage: inputs, reportSaveStages, expectedHash }, workerOptions) };
  } else {
    result = await requestArtifactWorker('sources', { config, storage: inputs, reportSaveStages, expectedHash }, workerOptions);
  }
  capturedInputs.set(result, { inputs, config: configKey });
  return checkedCapturedSources(config, result, storage);
}
export async function captureLiveSourceHash(config, { storage = localStorage, expectedHash, ...options } = {}) {
  if (typeof Worker === 'undefined') return (await captureLiveSourcesInline(config, storage, { ...options, expectedHash })).hash;
  const inputs = artifactStorageSnapshot(config, storage);
  const hash = await requestArtifactWorker('source-hash', { config, storage: inputs, expectedHash, reuseEvidence: true }, options);
  if (!sameEvidence(artifactStorageSnapshot(config, storage), inputs)) throw new Error('Source inputs changed during the source check. Retry with the current sources.');
  return hash;
}
