import React,{useCallback,useEffect,useRef,useState} from 'react';
import {latestScenario,openScenarioCatalog,readScenarioCatalog,SCENARIO_CATALOG_CHANGED} from './scenarioCatalog';
import {openQuickSearch} from '../../components/quickSearchUtils';
import useScenarioQuickSearch from './useScenarioQuickSearch';
export default function ScenarioSourcePicker({value=[],onChange}) {
  const hostRef=useRef(null), [records,setRecords]=useState([]), [error,setError]=useState(''), [page,setPage]=useState(0);
  useEffect(()=>{
    const refresh=()=>{try{setRecords(readScenarioCatalog().records);setError('');}catch(e){setError(e.message);}};
    refresh();window.addEventListener(SCENARIO_CATALOG_CHANGED,refresh);window.addEventListener('storage',refresh);
    return()=>{window.removeEventListener(SCENARIO_CATALOG_CHANGED,refresh);window.removeEventListener('storage',refresh);};
  },[]);
  const reveal=useCallback(id=>setPage(Math.floor(records.findIndex(record=>record.id===id)/12)),[records]);
  useScenarioQuickSearch(hostRef,records,reveal);
  const pages=Math.max(1,Math.ceil(records.length/12)),current=Math.min(page,pages-1);
  return <fieldset ref={hostRef}><legend>Scenario catalog sources</legend><p>Choose the scenario versions this CONOPS should describe. They are saved as cited source snapshots.</p>
    <div className="artifact-actions"><button type="button" onClick={openScenarioCatalog}>Explore / create scenarios</button><button type="button" onClick={openQuickSearch}>Find with Quick Search</button><span>{value.length} selected</span></div>
    {error&&<p role="alert" className="artifact-error">{error}</p>}
    <div className="artifact-source-picker">{records.slice(current*12,(current+1)*12).map(record=>{
      const latest=latestScenario(record),selected=value.find(item=>item.scenarioId===record.id);
      return <div key={record.id}><label><input type="checkbox" checked={!!selected} onChange={()=>onChange(selected?value.filter(item=>item.scenarioId!==record.id):[...value,{scenarioId:record.id,version:latest.version}])}/>{latest.scenario} · {latest.mode} · v{selected?.version || latest.version}</label>{selected&&selected.version!==latest.version&&<button type="button" onClick={()=>onChange(value.map(item=>item.scenarioId===record.id?{scenarioId:record.id,version:latest.version}:item))}>Use latest (v{latest.version})</button>}</div>;
    })}</div>
    {!records.length&&!error&&<p>Create scenarios in the workspace catalog to make them available here.</p>}
    {value.filter(reference=>!records.some(record=>record.id===reference.scenarioId)).map(reference=><p key={reference.scenarioId} className="artifact-error">A selected scenario is unavailable. <button type="button" onClick={()=>onChange(value.filter(item=>item.scenarioId!==reference.scenarioId))}>Remove unavailable selection</button></p>)}
    {pages>1&&<div className="artifact-actions"><button type="button" disabled={current===0} onClick={()=>setPage(current-1)}>Previous scenarios</button><span>{current+1} / {pages}</span><button type="button" disabled={current+1===pages} onClick={()=>setPage(current+1)}>Next scenarios</button></div>}
  </fieldset>;
}
