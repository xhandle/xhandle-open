// New exports are analysis packages, not project-wide storage backups.
// Keep this separate from the broader ownership rules used by legacy imports.
export const EXPORT_DATABASES = ['xhandle', 'xhandle-code-architecture-assurance', 'xhandle-code-architecture-hazard-analysis', 'xhandle-hazard-ordinal-results','xhandle-bounded-engineering-artifacts'];
export const EXPORT_FALLBACKS = ['xhandle:code-architecture-hazard-analysis:v1'];
const kinds = ['software-requirements', 'system-requirements', 'subsystem-requirements', 'design-elements','safety-findings'];
export const EXPORT_CATEGORIES = ['hazard', ...kinds];
export function selectedExportCategories(categories = EXPORT_CATEGORIES) {
  if (!Array.isArray(categories) || categories.some(kind => !EXPORT_CATEGORIES.includes(kind))) throw new Error('Invalid project export category.');
  return [...new Set(categories)];
}
const pick = (value, keys) => Object.fromEntries(keys.filter(key => value[key] !== undefined).map(key => [key, value[key]]));

export function analysisProjectMetadata(project) {
  return {
    ...pick(project, ['id', 'name', 'activeRepoId', 'createdAt', 'updatedAt']),
    folderId: null,
    repos: (project.repos || []).map(repo => pick(repo, [
      'id', 'owner', 'repo', 'repoId', 'repoName', 'repoUrl', 'branch', 'commitSha',
      'sourceType', 'sourceId', 'snapshotId', 'evidenceVersion', 'folderName',
      'selectedExtensions', 'analysisContext', 'operationalContext', 'contextSources',
      'filesFound', 'createdAt', 'updatedAt', 'lastAnalyzedAt',
    ])),
  };
}

export function projectExportScope(project, ownership, categories) {
  const selected = selectedExportCategories(categories), selectedKinds = kinds.filter(kind => selected.includes(kind));
  // Older projects use the repository identity/name where newer ones use its
  // generated ID. Match the same aliases used by the architecture reader.
  const repoIds = [...new Set((project.repos || []).flatMap(repo => [repo.id, repo.repoId, repo.repoName]).filter(id=>id != null && String(id)!==''))];
  const scopes = repoIds.map(id => `cba:${project.id}:${id}`);
  const metadata = repoIds.map(id => `cbaMeta:${project.id}:${id}`);
  const artifacts = repoIds.flatMap(id => selectedKinds.map(kind => `xhandle:cba-${kind}:${project.id}:${id}`));
  const contexts = repoIds.map(id => `xhandle:code-architecture-hazard-contexts:v1:${encodeURIComponent(project.id)}:${encodeURIComponent(id)}`);
  contexts.push(`xhandle:code-architecture-hazard-contexts:v2:${encodeURIComponent(project.id)}`);
  const layouts = (project.repos || []).flatMap(repo => [repo.id, repo.repoId, repo.repoName, repo.owner && repo.repo && `${repo.owner}/${repo.repo}`]
    .filter(Boolean).flatMap(id => { const key = `diagram:github:${id}:${repo.branch || 'main'}`; return [key, `${key}:function-spacing-v3`]; }));
  const architecture = key => metadata.includes(key) || scopes.some(scope =>
    key === scope || key === `${scope}:storage-deleted` || key === `${scope}:storage-cleanup-pending` || key === `${scope}:metadata` || key === `${scope}:run` || key.startsWith(`${scope}:run:`) ||
    key.startsWith(`functional-decomposition-checkpoint:${scope}:`) || key.startsWith(`${scope}:functional-work:`) ||
    selectedKinds.some(kind => key.startsWith(`${scope}:requirements-work:${kind}:`)));
  // Family/query indexes are derivable from committed pages. Export their schema
  // but not millions of redundant index entries; resume rebuilds families lazily.
  const stores = {
    'xhandle-bounded-engineering-artifacts':['runs','heads','rows','pages','sources','edits','ownership'],
    'xhandle-hazard-ordinal-results':['runs','heads','rows','pages','sources','edits','ownership'],
    xhandle: ['copilot_baseline', 'diagram_positions'],
    'xhandle-code-architecture-assurance': ['artifactRows'],
    'xhandle-code-architecture-hazard-analysis': ['hazardAnalysisRuns', 'generationCheckpoints', 'hazardRunChunks'],
  };
  return {
    databases: EXPORT_DATABASES.filter(db => db === 'xhandle' || (['xhandle-code-architecture-assurance','xhandle-bounded-engineering-artifacts'].includes(db) ? selectedKinds.length : selected.includes('hazard'))),
    store: (db, store) => (stores[db] || []).includes(store),
    mayOwnKey: (db, store, key) => {
      if(['xhandle-hazard-ordinal-results','xhandle-bounded-engineering-artifacts'].includes(db))return store!=='heads' || !Array.isArray(key) || key[0]!=='queries';
      if (typeof key !== 'string') return false;
      if (db === 'xhandle') return store === 'copilot_baseline' ? architecture(key) : layouts.includes(key);
      if (db === 'xhandle-code-architecture-assurance') return artifacts.includes(key);
      return true; // Hazard IDs are opaque; ownership is checked on their metadata.
    },
    owns: ownership.owns,
    local: key => scopes.includes(key) || metadata.includes(key) || artifacts.includes(key) || (selected.includes('hazard') && contexts.includes(key)),
  };
}
