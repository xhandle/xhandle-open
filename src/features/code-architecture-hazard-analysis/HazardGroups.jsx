import {resultStatement} from './stpaResultStyle';
import React,{useEffect,useMemo,useState} from 'react';
import requestHazardRows from './requestHazardRows';
import {PAGED_HAZARD} from './hazardRowIndex';
import './hazardGroups.css';

function Evidence({run,sheet,row}) {
  const [read,setRead]=useState(null);
  useEffect(()=>{
    const controller=new AbortController();
    if(run[PAGED_HAZARD]){
      requestHazardRows(run,{operation:'page',indices:[row],limit:1,signal:controller.signal})
        .then(page=>{if(!controller.signal.aborted)setRead({headers:page.headers,cells:page.rows[0]});})
        .catch(error=>{if(!controller.signal.aborted)setRead({error:error.message});});
    }else setRead({headers:sheet[0],cells:sheet[row+1]});
    return ()=>controller.abort();
  },[run,sheet,row]);
  if(read?.error)return <p role="alert">{read.error}</p>;
  if(!read?.cells)return <p role="status">Loading evidence…</p>;
  return <dl>{['Operational Scenario','Function (From)','Control Action','Function (To)','Unsafe Control Action',
    'Context','Hazard','Causal Scenario','Software Safety Requirement','Verification','Related Source File(s)',
    'Source Line Ranges','Source Evidence','Source Trace IDs'].map(name=>{
      const value=read.cells[read.headers.indexOf(name)];
      return value?<div key={name}><dt>{name==='Software Safety Requirement'?'Derived safety constraint':name}</dt><dd>{String(value)}</dd></div>:null;
    })}</dl>;
}

function GroupDetails({group,data,initialScenario,onOpen,run,sheet}){
  const [scenario,setScenario]=useState(initialScenario),[page,setPage]=useState(0),[selected,select]=useState(null);
  const rows=group.rows.filter(i=>!scenario||data.findings[i].scenario===scenario);
  return <div className="hg-detail">
    <details><summary>Original hazard descriptions ({group.ids.length})</summary>
      <ul>{group.ids.map(i=><li key={i}>{data.terms[i].text}</li>)}</ul>
    </details>
    <div className="hg-tools">
      <select aria-label="Supporting scenario" value={scenario} onChange={e=>{setScenario(e.target.value);setPage(0);select(null);}}>
        <option value="">All supporting scenarios</option>
        {data.scenarios.filter(([id])=>group.counts.has(id)).map(([id,name])=><option key={id} value={id}>{id} · {name}</option>)}
      </select>
      <span>{rows.length} findings</span>
      <button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>
      <button disabled={(page+1)*10>=rows.length} onClick={()=>setPage(page+1)}>Next</button>
    </div>
    {rows.slice(page*10,page*10+10).map(i=>{
      const item=data.findings[i];
      return <div key={i}>
        <div className="hg-tools">
          <button aria-expanded={selected===i} onClick={()=>select(selected===i?null:i)}>{selected===i?'▾':'▸'} {item.scenario} · {item.id}</button>
          <span>{item.hazards.filter((_,j)=>data.terms[item.terms[j]].group===group.id).join(', ')}</span>
          <button onClick={()=>onOpen(i)}>Open finding ↗</button>
        </div>
        {selected===i && <Evidence row={i} run={run} sheet={sheet}/>}
      </div>;
    })}
  </div>;
}

export default function HazardGroups({state,run,sheet,context,fromRow,onOpen}){
  const {data,error,progress,retry}=state;
  const [mode,setMode]=useState('All'),[matrix,setMatrix]=useState(false);
  const [filter,setFilter]=useState(''),[search,setSearch]=useState(''),[dismissed,setDismissed]=useState(false);
  const linked=dismissed?null:fromRow;
  const [expanded,setExpanded]=useState(null),[page,setPage]=useState(0);
  const scenarios=data?.scenarios;
  const filtered=useMemo(()=>{
    if(!data)return [];
    const needle=search.trim().toLowerCase();
    // All restrictions must match the same supporting finding. Keep the
    // full-run counts on the matching parent so prevalence stays comparable.
    return data.register.filter(group=>{
      const titleMatch=!needle||group.ids.some(i=>data.terms[i].text.toLowerCase().includes(needle));
      return group.rows.some(i=>{
        const entry=data.findings[i];
        if(linked!=null && linked!==i)return false;
        if(filter && entry.scenario!==filter)return false;
        if(context && context!=='all' && entry.context!==context)return false;
        return titleMatch||entry.id.toLowerCase().includes(needle)||
          entry.hazards.some((h,j)=>data.terms[entry.terms[j]].group===group.id&&h.toLowerCase().includes(needle));
      });
    });
  },[data,linked,filter,search,context]);
  if(error)return <div role="alert">{error} <button onClick={retry}>Retry grouping</button></div>;
  if(!data)return <div role="status">{progress||'Preparing hazard groups…'}</div>;
  const shared=filtered.filter(g=>g.counts.size>1),single=filtered.filter(g=>g.counts.size===1);
  const choices={'All':filtered,'Shared':shared,'Scenario-specific':single};
  const groups=choices[mode],pages=Math.max(1,Math.ceil(groups.length/30)),current=Math.min(page,pages-1);
  function reset(){setPage(0);setExpanded(null);}
  function toggle(id,scenario=''){
    setExpanded(expanded?.id===id&&expanded.scenario===scenario?null:{id,scenario});
  }
  return <section className="hg" aria-label="Hazard groups">
    <div className="hg-tools">
      {Object.entries(choices).map(([name,list])=><button key={name} aria-pressed={mode===name} onClick={()=>{reset();setMode(name);}}>{name} ({list.length})</button>)}
      <button aria-pressed={matrix} onClick={()=>setMatrix(!matrix)}>Overlap matrix</button>
      <select aria-label="Filter hazard groups by scenario" value={filter} onChange={e=>{reset();setFilter(e.target.value);}}>
        <option value="">All scenarios</option>
        {scenarios.map(([id,name])=><option value={id} key={id}>{id} · {name}</option>)}
      </select>
      <input type="search" aria-label="Search hazard groups" placeholder="Hazard or finding ID" value={search} onChange={e=>{reset();setSearch(e.target.value);}}/>
      {linked!=null&&<button onClick={()=>{reset();setDismissed(true);}}>Finding {data.findings[linked]?.id} ×</button>}
    </div>
    {data.warning&&<details><summary>Local model unavailable · using text matching</summary>{data.warning} <button onClick={retry}>Retry grouping</button></details>}
    {state.unsaved&&<p role="status">Groups are available for this session only. Local storage could not save them.</p>}
    <p>Proposed groups · {data.method}{state.reused?' · Saved groups':''} · Counts span the full run. A finding can support multiple groups.</p>
    <div className="hg-scroll" key={JSON.stringify([current,filter,mode,matrix,search,linked])}>
      <table><thead><tr><th>Hazard group</th><th>Scenarios</th><th>Findings</th>
        {matrix?scenarios.map(([id,name])=><th key={id} title={name}>{id}</th>):<th>Classification</th>}
      </tr></thead><tbody>
        {groups.slice(current*30,current*30+30).map(group=>{
          const title=resultStatement(group.title);
          const {id,counts,rows}=group,open=expanded?.id===id;
          return <React.Fragment key={id}><tr>
            <td><button className="hg-title" aria-expanded={open} onClick={()=>toggle(id)}>{open?'▾':'▸'} {title}</button></td>
            <td>{counts.size}/{scenarios.length}</td><td>{rows.length.toLocaleString()}</td>
            {matrix?scenarios.map(([sc,name])=><td key={sc}>{counts.has(sc)?
              <button className="hg-cell" title={name} aria-label={sc+' · '+title} onClick={()=>toggle(id,sc)}>{counts.get(sc)}</button>:'—'}</td>):
              <td>{counts.size===1?'Scenario-specific':counts.size===scenarios.length?'Universal':'Shared'}</td>}
          </tr>
          {open&&<tr><td colSpan={matrix?3+scenarios.length:4}>
            <GroupDetails key={expanded.scenario} group={group} data={data} initialScenario={expanded.scenario||filter}
              onOpen={onOpen} run={run} sheet={sheet}/>
          </td></tr>}
          </React.Fragment>;
        })}
      </tbody></table>
      {!groups.length&&<p>No matching groups.</p>}
    </div>
    <div className="hg-tools"><button disabled={!current} onClick={()=>setPage(current-1)}>Previous</button>
      Page {current+1} of {pages}
      <button disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Next</button></div>
  </section>;
}
