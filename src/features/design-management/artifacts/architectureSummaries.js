import { codeDisplayDiagram } from './codeArchitectureDisplay';

export function architectureSummaryTargets(sources) {
  const ids = new Set();
  const names = new Map();
  for (const diagram of sources.entries.filter(e => e.sourceType === 'architecture-diagram' && e.abstraction === 'csci' && e.csciKeys?.length)) {
    const view = codeDisplayDiagram(diagram);
    names.set(diagram.id, new Map(diagram.snapshot.nodes.map(node => [node.id, node.label])));
    for (const node of view.snapshot.nodes.filter(n => n.scopeRole !== 'boundary')) ids.add(`${diagram.id}:${node.id}`);
    for (const edge of view.snapshot.edges) ids.add(`${diagram.id}:${edge.id}`);
  }
  return sources.entries.filter(e => e.sourceType === 'architecture-element' && ids.has(`${e.diagramId}:${e.elementId}`)).map(source => ({ ...source,
    ...(source.element ? { element: { ...source.element, summaryFrom: names.get(source.diagramId)?.get(source.element.from), summaryTo: names.get(source.diagramId)?.get(source.element.to) } } : {}),
  }));
}

export function summarizeArchitectureObjects(objects, summaries) {
  return objects.map(object => {
    const summary = summaries[object.sourceIds?.[0]];
    return summary ? { ...object, text: summary.text, ...(summary.edge ? { title: summary.title } : {}), architectureSummary: true, summaryStatus: summary.status } : object;
  });
}

// Display overlays never mutate the saved source snapshot or its citations.
export function architectureSummaryDiagram(diagram, objects = []) {
  const summaries = new Map(objects.filter(o => !o.deleted && o.architectureSummary).flatMap(o => (o.sourceEvidence || []).filter(e => e.diagramId === diagram.id).map(e => [e.elementId, o])));
  if (!summaries.size) return diagram;
  return { ...diagram, summaryVersion: JSON.stringify([...summaries].map(([id, o]) => [id, o.title, o.text])), snapshot: { ...diagram.snapshot,
    nodes: diagram.snapshot.nodes.map(node => summaries.has(node.id) ? { ...node, details: summaries.get(node.id).text } : node),
    edges: diagram.snapshot.edges.map(edge => {
      const summary = summaries.get(edge.id);
      return summary ? { ...edge, label: summary.title, details: summary.text, summaryLabel: summary.title } : edge;
    }),
  } };
}
