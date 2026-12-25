import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link2 } from 'lucide-react';
import { Modal } from '../../requirements/components/RequirementsViews';
import { ArchitectureEvidence } from './ArchitectureDiagramView';
import { sourceTitle } from './SourceEvidenceDetails';
import './artifactSourcesTable.css';

const sourceKind = source => ({ 'architecture-diagram': 'Architecture diagram', 'architecture-element': 'Architecture element', 'artifact-object': 'Document object', 'operational-scenario': 'Scenario', 'module-object': 'Module object', project: 'Project', 'source-notes': 'Notes', 'project-notes': 'Project notes' }[source.sourceType] || (source.sourceType || 'Unavailable').replace(/-/g, ' '));

export default function ArtifactSourcesButton({ sources = [], label = 'document', manifest, objects = [], onOpenDiagram, loadSources, loadSource }) {
  const [open, setOpen] = useState(false);
  if (!sources.length && !loadSources) return null;
  return <><button type="button" className="artifact-sources-icon" aria-label={`View sources for ${label}`} aria-haspopup="dialog" title={loadSources ? 'View sources' : `View sources (${sources.length})`} onClick={event => { event.stopPropagation(); setOpen(true); }}><Link2 size={14} aria-hidden="true" /></button>
    {open && createPortal(<div className="artifact-sources-modal"><SourcesTable sources={sources} label={label} manifest={manifest} objects={objects} onOpenDiagram={onOpenDiagram} loadSources={loadSources} loadSource={loadSource} onClose={() => setOpen(false)} /></div>, document.body)}</>;
}

function SourcesTable({ sources: initialSources, label, manifest, objects, onOpenDiagram, loadSources, loadSource, onClose }) {
  const [query, setQuery] = useState(''), [selected, setSelected] = useState(null);
  const [register, setRegister] = useState(null), [detail, setDetail] = useState(null);
  const [error, setError] = useState(''), [page, setPage] = useState(0);
  useEffect(() => {
    if (!loadSources) return;
    let active = true;
    loadSources().then(result => { if (active) setRegister(result); }, cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [loadSources]);
  useEffect(() => {
    if (!selected || !loadSource) return;
    let active = true;
    loadSource(selected).then(result => { if (active) setDetail(result); }, cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [selected, loadSource]);
  const sources = register || initialSources;
  const filtered = useMemo(() => sources.filter(source => `${sourceTitle(source)} ${sourceKind(source)} ${source.artifactTitle || source.diagramTitle || ''}`.toLowerCase().includes(query.trim().toLowerCase())), [sources, query]);
  const pageSize = 100, pageIndex = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
  const inspect = source => { setDetail(null); setError(''); setSelected(source); };
  return <Modal title={`Sources — ${label}`} onClose={onClose}>
    {error && <p role="alert">{error}</p>}
    {selected ? <><button type="button" className="artifact-source-back" onClick={() => { setSelected(null); setError(''); }}>← Back to sources</button><div className="artifact-source-detail">{loadSource && !detail ? !error && <p role="status">Opening saved source…</p> : <ArchitectureEvidence source={loadSource ? detail?.source : selected.unavailable ? null : selected} manifest={detail?.manifest || manifest} objects={objects} loadDiagram={detail?.loadDiagram} />}</div></> : loadSources && !register ? !error && <p role="status">Opening cited sources…</p> : <>
      <div className="artifact-source-table-tools"><label>Find sources<input type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} placeholder="Source name or type" /></label><span>{filtered.length} of {sources.length} sources</span></div>
      <div className="artifact-source-table-scroll" tabIndex={0} role="region" aria-label="Source table">
        <table><thead><tr><th scope="col">Source</th><th scope="col">Type</th><th scope="col">Version</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody>
          {filtered.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize).map((source, index) => <tr key={`${source.id}:${index}`}><td><span>{sourceTitle(source)}</span>{(source.artifactTitle || source.diagramTitle) && <small>{source.artifactTitle || source.diagramTitle}</small>}</td><td>{sourceKind(source)}</td><td>{source.scenarioVersion != null ? `v${source.scenarioVersion}` : source.revision != null ? `r${source.revision}` : '—'}</td><td><button type="button" onClick={() => inspect(source)} aria-label={`View source ${sourceTitle(source)}`}>View</button>{onOpenDiagram && (source.diagramId || source.snapshot) && <button type="button" onClick={() => { onClose(); onOpenDiagram({ sourceId: source.id, diagramId: source.diagramId || source.id, elementId: source.elementId }); }}>Diagram</button>}</td></tr>)}
        </tbody></table>
        {!filtered.length && <p className="artifact-sources-empty">No matching sources.</p>}
      </div>
      {filtered.length > pageSize && <div className="artifact-actions"><button type="button" disabled={!pageIndex} onClick={() => setPage(pageIndex - 1)}>Previous sources</button><button type="button" disabled={(pageIndex + 1) * pageSize >= filtered.length} onClick={() => setPage(pageIndex + 1)}>Next sources</button></div>}
    </>}
  </Modal>;
}
