import { architectureScopeKey } from '../../../components/architectureSceneScope';
import { csciOverviewGraph, CSCI_OVERVIEW_PAGE_SIZE } from '../../../components/csciOverview';

function selectedGroups(diagram) {
  const groups = diagram.snapshot.csciOverview.groups;
  if (!diagram.csciKeys) return groups;
  const selected = new Set(diagram.csciKeys);
  return groups.filter(group => selected.has(group.key));
}

const scopeKey = node => node.displayArchitecture && architectureScopeKey(node.displayArchitecture);

export function codeCsciOverviewPages(diagram) {
  const groups = selectedGroups(diagram);
  if (groups.length <= CSCI_OVERVIEW_PAGE_SIZE) return [diagram];
  const pages = [];
  for (let offset = 0; offset < groups.length; offset += CSCI_OVERVIEW_PAGE_SIZE) {
    const csciPage = groups.slice(offset, offset + CSCI_OVERVIEW_PAGE_SIZE);
    const keys = new Set(csciPage.map(group => group.key));
    const nodes = diagram.snapshot.nodes.filter(node => keys.has(scopeKey(node)));
    const ids = new Set(nodes.map(node => node.id));
    const edges = diagram.snapshot.edges.filter(edge => ids.has(edge.from) && ids.has(edge.to));
    const number = pages.length + 1;
    pages.push({ ...diagram, id: `${diagram.id}:view:${number}`, title: `${diagram.title} — View ${number} of ${Math.ceil(groups.length / CSCI_OVERVIEW_PAGE_SIZE)}`,
      snapshot: { ...diagram.snapshot, nodes, edges, csciPage } });
  }
  return pages;
}

export function codeCsciOverviewCanvas(diagram) {
  const snapshot = diagram.snapshot;
  const groups = snapshot.csciPage || selectedGroups(diagram);
  const allGroups = snapshot.csciOverview.groups;
  const { rows, labels } = csciOverviewGraph(groups, allGroups, snapshot.csciOverview.interfaces);
  const sourceByScope = new Map(), scopeBySource = new Map();
  for (const node of snapshot.nodes) {
    const scope = scopeKey(node);
    if (scope) { sourceByScope.set(scope, node); scopeBySource.set(node.id, scope); }
  }
  const sourceEdges = new Map(snapshot.edges.map(edge => [JSON.stringify([scopeBySource.get(edge.from), scopeBySource.get(edge.to)]), edge]));
  const nodeSources = new Map(), sourceNodes = new Map();
  const nodes = groups.map(({ key }) => {
    const id = 'n:' + key, saved = sourceByScope.get(key);
    if (saved) { nodeSources.set(id, saved.id); sourceNodes.set(saved.id, id); }
    return { id, label: labels[id] };
  });
  const edges = rows.filter(row => row.toFunction).map(row => {
    const pair = JSON.stringify([row.fromFunction, row.toFunction]);
    const id = sourceEdges.get(pair)?.id || pair;
    return { id, from: 'n:' + row.fromFunction, to: 'n:' + row.toFunction, label: row.controlAction, row };
  });
  const storage = { ...snapshot.codeNative?.overviewLayouts?.[groups[0]?.key] };
  let safety = [];
  try {
    const saved = JSON.parse(storage[':safety-highlights:v1'] || '[]');
    if (Array.isArray(saved)) safety = saved.filter(entry => Array.isArray(entry) && Object.hasOwn(labels, entry[0]));
  } catch { /* Optional presentation state. */ }
  delete storage[':safety-highlights:v1'];
  const native = { rows, storage, nodeLabels: labels, safety, subsystemEndpoints: true };
  return { diagram: { ...diagram, snapshot: { nodes, edges, native } }, nodeSources, sourceNodes };
}
