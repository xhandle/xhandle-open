import React, {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {BookOpen,ChevronLeft,ChevronRight,Plus,Search,Sparkles,X,ArrowUpRight,LayoutGrid,Table2} from 'lucide-react';
import HazardOperationalContextManager from '../project-hazard-analysis/HazardOperationalContextManager';
import {addCatalogScenarios,contextsForScenarioSelection,latestScenario,readScenarioCatalog,SCENARIO_CATALOG_CHANGED,scenarioReferencesForContexts,updateCatalogScenario} from './scenarioCatalog';
import {openQuickSearch} from '../../components/quickSearchUtils';
import useScenarioQuickSearch from './useScenarioQuickSearch';
import {loadScenarioUsage} from './scenarioUsage';
import './scenarioCatalog.css';
const ownerKey = owner => `${owner.workspaceType}:${owner.id}`;

export default function ScenarioCatalogDialog({owners=[],initialOwner,onClose,onApply,onGenerate,onOpenUsage}) {
  const hostRef=useRef(null), closeRef=useRef(null);
  const [catalog,setCatalog]=useState({records:[]}), [error,setError]=useState('');
  const [ownerId,setOwnerId]=useState(initialOwner ? ownerKey(initialOwner) : '');
  const [selection,setSelection]=useState([]), [page,setPage]=useState(0), [focused,setFocused]=useState(null);
  const [view,setView]=useState(()=>{try{return localStorage.getItem('xhandle:scenario-catalog-view')==='table'?'table':'cards';}catch{return 'cards';}});
  const changeView=value=>{setView(value);try{localStorage.setItem('xhandle:scenario-catalog-view',value);}catch{/* Browsing still works when preferences cannot be saved. */}};
  const [usagePage,setUsagePage]=useState(0);
  useEffect(()=>setUsagePage(0),[focused]);
  const [editor,setEditor]=useState(null), [saving,setSaving]=useState(false), [usage,setUsage]=useState({entries:[],errors:[],loading:true});
  useEffect(()=>{if(!editor)closeRef.current?.focus();},[editor]);
  const editorContexts=useMemo(()=>editor?.record?[{...latestScenario(editor.record),id:editor.record.id}]:[],[editor]);
  const owner=owners.find(item=>ownerKey(item)===ownerId);
  useEffect(()=>{
    const previous=document.activeElement;closeRef.current?.focus();
    return ()=>previous?.focus?.({preventScroll:true});
  },[]);
  useEffect(()=>{
    const refresh=()=>{try{setCatalog(addCatalogScenarios(owners.flatMap(item=>item.contexts || [])));setError('');}catch(e){setError(e.message);}};
    // Adoption only adds immutable versions. Existing project selections stay untouched.
    refresh();
    const changed=()=>{try{setCatalog(readScenarioCatalog());}catch(e){setError(e.message);}};
    window.addEventListener(SCENARIO_CATALOG_CHANGED,changed);window.addEventListener('storage',changed);
    return ()=>{window.removeEventListener(SCENARIO_CATALOG_CHANGED,changed);window.removeEventListener('storage',changed);};
  },[owners]);
  useEffect(()=>{try{setSelection(scenarioReferencesForContexts(owner?.contexts || [],readScenarioCatalog()));}catch(e){setError(e.message);}},[ownerId,owner]);
  useEffect(()=>{let live=true;loadScenarioUsage().then(result=>{if(live)setUsage({...result,loading:false});});return()=>{live=false;};},[]);
  const records=catalog.records, pages=Math.max(1,Math.ceil(records.length/12)), currentPage=Math.min(page,pages-1);
  const reveal=useCallback(id=>{setPage(Math.floor(records.findIndex(item=>item.id===id)/12));setFocused(id);},[records]);
  useScenarioQuickSearch(hostRef,records,reveal);
  const projectUsage=useMemo(()=>owners.flatMap(item=>scenarioReferencesForContexts(item.contexts || [],catalog).map(reference=>({...reference,kind:'project',owner:item,label:item.name,id:ownerKey(item)}))),[owners,catalog]);
  const selectedRecord=records.find(item=>item.id===focused);
  const uses=[...projectUsage,...usage.entries].filter(item=>item.scenarioId===focused);
  const apply=async()=>{if(!owner || saving)return;setSaving(true);setError('');try{await onApply(owner,contextsForScenarioSelection(selection,owner.contexts,catalog));onClose();}catch(e){setError(e.message);}finally{setSaving(false);}};
  const selectedIds=new Set(selection.map(item=>item.scenarioId));
  const remaining=records.filter(record=>!selectedIds.has(record.id));
  const selectAll=()=>setSelection([...selection,...remaining.map(record=>({
    scenarioId:record.id,version:latestScenario(record).version
  }))]);
  const toggle=record=>setSelection(previous=>previous.some(item=>item.scenarioId===record.id)?previous.filter(item=>item.scenarioId!==record.id):[...previous,{scenarioId:record.id,version:latestScenario(record).version}]);
  return createPortal(<div className="scenario-catalog-backdrop">
    <section ref={hostRef} className="scenario-catalog" role="dialog" aria-modal="true" aria-labelledby={editor ? "hazard-context-title" : "scenario-catalog-title"} onKeyDown={event=>{
      if(editor || !hostRef.current?.contains(event.target))return;
      if(event.key==='Escape'&&!saving){event.stopPropagation();onClose();}
      if(event.key==='Tab'){
        const nodes=[...hostRef.current.querySelectorAll('button:not(:disabled),select:not(:disabled),input:not(:disabled),[tabindex="0"]')];
        const first=nodes[0],last=nodes[nodes.length-1];
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
      }
    }}>
      {!editor && <><header className="scenario-catalog-header"><div className="scenario-catalog-brand"><span><BookOpen size={22}/></span><div><p className="scenario-eyebrow">WORKSPACE LIBRARY</p><h2 id="scenario-catalog-title">Scenarios</h2><p>Define once. Reuse across projects, hazard analysis, and CONOPS.</p></div></div><button ref={closeRef} aria-label="Close scenario catalog" disabled={saving} onClick={onClose}><X size={20}/></button></header>
      <div className="scenario-catalog-toolbar"><button onClick={openQuickSearch}><Search size={16}/>Find with Quick Search</button><span className="scenario-catalog-count">{records.length} scenarios</span><div className="scenario-view-toggle" role="group" aria-label="Catalog view"><button aria-pressed={view==='cards'} onClick={()=>changeView('cards')}><LayoutGrid size={15}/>Cards</button><button aria-pressed={view==='table'} onClick={()=>changeView('table')}><Table2 size={15}/>Table</button></div><button onClick={()=>setEditor({blank:true})}><Plus size={16}/>New scenario</button><button className="scenario-primary" onClick={()=>setEditor({blank:false})}><Sparkles size={16}/>Create with AI</button></div>
      {error&&<p role="alert" className="scenario-error">{error}</p>}
      <div className="scenario-catalog-body"><div className="scenario-catalog-main">
        <div className="scenario-project"><div className="scenario-project-actions"><label>Use in hazard analysis<select aria-label="Scenario project" value={ownerId} disabled={saving} onChange={event=>setOwnerId(event.target.value)}><option value="">Explore catalog only</option>{owners.map(item=><option key={ownerKey(item)} value={ownerKey(item)}>{item.name} · {item.workspaceType==='functional'?'Project':'Code Architecture'}</option>)}</select></label>
          {owner && <><button type="button" onClick={selectAll} disabled={saving||!!owner.error||owner.locked||!remaining.length}
            title="Select all scenarios across all pages">Select all</button>
          <button type="button" onClick={()=>setSelection([])} disabled={saving||!!owner.error||owner.locked||!selection.length}
            title="Unselect all scenarios across all pages">Unselect all</button></>}
        </div><p aria-live="polite">{owner?`${selection.length} selected for this project. Saved analyses keep their original scenarios.`:'Choose a project to select its applicable scenarios. CONOPS sources are selected in Design Management.'}</p>{owner?.error&&<p role="alert" className="scenario-error">{owner.error}</p>}</div>
        {view==='cards' ? <div className="scenario-grid">{records.slice(currentPage*12,(currentPage+1)*12).map(record=>{
          const value=latestScenario(record), selected=selection.find(item=>item.scenarioId===record.id), count=projectUsage.filter(item=>item.scenarioId===record.id).length;
          return <article key={record.id} className={`scenario-card ${focused===record.id?'scenario-focused':''} ${selected?'scenario-selected':''}`}>
            <div className="scenario-card-top"><span className="scenario-mode">{value.mode}</span><span>v{value.version}</span>{owner&&<input aria-label={`Use ${value.scenario}`} type="checkbox" checked={!!selected} disabled={saving||!!owner.error||owner.locked} onChange={()=>toggle(record)}/>}</div>
            <button className="scenario-card-title" onClick={()=>setFocused(record.id)}>{value.scenario}</button><p>{value.conditions || 'No operating conditions specified.'}</p>
            <div className="scenario-card-footer"><button onClick={()=>setFocused(record.id)}>{count} project{count===1?'':'s'} · Where used <ArrowUpRight size={12}/></button><button onClick={()=>setEditor({record})}>Edit</button></div>
            {selected&&selected.version!==value.version&&<button className="scenario-update" disabled={saving||owner?.locked} onClick={()=>setSelection(items=>items.map(item=>item.scenarioId===record.id?{scenarioId:record.id,version:value.version}:item))}>Using v{selected.version} · Select v{value.version}</button>}
          </article>;
        })}</div> : <div className="scenario-table-scroll" tabIndex={0} role="region" aria-label="Scenario table">
          <table className="scenario-table"><caption className="sr-only">Workspace scenarios</caption><thead><tr>{owner&&<th scope="col">Use</th>}<th scope="col">Scenario</th><th scope="col">Mode</th><th scope="col">Conditions</th><th scope="col">Assumptions</th><th scope="col">Version</th><th scope="col">Projects</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody>
          {records.slice(currentPage*12,(currentPage+1)*12).map(record=>{
            const value=latestScenario(record),selected=selection.find(item=>item.scenarioId===record.id),count=projectUsage.filter(item=>item.scenarioId===record.id).length;
            return <tr key={record.id} className={`${focused===record.id?'scenario-row-focused':''} ${selected?'scenario-row-selected':''}`}>
              {owner&&<td><input type="checkbox" aria-label={`Use ${value.scenario}`} checked={!!selected} disabled={saving||!!owner.error||owner.locked} onChange={()=>toggle(record)}/></td>}
              <th scope="row"><button className="scenario-table-title" onClick={()=>setFocused(record.id)}>{value.scenario}</button></th>
              <td><span className="scenario-table-text">{value.mode}</span></td>
              <td><span className="scenario-table-text" title={value.conditions}>{value.conditions||'—'}</span></td>
              <td><span className="scenario-table-text" title={value.assumptions}>{value.assumptions||'—'}</span></td>
              <td>v{value.version}{selected&&selected.version!==value.version&&<button className="scenario-update" disabled={saving||owner?.locked} onClick={()=>setSelection(items=>items.map(item=>item.scenarioId===record.id?{scenarioId:record.id,version:value.version}:item))}>Using v{selected.version} · Select v{value.version}</button>}</td>
              <td><button aria-label={`Where ${value.scenario} is used`} onClick={()=>setFocused(record.id)}>{count}<ArrowUpRight size={12}/></button></td>
              <td><button aria-label={`Edit ${value.scenario}`} onClick={()=>setEditor({record})}>Edit</button></td>
            </tr>;
          })}</tbody></table>
        </div>}
        {!records.length&&<div className="scenario-empty"><BookOpen size={32}/><h3>Your operational scenarios, together</h3><p>Create a scenario manually or describe your operations to AI. Select scenarios for each project when you are ready.</p></div>}
        {pages>1&&<nav className="scenario-pages" aria-label="Scenario pages"><button disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}><ChevronLeft size={16}/>Previous</button><span>{currentPage+1} / {pages}</span><button disabled={currentPage+1===pages} onClick={()=>setPage(currentPage+1)}>Next<ChevronRight size={16}/></button></nav>}
      </div><aside className="scenario-detail">{selectedRecord?<><p className="scenario-eyebrow">SCENARIO DETAILS</p><h3>{latestScenario(selectedRecord).scenario}</h3><dl><dt>Mode</dt><dd>{latestScenario(selectedRecord).mode}</dd><dt>Conditions</dt><dd>{latestScenario(selectedRecord).conditions||'Not specified'}</dd><dt>Assumptions</dt><dd>{latestScenario(selectedRecord).assumptions||'Not specified'}</dd></dl><h4>Where used</h4>{uses.slice(usagePage*50,(usagePage+1)*50).map((item,index)=><button className="scenario-usage" key={`${item.kind}:${item.id}:${index}`} onClick={()=>{onOpenUsage(item);onClose();}}><span>{item.label}<small>{item.kind==='document'?'Design document':item.kind==='hazard-run'?'Saved code hazard analysis':item.owner.workspaceType==='functional'?'Project hazard selection':'Code Architecture hazard selection'} · v{item.version}</small></span><ArrowUpRight size={15}/></button>)}{uses.length>50&&<div className="scenario-pages"><button disabled={usagePage===0} onClick={()=>setUsagePage(value=>value-1)}>Previous</button><span>{usagePage+1}/{Math.ceil(uses.length/50)}</span><button disabled={(usagePage+1)*50>=uses.length} onClick={()=>setUsagePage(value=>value+1)}>Next</button></div>}{!uses.length&&!usage.loading&&<p>No recorded usage yet.</p>}{usage.loading&&<p role="status">Loading document and analysis references…</p>}{usage.errors.map((message,index)=><p role="alert" key={index}>{message}</p>)}<p className="scenario-detail-note">Saved code analysis references are tracked from catalog-enabled saves. Editing creates a new version; existing analyses and documents retain their source snapshots.</p></>:<><p className="scenario-eyebrow">TRACEABLE BY DESIGN</p><h3>One scenario, many uses.</h3><p>Select a scenario to explore its conditions, assumptions, and recorded usage.</p><div className="scenario-detail-note">Projects explicitly choose applicable scenarios. CONOPS documents cite the selected version as an operational source.</div></>}</aside></div>
      <footer className="scenario-catalog-bottom"><p>{owner?.locked?'Stop the active analysis before changing project scenarios.':'Catalog edits do not change project selections automatically.'}</p><button onClick={onClose} disabled={saving}>Close</button>{owner&&<button className="scenario-primary" disabled={saving||!!owner.error||owner.locked||!!error} onClick={apply}>{saving?'Saving…':'Use selected scenarios'}</button>}</footer>
      </>}
    {editor&&<HazardOperationalContextManager open embedded modal title={editor.record?'Edit scenario':'Create scenarios'} saveLabel="Save to catalog" startWithBlank={editor.blank} contexts={editorContexts} scopeLabel="workspace scenario catalog" generationHint="Uses your description and the selected project’s context. Review suggestions before saving them to the catalog." onClose={()=>setEditor(null)} onSave={async drafts=>{if(editor.record){if(drafts.length!==1)throw new Error('Edit one scenario at a time. Use New scenario to add more.');updateCatalogScenario(editor.record.id,latestScenario(editor.record).version,drafts[0]);}else addCatalogScenarios(drafts);}} onGenerate={editor.record || editor.blank?undefined:(description,drafts)=>onGenerate(description,[...(owner?.contexts || []),...drafts],owner)}/>}
    </section>
  </div>,document.body);
}
