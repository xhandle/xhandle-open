import React, { useState } from 'react';
import { latestScenario } from './scenarioCatalog';

export default function ScenarioGroupEditor({ action, group, records, onCreate, onAdd, onRemove, onClose }) {
  const [name, setName] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(new Set());
  if (action === 'create') return <form className="scenario-group-editor" onSubmit={event => { event.preventDefault(); onCreate(name); }}>
    <label>Group name <input autoFocus required value={name} onChange={event => setName(event.target.value)} /></label>
    <button type="submit" className="scenario-primary">Create group</button>
    <button type="button" onClick={onClose}>Cancel</button>
  </form>;
  if (!group) return null;
  if (action === 'remove') return <div className="scenario-group-editor">
    <p>Remove the group “{group.name}”? Its scenarios will stay in the catalog.</p>
    <button type="button" onClick={onRemove}>Remove group</button>
    <button type="button" autoFocus onClick={onClose}>Cancel</button>
  </div>;

  const members = new Set(group.scenarioIds);
  const candidates = records.filter(record => !members.has(record.id));
  const matching = candidates.filter(record => {
    const { scenario, mode } = latestScenario(record);
    return `${scenario} ${mode}`.toLowerCase().includes(search.trim().toLowerCase());
  });
  const add = () => onAdd(candidates.filter(record => selected.has(record.id)).map(record => record.id));
  const toggle = id => setSelected(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  return <section className="scenario-group-editor scenario-group-picker" aria-label={`Add scenarios to ${group.name}`}>
    <label>Find scenarios <input autoFocus type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
    <div className="scenario-group-options">
      {matching.map(record => {
        const item = latestScenario(record);
        return <label key={record.id}><input type="checkbox" checked={selected.has(record.id)} onChange={() => toggle(record.id)} />
          <span>{item.scenario} <small>{item.mode}</small></span></label>;
      })}
      {!matching.length && <p>{candidates.length ? 'No scenarios match the search.' : 'There are no other scenarios to add.'}</p>}
    </div>
    <button type="button" className="scenario-primary" disabled={!candidates.some(record => selected.has(record.id))} onClick={add}>
      Add selected scenarios
    </button>
    <button type="button" onClick={onClose}>Cancel</button>
  </section>;
}
