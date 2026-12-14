import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link2 } from 'lucide-react';
import { Modal } from '../../requirements/components/RequirementsViews';
import { ArchitectureEvidence } from './ArchitectureDiagramView';
import { sourceTitle } from './SourceEvidenceDetails';
import './artifactSourcesTable.css';

const sourceKind = source => ({ 'architecture-diagram': 'Architecture diagram', 'architecture-element': 'Architecture element', 'artifact-object': 'Document object', 'operational-scenario': 'Scenario', 'module-object': 'Module object', project: 'Project', 'source-notes': 'Notes', 'project-notes': 'Project notes' }[source.sourceType] || (source.sourceType || 'Unavailable').replace(/-/g, ' '));

export default function ArtifactSourcesButton({ sources = [], label = 'document', manifest, objects = [], onOpenDiagram }) {
  const [open, setOpen] = useState(false);
  if (!sources.length) return null;
  return <><button type="button" className="artifact-sources-icon" aria-label={`View sources for ${label}`} aria-haspopup="dialog" title={`View sources (${sources.length})`} onClick={event => { event.stopPropagation(); setOpen(true); }}><Link2 size={14} aria-hidden="true" /></button>
    {open && createPortal(<div className="artifact-sources-modal"><SourcesTable sources={sources} label={label} manifest={manifest} objects={objects} onOpenDiagram={onOpenDiagram} onClose={() => setOpen(false)} /></div>, document.body)}</>;
}

function SourcesTable({ sources, label, manifest, objects, onOpenDiagram, onClose }) {
  const [query, setQuery] = useState(''), [selected, setSelected] = useState(null);
  const filtered = useMemo(() => sources.filter(source => `${sourceTitle(source)} ${sourceKind(source)} ${source.artifactTitle || source.diagramTitle || ''}`.toLowerCase().includes(query.trim().toLowerCase())), [sources, query]);
  return <Modal title={`Sources — ${label}`} onClose={onClose}>
    {selected ? <><button type="button" className="artifact-source-back" onClick={() => setSelected(null)}>← Back to sources</button><div className="artifact-source-detail"><ArchitectureEvidence source={selected.unavailable ? null : selected} manifest={manifest} objects={objects} /></div></> : <>
      <div className="artifact-source-table-tools"><label>Find sources<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Source name or type" /></label><span>{filtered.length} of {sources.length} sources</span></div>
      <div className="artifact-source-table-scroll" tabIndex={0} role="region" aria-label="Source table">
        <table><thead><tr><th scope="col">Source</th><th scope="col">Type</th><th scope="col">Version</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody>
          {filtered.map((source, index) => <tr key={`${source.id}:${index}`}><td><span>{sourceTitle(source)}</span>{(source.artifactTitle || source.diagramTitle) && <small>{source.artifactTitle || source.diagramTitle}</small>}</td><td>{sourceKind(source)}</td><td>{source.scenarioVersion != null ? `v${source.scenarioVersion}` : source.revision != null ? `r${source.revision}` : '—'}</td><td><button type="button" onClick={() => setSelected(source)} aria-label={`View source ${sourceTitle(source)}`}>View</button>{onOpenDiagram && (source.diagramId || source.snapshot) && <button type="button" onClick={() => { onClose(); onOpenDiagram({ sourceId: source.id, diagramId: source.diagramId || source.id, elementId: source.elementId }); }}>Diagram</button>}</td></tr>)}
        </tbody></table>
        {!filtered.length && <p className="artifact-sources-empty">No matching sources.</p>}
      </div>
    </>}
  </Modal>;
}
