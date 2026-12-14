import ScenarioSourcePicker from '../../scenario-catalog/ScenarioSourcePicker';
import DesignDialogForm from '../../requirements/components/DesignDialogForm';
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import ArchitectureSourcePicker from './ArchitectureSourcePicker';
import { architectureSourceKey } from './architectureSources';
import { configOwners } from './artifactSources';
import { updateArchitectureSources } from './architectureSourceUpdates';

export default function ArchitectureSourcesDialog({ meta, onClose, onSaved }) {
  const [sources, setSources] = useState(() => [...new Map((meta.members ? meta.config.architectureSources || [] : meta.config.architectureSources || []).map(source => [architectureSourceKey(source), source])).values()]);
  const conopsMembers = (meta.members || []).filter(member => member.config.templateId === 'conops');
  const [memberScenarios, setMemberScenarios] = useState(() => Object.fromEntries(conopsMembers.map(member => [member.id, member.config.scenarioSources || []])));
  const [scenarioSources, setScenarioSources] = useState(meta.config.scenarioSources || []);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return createPortal(<div className="artifact-modal architecture-sources-dialog" role="dialog" aria-modal="true" aria-label="Manage source diagrams"><DesignDialogForm className="artifact-form" header={<h2>Source diagrams — {meta.title}</h2>} onSubmit={async event => { event.preventDefault(); setBusy(true); setError(''); try { await updateArchitectureSources(meta.id, sources, meta.members ? {scenarioSourcesByArtifact: memberScenarios} : meta.templateId === 'conops' ? {scenarioSources} : {}); await onSaved?.(); onClose(); } catch (e) { setError(e.message); } finally { setBusy(false); } }} footer={<div className="artifact-actions"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : meta.members ? 'Save and update artifacts' : 'Save source diagrams'}</button></div>}>
    <p>{meta.members && 'Saving automatically starts generation of updated project proposals. '}Update the architecture scope and operational scenarios to generate a fresh proposal. Added CSCIs receive their own Software Requirements artifacts. ConOps informs the software and system specifications. Accepted revisions and their original source links remain available.</p>
    <ArchitectureSourcePicker owners={configOwners(meta.config)} value={sources} onChange={setSources} kind={meta.templateId === 'architecture' ? meta.config.architectureKind : null} />
    {meta.templateId === 'conops' && <ScenarioSourcePicker value={scenarioSources} onChange={setScenarioSources}/>}
    {conopsMembers.map(member => <section key={member.id} aria-label={`Scenarios for ${member.config.title}`}><h3>{member.config.title} scenarios</h3><ScenarioSourcePicker value={memberScenarios[member.id]} onChange={value => setMemberScenarios(current => ({...current, [member.id]: value}))}/></section>)}
    {error && <p role="alert" className="artifact-error">{error}</p>}

  </DesignDialogForm></div>, document.body);
}
