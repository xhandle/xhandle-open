import { buildFunctionalModelRows, functionalModelIsReady } from '../../code-architecture-context/functionalModel';
import { architectureEndpointResolver, architectureRowScopes, scanArchitectureScopes } from '../../../components/architectureSceneScope';
import { codeArchitectureRowsKey, readFirstCbaRowsFromIndexedDB } from '../../code-architecture-assurance/codeArchitectureStorage';

export function requireCsciSelections(sources = []) {
  for (const source of sources.filter(s => s.workspaceType === 'code-architecture')) {
    if (!Array.isArray(source.csciKeys) || !source.csciKeys.length) throw new Error('Select at least one CSCI for each code architecture source.');
    if (new Set(source.csciKeys).size !== source.csciKeys.length) throw new Error('Duplicate CSCI selection.');
    for (const key of source.csciKeys) {
      let path; try { path = JSON.parse(key); } catch {}
      if (!Array.isArray(path) || path.length !== 2 || path.some(part => typeof part !== 'string' || !part.trim())) throw new Error('Invalid CSCI selection. Select the saved category again.');
    }
  }
}
export async function readCodeCsciRows(source, storage = localStorage) {
  const projects = JSON.parse(storage.getItem('xhandle.codeArchitectureProjects') || '[]');
  const project = projects.find(p => String(p.id) === String(source.projectId));
  const repo = project?.repos?.find(r => String(r.id || r.repoId) === String(source.repoId));
  if (!repo) throw new Error('The selected code architecture repository is unavailable.');
  const keys = [...new Set([source.repoId, repo.repoId, repo.repoName].filter(Boolean).map(key => codeArchitectureRowsKey(source.projectId, key)))];
  const loaded = await readFirstCbaRowsFromIndexedDB(keys);
  if (!loaded.found) throw new Error('Saved architecture is unavailable. Open the code architecture project and retry.');
  if (loaded.rows.some(row => row.lineage?.scope && ![keys[0], loaded.key].includes(row.lineage.scope))) throw new Error('Saved architecture contains another repository’s elements.');
  return { rows: csciSourceRows(loaded.rows), repo };
}
export async function readCodeCsciCatalog(source, storage = localStorage) {
  return scanArchitectureScopes((await readCodeCsciRows(source, storage)).rows);
}
export function filterCsciRows(rows, source) {
  // Resolve against the complete source before narrowing it. A callee's own
  // allocation may live on a row outside the selected CSCI's relationships.
  if (source.workspaceType === 'code-architecture') {
    const resolve = architectureEndpointResolver(rows);
    rows = rows.map(row => {
      let resolved = row;
      for (const side of ['from', 'to']) {
        const allocation = resolve(row, side);
        const fallback = row[`${side}Architecture`] || row.architecture;
        if (allocation !== fallback && Object.keys(allocation).length) {
          resolved = { ...resolved, [`${side}Architecture`]: allocation };
        }
      }
      return resolved;
    });
  }
  if (!source.csciKeys) return rows; // Existing accepted source configurations remain readable.
  requireCsciSelections([source]);
  const selected = new Set(source.csciKeys), found = new Set();
  const filtered = rows.filter(row => {
    const matches = architectureRowScopes(row).filter(scope => selected.has(scope.key));
    matches.forEach(scope => found.add(scope.key)); return matches.length > 0;
  });
  if (found.size !== selected.size) throw new Error('A selected CSCI is no longer available. Review the source selection before generating.');
  return filtered;
}
export function scopedArtifact(scope, system) {
  const [subsystem, name] = JSON.parse(scope.csciKeys[0]);
  // Use the explicit architecture allocation. An internal adapter can also
  // contain "interface" in its name without being an external endpoint.
  if (subsystem.trim().toLowerCase() === 'external') {
    return { templateId:'interface-spec', title:(name + ' — Interface Requirements').slice(0,200),
      endpointA:system?.trim() || 'Product', endpointB:name, csciScope:scope };
  }
  return { templateId:'software-spec', title:(name + ' — Software Requirements').slice(0,200), csciScope:scope };
}

export function csciSoftwareArtifacts(sources = [], system) {
  return sources.filter(source => source.workspaceType === 'code-architecture').flatMap(source =>
    (source.csciKeys || []).map(key => scopedArtifact({...source,csciKeys:[key],abstraction:'csci',focus:''},system)));
}

export function csciSourceRows(rows) {
  const current = rows.filter(row => row.lineage?.status !== 'historical');
  return current.every(row => row.functionalModel) ? current : functionalModelIsReady(current) ? buildFunctionalModelRows(current) : current;
}
