import React, { useMemo } from 'react';
import { architectureEditableSections } from './architectureDescription';
import { artifactObjectText } from './artifactModel';
import ArtifactSourcesButton from './ArtifactSourcesButton';
import ArtifactDocumentLayout from './ArtifactDocumentLayout';

export default function ArchitectureDocument({ meta, manifest, objects, draft, onOpenDiagram }) {
  const sections = useMemo(() => architectureEditableSections(meta, manifest, objects), [meta, manifest, objects]);
  const descriptionIds = new Set(sections.flatMap(section => [section.object.id, ...section.paragraphs.map(paragraph => paragraph.object.id)]));
  const notes = objects.filter(object => !descriptionIds.has(object.id) && !object.deleted && (object.architectureSummary || object.manual || !['section', 'diagram', 'architecture-element'].includes(object.kind)));
  const contents = [...sections.map(section => ({ id: `architecture-description-${section.id}`, title: section.object.title })), ...(notes.length ? [{ id: 'architecture-description-notes', title: 'Element summaries and annotations' }] : []), { id: 'architecture-description-sources', title: 'Source register' }];
  return <ArtifactDocumentLayout sections={contents}><article className="artifact-paper architecture-description">
    <header className="artifact-cover"><p>{draft ? 'PROPOSED ARCHITECTURE DESCRIPTION' : 'ARCHITECTURE DESCRIPTION'}</p><h1>{meta.title}</h1>{meta.description && <p>{meta.description}</p>}<p>{meta.config.system} · Revision {meta.revision || '—'}</p><p>Derived from the saved diagrams at their selected abstraction levels.</p><button type="button" className="text-indigo-700 underline" onClick={() => onOpenDiagram()}>Open Diagram view</button></header>
    {sections.map(section => <section key={section.id} id={`architecture-description-${section.id}`}><h2 data-artifact-object-id={section.object.id} data-object-field="Title" tabIndex={0}>{section.object.title}</h2>{section.object.text && <p className="artifact-body" data-artifact-object-id={section.object.id} data-object-field="Description" tabIndex={0}>{section.object.text}</p>}{section.paragraphs.map((paragraph, index) => <div key={index} className="artifact-object" data-artifact-object-id={paragraph.object.id} tabIndex={0}><p data-object-field="Description" className="artifact-body">{paragraph.object.text}</p>{!!paragraph.references.length && <ArtifactSourcesButton label={section.object.title} sources={paragraph.references.map(reference => manifest?.entries?.find(entry => entry.id === reference.sourceId) || { id: reference.sourceId, title: reference.title, unavailable: true })} manifest={manifest} objects={objects} onOpenDiagram={onOpenDiagram} />}</div>)}</section>)}
    {!!notes.length && <section id="architecture-description-notes"><h2>Element summaries and annotations</h2>{notes.map(object => <section key={object.id} data-artifact-object-id={object.id} tabIndex={0}><h3 data-object-field="Title">{object.title}</h3><p data-object-field="Description" className="artifact-body">{artifactObjectText(object)}</p><ArtifactSourcesButton label={object.title || 'this annotation'} sources={object.sourceEvidence || []} manifest={manifest} objects={objects} onOpenDiagram={onOpenDiagram} /></section>)}</section>}
    <section id="architecture-description-sources"><h2>Source register <ArtifactSourcesButton label="document" sources={manifest?.entries || []} manifest={manifest} objects={objects} onOpenDiagram={onOpenDiagram} /></h2></section>
  </article></ArtifactDocumentLayout>;
}
