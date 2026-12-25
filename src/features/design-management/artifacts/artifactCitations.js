import { architectureDraftingElement, architectureContextTitle } from './architectureDraftingContext';
// Keep the exact model projection of code elements alongside the immutable
// manifest. The saved diagram and file bodies are only needed for inspection.
export function projectDraftSources(manifest) {
  const diagrams = new Map(manifest.entries.filter(entry => entry.snapshot).map(entry => [entry.id, entry]));
  const nodes = new WeakMap(), projected = new WeakMap();
  let changed = false;
  const project = entry => {
    if (projected.has(entry)) return projected.get(entry);
    let result = entry;
    if (entry.workspaceType === 'code-architecture' || entry.abstraction) {
      const { snapshot, element, ...reference } = entry;
      if (snapshot || element) {
        const diagram = diagrams.get(entry.diagramId);
        if (diagram && diagram.diagramHash === entry.diagramHash && !nodes.has(diagram)) {
          nodes.set(diagram, { nodes: new Map(diagram.snapshot.nodes.map(node => [node.id, node])) });
        }
        result = { ...reference, draftingElement: architectureDraftingElement(entry, nodes.get(diagram)) };
        changed = true;
      }
    }
    if (entry.architectureEvidence?.length) {
      const evidence = entry.architectureEvidence.map(project);
      if (evidence.some((child, index) => child !== entry.architectureEvidence[index])) result = { ...result, architectureEvidence: evidence };
    }
    projected.set(entry, result);
    return result;
  };
  const entries = manifest.entries.map(project);
  return changed ? { ...manifest, entries } : manifest;
}

// Model-facing references are short and local to this request. Persist only the
// canonical IDs from the exact saved manifest; never guess a source by title.
function citationProjection(sources) {
  const entries = sources.entries.filter(entry => entry.sourceType !== 'project');
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const rowKey = entry => JSON.stringify([entry.folderId, entry.moduleId, entry.rowId]);
  const byRow = new Map(entries.filter(entry => entry.rowId).map(entry => [rowKey(entry), entry]));
  const nodeIndexes = new Map();
  const canonical = new Set(byId.keys());
  let prefix = 'S';
  const collides = prefix => entries.some((_, index) => canonical.has(`${prefix}${index + 1}`));
  while (collides(prefix)) prefix += 'S';
  const evidence = entry => {
    const { text, sourceType, kind, status, evidenceIssue, attributes, content, artifactTitle, revision, diagramTitle, level, abstraction, focus, heading, order } = entry;
    const module = sources.modules?.find(module => module.folderId === entry.folderId && module.moduleId === entry.moduleId);
    const parent = entry.parentId && byRow.get(rowKey({ ...entry, rowId: entry.parentId }));
    const candidate = byId.get(entry.diagramId);
    const diagram = candidate?.diagramHash === entry.diagramHash ? candidate : null;
    if (diagram?.snapshot && !nodeIndexes.has(diagram)) nodeIndexes.set(diagram, { nodes: new Map(diagram.snapshot.nodes.map(node => [node.id, node])) });
    const nodes = nodeIndexes.get(diagram);
    const scopedElement = entry.draftingElement || architectureDraftingElement(entry, nodes);
    const element = scopedElement || (entry.element && {
      label: entry.element.label, withinBoundary: nodes?.nodes.get(entry.element.parentId)?.label, details: entry.element.details, files: entry.element.files, architectures: entry.element.architectures,
      members: entry.element.members?.map(member => ({ label: member.label, details: member.details, files: member.files })),
      supportingRelationships: (entry.element.relationships || entry.element.internalRelationships)?.map(edge => ({ from: edge.row?.fromFunction, to: edge.row?.toFunction, label: edge.label, details: edge.details })),
      relationship: entry.element.row && Object.fromEntries(Object.entries(entry.element.row).filter(([key]) => !/(?:id|hash|lineage|sourceRefs)$/i.test(key))),
    });
    return { title: architectureContextTitle(entry), text, ...(entry.verificationContext ? { verificationContext: entry.verificationContext } : {}), sourceType, kind, status, evidenceIssue, attributes, content, artifactTitle, revision, diagramTitle, level, abstraction, focus, heading, order, element,
      ...(entry.summaryContext ? { elementType: entry.elementType } : {}),
      ...(parent ? { parentHeading: parent.title } : {}),
      ...(entry.sourceRefs?.length ? { supportingReferences: entry.sourceRefs.map(reference => typeof reference === 'string' ? reference : { title: reference.title || reference.name, description: reference.description, url: reference.url || reference.href }) } : {}),
      ...(module ? { module: module.name, folder: module.folderName } : {}),
      // Preserve architectural constraints and code details during evidence review.
      // Nested records are supporting context, never additional citation IDs.
      ...(entry.architectureEvidence?.length ? { architectureEvidence: entry.architectureEvidence.map(evidence) } : {}),
    };
  };
  return { entries, alias: index => `${prefix}${index + 1}`, evidence };
}

export function* projectedSourceSizes(sources) {
  const { entries, alias, evidence } = citationProjection(sources);
  for (const [index, entry] of entries.entries()) {
    const projected = { ...evidence(entry), id: alias(index) };
    yield { entry, projected, length: JSON.stringify(projected).length + 1 };
  }
}

export function citationContext(sources) {
  const { entries, alias, evidence } = citationProjection(sources);
  const aliases = new Map(entries.map((entry, index) => [alias(index), entry.id]));
  return {
    sources: entries.map((entry, index) => ({ ...evidence(entry), id: alias(index) })),
    resolve(response) {
      if (!Array.isArray(response?.objects)) return response;
      return { ...response, objects: response.objects.map(object => !object || !Array.isArray(object.sourceIds) ? object : { ...object, sourceIds: object.sourceIds.map(id => aliases.get(id) || id) }) };
    },
  };
}

// Only well-formed citation lists qualify for recovery. Malformed objects still
// fail normal validation; no invalid reference is retained as a trace link.
export function unresolvedCitationGaps(response, allowed) {
  const issues = new Map();
  const objects = response.objects.map(object => {
    if (!object || !Array.isArray(object.sourceIds) || object.sourceIds.length > 100 || object.sourceIds.some(id => typeof id !== 'string')) return object;
    const missing = object.sourceIds.filter(id => !allowed.has(id));
    if (!missing.length) return object;
    issues.set(object.key, { evidenceIssue: 'unknown-citation', proposedKind: object.kind, unresolvedCitationCount: new Set(missing).size });
    return { ...object, kind: 'gap', sourceIds: object.sourceIds.filter(id => allowed.has(id)) };
  });
  return { response: { ...response, objects }, issues };
}
