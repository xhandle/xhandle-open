import './sourceSelectionTable.css';
import React,{useCallback,useEffect,useRef,useState} from 'react';
import {latestScenario,openScenarioCatalog,readScenarioCatalog,SCENARIO_CATALOG_CHANGED} from './scenarioCatalog';
import {openQuickSearch} from '../../components/quickSearchUtils';
import useScenarioQuickSearch from './useScenarioQuickSearch';
export default function ScenarioSourcePicker({value=[],onChange}) {
  const hostRef=useRef(null), [records,setRecords]=useState([]), [error,setError]=useState(''), [revealTarget,setRevealTarget]=useState(null), [query,setQuery]=useState('');
  useEffect(()=>{
    const refresh=()=>{try{setRecords(readScenarioCatalog().records);setError('');}catch(e){setError(e.message);}};
    refresh();window.addEventListener(SCENARIO_CATALOG_CHANGED,refresh);window.addEventListener('storage',refresh);
    return()=>{window.removeEventListener(SCENARIO_CATALOG_CHANGED,refresh);window.removeEventListener('storage',refresh);};
  },[]);
  const reveal=useCallback(id=>{setQuery('');setRevealTarget({id});},[]);
  useEffect(()=>{if(revealTarget) [...(hostRef.current?.querySelectorAll('[data-scenario-id]') || [])].find(row=>row.dataset.scenarioId===revealTarget.id)?.scrollIntoView?.({block:'nearest'});},[revealTarget]);
  useScenarioQuickSearch(hostRef,records,reveal);
  const displayedVersion=record=>record.versions.find(version=>version.version===value.find(item=>item.scenarioId===record.id)?.version) || latestScenario(record);
  const filtered=records.filter(record=>{const version=displayedVersion(record);return [version.scenario,version.mode].join(' ').toLowerCase().includes(query.toLowerCase());});
  return <fieldset ref={hostRef} className="scenario-source-picker"><legend>Scenario catalog sources</legend><p>Choose the scenario versions this CONOPS should describe. They are saved as cited source snapshots.</p>
    <div className="artifact-actions"><button type="button" onClick={openScenarioCatalog}>Explore / create scenarios</button><button type="button" onClick={openQuickSearch}>Find with Quick Search</button><span>{value.length} selected</span></div>
    {error&&<p role="alert" className="artifact-error">{error}</p>}
    <label className="selection-table-search">Find scenarios<input type="search" value={query} placeholder="Search scenarios or operating modes…" onChange={event=>{setQuery(event.target.value);}} /></label>
    <div className="selection-table-wrap"><table className="selection-table scenario-selection-table" aria-label="Operational scenarios"><thead><tr><th scope="col" className="selection-check-column">Include</th><th scope="col">Operational scenario</th><th scope="col">Operating mode</th><th scope="col" className="selection-version-column">Version</th></tr></thead><tbody>{filtered.map(record=>{
      const latest=latestScenario(record),selected=value.find(item=>item.scenarioId===record.id),display=displayedVersion(record);
      const missingVersion=selected&&!record.versions.some(version=>version.version===selected.version);
      return <tr key={record.id} data-scenario-id={record.id} data-selected={!!selected}><td><input type="checkbox" aria-label={`Include scenario: ${display.scenario}`} checked={!!selected} onChange={()=>onChange(selected?value.filter(item=>item.scenarioId!==record.id):[...value,{scenarioId:record.id,version:latest.version}])}/></td>
        <td>{display.scenario.length>150 ? <details><summary>{display.scenario.slice(0,147)}…</summary><p>{display.scenario}</p></details> : display.scenario}</td>
        <td>{display.mode.length>100 ? <details><summary>{display.mode.slice(0,97)}…</summary><p>{display.mode}</p></details> : display.mode}</td>
        <td><span className="selection-version">v{selected?.version || latest.version}</span>{missingVersion&&<span role="alert" className="artifact-error">Selected version unavailable. Showing latest text.</span>}{selected&&selected.version!==latest.version&&<button type="button" onClick={()=>onChange(value.map(item=>item.scenarioId===record.id?{scenarioId:record.id,version:latest.version}:item))}>Use latest (v{latest.version})</button>}</td></tr>;
    })}</tbody></table></div>
    {!!records.length&&!filtered.length&&<p>No scenarios match your search.</p>}
    {!records.length&&!error&&<p>Create scenarios in the workspace catalog to make them available here.</p>}
    {value.filter(reference=>!records.some(record=>record.id===reference.scenarioId)).map(reference=><p key={reference.scenarioId} className="artifact-error">A selected scenario is unavailable. <button type="button" onClick={()=>onChange(value.filter(item=>item.scenarioId!==reference.scenarioId))}>Remove unavailable selection</button></p>)}
  </fieldset>;
}
