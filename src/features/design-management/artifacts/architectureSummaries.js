import { codeDisplayDiagram } from './codeArchitectureDisplay';
import { projectedSourceSizes } from './artifactCitations';
import { validateSection } from './artifactModel';

const MAX_ANNOTATIONS = 8;
const MAX_ANNOTATION_CONTEXT = 45000;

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

export function architectureSummaryBatches(targets) {
  const batches = [];
  let batch = [], size = 2;
  const entries = targets.map(source => ({ ...source, summaryContext: true }));
  for (const { entry, length } of projectedSourceSizes({ entries })) {
    if (batch.length && (batch.length === MAX_ANNOTATIONS || size + length > MAX_ANNOTATION_CONTEXT)) {
      batches.push(batch);
      batch = [];
      size = 2;
    }
    batch.push(entry);
    size += length;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

export function validateArchitectureSummaryBatch(response, section, artifactId, allowed, options) {
  if (!Array.isArray(response?.objects) || !response.objects.length || response.objects.length > 60) {
    return validateSection(response, section, artifactId, allowed, options);
  }
  const candidates = new Map();
  for (const row of response.objects) {
    const citations = row?.sourceIds;
    if (!Array.isArray(citations) || citations.length !== 1 || !allowed.has(citations[0])) continue;
    const [sourceId] = citations;
    candidates.set(sourceId, candidates.has(sourceId) ? null : row);
  }
  const summaries = [];
  for (const row of candidates.values()) {
    if (!row) continue;
    try { summaries.push(validateSection({ objects: [row] }, section, artifactId, allowed, options)[1]); }
    catch (error) { if (error.code !== 'INVALID_SECTION_RESPONSE') throw error; }
  }
  return summaries;
}

export function architectureAnnotation(source, rows) {
  const edge = source.elementType === 'edge';
  const unresolved = rows.some(row => row.kind === 'gap' || !row.sourceIds.includes(source.id));
  return { edge, title: unresolved ? 'Interface meaning unresolved' : rows[0].title.slice(0, 120),
    text: rows.map(row => row.text).join('\n\n').slice(0, 16000), status: unresolved ? 'unresolved' : 'proposed' };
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
