import {savedHazardCsciKeys,savedHazardMethod,savedHazardStatus} from './savedScopeHazards';
import useCsciPickerDiagnostics from './useCsciPickerDiagnostics';
import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import XHandleWorkingMark from '../../components/XHandleWorkingMark';
import {Layers,X,Search,LayoutGrid,Table2,ChevronLeft,ChevronRight} from 'lucide-react';
import useArchitectureScopeQuickSearch from '../../components/useArchitectureScopeQuickSearch';
import {openQuickSearch} from '../../components/quickSearchUtils';
import '../scenario-catalog/scenarioCatalog.css';
const EMPTY=[];
const MODES=[['entire','Entire project'],['single','One CSCI'],['selected','Selected CSCIs'],['legacy','Current source']];
export default function ProjectHazardScopeDialog({scope,onClose}){
 useCsciPickerDiagnostics(scope);
 const hostRef=useRef(null),closeRef=useRef(null);
 const [mode,setMode]=useState(scope.mode),[selected,setSelected]=useState(scope.selected),[page,setPage]=useState(0),[focused,setFocused]=useState(null);
 const [view,setView]=useState(()=>{try{return localStorage.getItem('xhandle:csci-picker-view')==='table'?'table':'cards';}catch{return 'cards';}});
 const changeView=value=>{setView(value);try{localStorage.setItem('xhandle:csci-picker-view',value);}catch{}};
 useEffect(()=>{const previous=document.activeElement;closeRef.current?.focus();return()=>previous?.focus?.({preventScroll:true});},[]);
 const groups=scope.groups,pages=Math.max(1,Math.ceil(groups.length/12)),current=Math.min(page,pages-1);
 const searchGroups=useMemo(()=>groups.map(group=>({...group,label:`${group.label} · ${group.sourceLabel}`})),[groups]);
 const reveal=useCallback(key=>{setFocused(key);setPage(Math.floor(groups.findIndex(group=>group.key===key)/12));},[groups]);
 useArchitectureScopeQuickSearch({hostRef,rows:EMPTY,groups:searchGroups,storageKey:`hazard-scope:${scope.id}`,openScope:reveal});
 const coverage=useMemo(()=>{
  const result=new Map();
  for(const run of scope.savedHazards?.runs || [])for(const key of savedHazardCsciKeys(run,groups)){
   const entries=result.get(key) || new Map();
   const method=savedHazardMethod(run);
   if(!entries.has(method))entries.set(method,`${method} · ${savedHazardStatus(run)}`);
   result.set(key,entries);
  }
  return result;
 },[scope.savedHazards?.runs,groups]);
 const savedStatus=group=>scope.savedHazards?.loading?'Checking saved analyses…':scope.savedHazards?.error?'Analysis history unavailable':coverage.has(group.key)?[...coverage.get(group.key).values()].join(' · '):'No saved analysis linked';
 const groupKeys=useMemo(()=>new Set(groups.map(group=>group.key)),[groups]);
 const selectedKeys=useMemo(()=>new Set(selected),[selected]);
 const choosing=mode==='single'||mode==='selected';
 const valid=!choosing || (selected.length>0&&(mode!=='single'||selected.length===1)&&selected.every(key=>groupKeys.has(key)));
 const toggle=key=>{setFocused(key);if(!choosing)setMode('selected');setSelected(previous=>mode==='entire'?groups.filter(group=>group.key!==key).map(group=>group.key):mode==='single'?[key]:previous.includes(key)?previous.filter(item=>item!==key):[...previous,key]);};
 const chooseMode=value=>{setMode(value);if(value==='single')setSelected(previous=>previous.slice(0,1));};
 const check=group=><input type={mode==='single'?'radio':'checkbox'} name="hazard-csci" aria-label={`Select ${group.label} from ${group.sourceLabel}`} checked={mode==='entire'||(choosing&&selectedKeys.has(group.key))} disabled={scope.loading||mode==='legacy'} onChange={()=>toggle(group.key)}/>;
 return createPortal(<div className="scenario-catalog-backdrop"><section ref={hostRef} role="dialog" aria-modal="true" aria-labelledby="csci-scope-title" className="scenario-catalog" onKeyDown={event=>{
  if(!hostRef.current?.contains(event.target))return;
  if(event.key==='Escape'){event.stopPropagation();onClose();}
  if(event.key==='Tab'){const nodes=[...hostRef.current.querySelectorAll('button:not(:disabled),input:not(:disabled),[tabindex="0"]')],first=nodes[0],last=nodes[nodes.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}
 }}>
 <header className="scenario-catalog-header"><div className="scenario-catalog-brand"><span><Layers size={22}/></span><div><p className="scenario-eyebrow">ANALYSIS SCOPE</p><h2 id="csci-scope-title">Choose CSCIs</h2><p>Select the architecture to include in your hazard analysis.</p></div></div><button ref={closeRef} aria-label="Close CSCI selection" onClick={onClose}><X size={20}/></button></header>
 <div className="scenario-catalog-toolbar"><button onClick={openQuickSearch}><Search size={16}/>Find with Quick Search</button><span className="scenario-catalog-count">{groups.length} CSCIs · {scope.sources.length} sources</span><div role="group" aria-label="CSCI view" className="scenario-view-toggle"><button aria-pressed={view==='cards'} onClick={()=>changeView('cards')}><LayoutGrid size={15}/>Cards</button><button aria-pressed={view==='table'} onClick={()=>changeView('table')}><Table2 size={15}/>Table</button></div><button disabled={scope.loading} onClick={scope.reload}>Refresh sources</button></div>
 <div className="scenario-catalog-main">
 <div role="group" aria-label="Analysis scope" className="csci-scope-modes">{MODES.map(([value,label])=><button key={value} aria-pressed={mode===value} className={mode===value?'scenario-primary':''} onClick={()=>chooseMode(value)}>{label}</button>)}</div>
 <p className="csci-scope-help">{mode==='entire'?'Includes all saved sources in this project.':mode==='legacy'?'Open existing analyses for the current source.':`${selected.length} selected · Boundary interactions are included.`}</p>
 {scope.loading&&<p role="status" className="flex items-center gap-2"><XHandleWorkingMark src="/x_Logo.PNG" className="h-6 w-6" />{scope.loadingMessage || 'Loading saved project architecture…'}</p>}{scope.error&&<p role="alert" className="scenario-error">{scope.error}</p>}
 {mode!=='legacy'&&(view==='cards'?<div className="scenario-grid">{groups.slice(current*12,(current+1)*12).map(group=><article key={group.key} className={`scenario-card ${mode==='entire'||selectedKeys.has(group.key)?'scenario-selected':''} ${focused===group.key?'scenario-focused':''}`}><label className="csci-card-label">{check(group)}<span>{group.label}</span></label><p>{group.sourceLabel}</p><p className="text-xs" aria-label={`Saved analyses for ${group.label}`}>{savedStatus(group)}</p><div className="scenario-card-footer"><span>{group.count.toLocaleString()} relationships</span></div></article>)}</div>:<div className="scenario-table-scroll" tabIndex={0} role="region" aria-label="CSCI table"><table className="scenario-table csci-scope-table"><caption className="sr-only">Available CSCIs</caption><thead><tr><th scope="col">Select</th><th scope="col">CSCI</th><th scope="col">Source</th><th scope="col">Relationships</th><th scope="col">Saved analyses</th></tr></thead><tbody>{groups.slice(current*12,(current+1)*12).map(group=><tr key={group.key} className={`${mode==='entire'||selectedKeys.has(group.key)?'scenario-row-selected':''} ${focused===group.key?'scenario-row-focused':''}`}><td>{check(group)}</td><th scope="row">{group.label}</th><td>{group.sourceLabel}</td><td>{group.count.toLocaleString()}</td><td>{savedStatus(group)}</td></tr>)}</tbody></table></div>)}
 {!groups.length&&!scope.loading&&mode!=='legacy'&&<p className="scenario-empty">No CSCIs are available in the saved source catalog. Refresh sources to retry discovery; selecting Entire project is not required.</p>}
 {mode!=='legacy'&&pages>1&&<nav className="scenario-pages" aria-label="CSCI pages"><button disabled={current===0} onClick={()=>setPage(current-1)}><ChevronLeft size={16}/>Previous</button><span>{current+1} / {pages}</span><button disabled={current+1===pages} onClick={()=>setPage(current+1)}>Next<ChevronRight size={16}/></button></nav>}
 </div><footer className="scenario-catalog-bottom"><p>Project scenarios are shared across CSCIs. Existing analysis results are preserved.</p><button onClick={onClose}>Cancel</button><button className="scenario-primary" disabled={!valid||(mode!=='legacy'&&scope.loading)} onClick={()=>{scope.change(mode,selected);onClose();}}>Apply scope</button></footer>
 </section></div>,document.body);
}
