import React, {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {BookOpen,ChevronLeft,ChevronRight,Plus,Search,Sparkles,X,ArrowUpRight,LayoutGrid,Table2,Ellipsis} from 'lucide-react';
import HazardOperationalContextManager from '../project-hazard-analysis/HazardOperationalContextManager';
import {addCatalogScenarios,contextsForScenarioSelection,createScenarioGroup,latestScenario,readScenarioCatalog,removeScenarioGroup,SCENARIO_CATALOG_CHANGED,scenarioReferencesForContexts,updateCatalogScenario,updateScenarioGroupMembership} from './scenarioCatalog';
import {openQuickSearch} from '../../components/quickSearchUtils';
import useScenarioQuickSearch from './useScenarioQuickSearch';
import {loadScenarioUsage} from './scenarioUsage';
import ScenarioGroupEditor from './ScenarioGroupEditor';
import './scenarioCatalog.css';
const ownerKey = owner => `${owner.workspaceType}:${owner.id}`;
const SCENARIO_DRAG = 'application/x-xhandle-scenario';
const PAGE_SIZE = 12;

export default function ScenarioCatalogDialog({owners=[],initialOwner,hazardSourceName,onClose,onApply,onGenerate,onOpenUsage}) {
  const forHazardRun=hazardSourceName!=null;
  const hostRef=useRef(null), closeRef=useRef(null);
  const [catalog,setCatalog]=useState({records:[],groups:[]}), [error,setError]=useState('');
  const [ownerId,setOwnerId]=useState(initialOwner ? ownerKey(initialOwner) : '');
  const [selection,setSelection]=useState([]), [page,setPage]=useState(0), [focused,setFocused]=useState(null);
  const [groupId,setGroupId]=useState(null), [membershipSelection,setMembershipSelection]=useState([]);
  const [groupEditor,setGroupEditor]=useState(null), [menu,setMenu]=useState(null), [dropTarget,setDropTarget]=useState(null);
  const menuRef=useRef(null);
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
  useEffect(()=>{
    if(forHazardRun)return undefined;
    let live=true;
    loadScenarioUsage().then(result=>{if(live)setUsage({...result,loading:false});});
    return()=>{live=false;};
  },[forHazardRun]);
  const { records, groups } = catalog;
  const activeGroup=groups.find(group=>group.id===groupId);
  const visibleRecords=useMemo(()=>{
    if(!activeGroup)return records;
    const members=new Set(activeGroup.scenarioIds);
    return records.filter(record=>members.has(record.id));
  },[activeGroup,records]);
  const pages=Math.max(1,Math.ceil(visibleRecords.length/PAGE_SIZE)),currentPage=Math.min(page,pages-1);
  const pageRecords=visibleRecords.slice(currentPage*PAGE_SIZE,(currentPage+1)*PAGE_SIZE);
  const showGroup=id=>{setGroupId(id);setPage(0);setFocused(null);setMembershipSelection([]);};
  const reveal=useCallback(id=>{
    let index=visibleRecords.findIndex(item=>item.id===id);
    if(index<0){setGroupId(null);setMembershipSelection([]);index=records.findIndex(item=>item.id===id);}
    if(index>=0){setPage(Math.floor(index/PAGE_SIZE));setFocused(id);}
  },[records,visibleRecords]);
  useScenarioQuickSearch(hostRef,records,reveal);
  const projectUsage=useMemo(()=>owners.flatMap(item=>scenarioReferencesForContexts(item.contexts || [],catalog).map(reference=>({...reference,kind:'project',owner:item,label:item.name,id:ownerKey(item)}))),[owners,catalog]);
  const selectedRecord=records.find(item=>item.id===focused);
  const uses=[...projectUsage,...usage.entries].filter(item=>item.scenarioId===focused);
  const apply=async()=>{
    if(!owner || saving || (forHazardRun && !selection.length))return;
    setSaving(true);setError('');
    try{await onApply(owner,contextsForScenarioSelection(selection,owner.contexts,catalog));onClose();}
    catch(e){setError(e.message);}
    finally{setSaving(false);}
  };
  const selectedIds=new Set(selection.map(item=>item.scenarioId));
  const remaining=visibleRecords.filter(record=>!selectedIds.has(record.id));
  const groupMembers=new Set(activeGroup?.scenarioIds);
  const checkedMembers=membershipSelection.filter(id=>groupMembers.has(id));
  const selectAll=()=>setSelection([...selection,...remaining.map(record=>({
    scenarioId:record.id,version:latestScenario(record).version
  }))]);
  const toggle=record=>setSelection(previous=>previous.some(item=>item.scenarioId===record.id)?previous.filter(item=>item.scenarioId!==record.id):[...previous,{scenarioId:record.id,version:latestScenario(record).version}]);
  const groupAction=work=>{try{work();setError('');}catch(e){setError(e.message);}};
  const closeMenu=restore=>{
    if(restore)menu?.trigger?.focus();
    setMenu(null);
  };
  useEffect(()=>{
    if(!menu)return undefined;
    menuRef.current?.querySelector('button:not(:disabled)')?.focus();
    const outside=event=>{if(!menuRef.current?.contains(event.target))setMenu(null);};
    document.addEventListener('pointerdown',outside);
    return()=>document.removeEventListener('pointerdown',outside);
  },[menu]);
  const openMenu=(event,type,id)=>{
    event.preventDefault();
    const trigger=event.currentTarget.matches('button') ? event.currentTarget : event.currentTarget.querySelector('button');
    const rect=trigger?.getBoundingClientRect();
    const byPointer=event.clientX || event.clientY;
    setMenu({type,id,trigger,
      x:Math.max(8,Math.min(byPointer?event.clientX:rect?.left||8,window.innerWidth-248)),
      y:Math.max(8,Math.min(byPointer?event.clientY:rect?.bottom||8,window.innerHeight-212))});
  };
  const startGroupEditor=(type,id)=>{setMenu(null);setGroupEditor({type,id});};
  const addMembers=(id,scenarioIds)=>groupAction(()=>{updateScenarioGroupMembership(id,scenarioIds,true);setGroupEditor(null);});
  const removeMembers=scenarioIds=>groupAction(()=>{
    updateScenarioGroupMembership(activeGroup.id,scenarioIds,false);
    const removed=new Set(scenarioIds);
    setMembershipSelection(previous=>previous.filter(id=>!removed.has(id)));
    if(removed.has(focused))setFocused(null);
  });
  const recordActions=record=>({
    draggable:true,onContextMenu:event=>openMenu(event,'scenario',record.id),
    onDragStart:event=>{event.dataTransfer.effectAllowed='copy';event.dataTransfer.setData(SCENARIO_DRAG,record.id);setMenu(null);},
    onDragEnd:()=>setDropTarget(null),
  });
  const groupDrop=(event,group)=>{
    if(!Array.from(event.dataTransfer.types).includes(SCENARIO_DRAG))return;
    event.preventDefault();
    if(event.type==='dragover'){event.dataTransfer.dropEffect='copy';setDropTarget(group.id);return;}
    setDropTarget(null);
    addMembers(group.id,[event.dataTransfer.getData(SCENARIO_DRAG)]);
  };
  const membershipCheck=record=>activeGroup && <input type="checkbox" className="scenario-member-check" aria-label={`Select ${latestScenario(record).scenario} for removal from ${activeGroup.name}`}
    checked={checkedMembers.includes(record.id)} onChange={()=>setMembershipSelection(previous=>previous.includes(record.id)?previous.filter(id=>id!==record.id):[...previous,record.id])}/>;
  const menuButton=(type,id,label)=><button type="button" aria-label={label} aria-haspopup="true" aria-expanded={menu?.id===id} onClick={event=>openMenu(event,type,id)}><Ellipsis size={15}/></button>;
  const editedGroup=groups.find(group=>group.id===groupEditor?.id);
  const toggleDetails=id=>setFocused(previous=>previous===id?null:id);
  const saveEditor=async drafts=>{
    if(editor.record){
      if(drafts.length!==1)throw new Error('Edit one scenario at a time. Use New scenario to add more.');
      updateCatalogScenario(editor.record.id,latestScenario(editor.record).version,drafts[0]);
      return;
    }
    const updated=addCatalogScenarios(drafts);
    if(forHazardRun){
      const addedIds=new Set(scenarioReferencesForContexts(drafts,updated).map(item=>item.scenarioId));
      const index=updated.records.findIndex(record=>addedIds.has(record.id));
      if(index>=0){
        showGroup(null);
        setPage(Math.floor(index/PAGE_SIZE));
      }
    }
  };
  const details=selectedRecord&&<section className="scenario-inline-detail" aria-label={`Details for ${latestScenario(selectedRecord).scenario}`}>
    <h3>{latestScenario(selectedRecord).scenario}</h3>
    <dl>
      <div><dt>Mode</dt><dd>{latestScenario(selectedRecord).mode}</dd></div>
      <div><dt>Conditions</dt><dd>{latestScenario(selectedRecord).conditions||'Not specified'}</dd></div>
      <div><dt>Assumptions</dt><dd>{latestScenario(selectedRecord).assumptions||'Not specified'}</dd></div>
    </dl>
    {!forHazardRun && <>
      <h4>Where used</h4>
      {uses.slice(usagePage*50,(usagePage+1)*50).map((item,index)=><button className="scenario-usage" key={`${item.kind}:${item.id}:${index}`}
        onClick={()=>{onOpenUsage?.(item);onClose();}}>
        <span>{item.label}<small>{item.kind==='document'?'Design document':item.kind==='hazard-run'?'Saved code hazard analysis':item.owner.workspaceType==='functional'?'Project hazard selection':'Code Architecture hazard selection'} · v{item.version}</small></span><ArrowUpRight size={15}/>
      </button>)}
      {uses.length>50&&<div className="scenario-pages">
        <button disabled={usagePage===0} onClick={()=>setUsagePage(value=>value-1)}>Previous</button>
        <span>{usagePage+1}/{Math.ceil(uses.length/50)}</span>
        <button disabled={(usagePage+1)*50>=uses.length} onClick={()=>setUsagePage(value=>value+1)}>Next</button>
      </div>}
      {!uses.length&&!usage.loading&&<p>No recorded usage yet.</p>}
      {usage.loading&&<p role="status">Loading document and analysis references…</p>}
      {usage.errors.map((message,index)=><p role="alert" key={index}>{message}</p>)}
    </>}
  </section>;
  return createPortal(<div className="scenario-catalog-backdrop">
    <section ref={hostRef} className="scenario-catalog" role="dialog" aria-modal="true" aria-labelledby={editor ? "hazard-context-title" : "scenario-catalog-title"} onKeyDown={event=>{
      if(editor || !hostRef.current?.contains(event.target))return;
      if(event.key==='Escape'&&!saving){event.stopPropagation();if(menu)closeMenu(true);else if(groupEditor)setGroupEditor(null);else onClose();}
      if(event.key==='Tab'){
        const nodes=[...hostRef.current.querySelectorAll('button:not(:disabled),select:not(:disabled),input:not(:disabled),[tabindex="0"]')];
        const first=nodes[0],last=nodes[nodes.length-1];
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
      }
    }}>
      {!editor && <><header className="scenario-catalog-header"><div className="scenario-catalog-brand"><span><BookOpen size={22}/></span><div>
        <h2 id="scenario-catalog-title">{forHazardRun?'Select scenarios for Hazard Analysis':'Scenarios'}</h2>
        {forHazardRun&&<p className="scenario-hazard-scope">Includes all CSCIs generated for {hazardSourceName}.</p>}
      </div></div><button ref={closeRef} aria-label={forHazardRun?'Cancel scenario selection':'Close scenario catalog'} disabled={saving} onClick={onClose}><X size={20}/></button></header>
      <div className="scenario-catalog-toolbar"><button onClick={openQuickSearch}><Search size={16}/>Find with Quick Search</button><span className="scenario-catalog-count">{records.length} scenarios</span><div className="scenario-view-toggle" role="group" aria-label="Catalog view"><button aria-pressed={view==='cards'} onClick={()=>changeView('cards')}><LayoutGrid size={15}/>Cards</button><button aria-pressed={view==='table'} onClick={()=>changeView('table')}><Table2 size={15}/>Table</button></div><button onClick={()=>startGroupEditor('create')}><Plus size={16}/>New group</button><button onClick={()=>setEditor({blank:true})}><Plus size={16}/>New scenario</button><button className="scenario-primary" onClick={()=>setEditor({blank:false})}><Sparkles size={16}/>Create with AI</button></div>
      {error&&<p role="alert" className="scenario-error">{error}</p>}
      <div className="scenario-catalog-body"><div className="scenario-catalog-main">
        {groups.length>0 && <nav className="scenario-group-nav" aria-label="Scenario groups">
          <button type="button" aria-pressed={!activeGroup} onClick={()=>showGroup(null)}>All scenarios</button>
          {groups.map(group=><div key={group.id} className={`scenario-group-tab ${dropTarget===group.id?'scenario-group-drop':''}`}
            onContextMenu={event=>openMenu(event,'group',group.id)} onDragOver={event=>groupDrop(event,group)}
            onDragLeave={event=>{if(!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))setDropTarget(null);}} onDrop={event=>groupDrop(event,group)}>
            <button type="button" aria-pressed={activeGroup?.id===group.id} onClick={()=>showGroup(group.id)}>{group.name} <small>{group.scenarioIds.length}</small></button>
            {menuButton('group',group.id,`Actions for group ${group.name}`)}
          </div>)}
        </nav>}
        {groupEditor && <ScenarioGroupEditor key={`${groupEditor.type}:${groupEditor.id}`} action={groupEditor.type} group={editedGroup} records={records}
          onCreate={name=>groupAction(()=>{const group=createScenarioGroup(name,groupEditor.id?[groupEditor.id]:[]);showGroup(group.id);setGroupEditor(null);})}
          onAdd={ids=>addMembers(editedGroup.id,ids)} onClose={()=>setGroupEditor(null)}
          onRemove={()=>groupAction(()=>{removeScenarioGroup(editedGroup.id);if(groupId===editedGroup.id)showGroup(null);setGroupEditor(null);})}/>}
        <div className="scenario-project"><div className="scenario-project-actions">{!forHazardRun&&<label>Use in hazard analysis<select aria-label="Scenario project" value={ownerId} disabled={saving} onChange={event=>setOwnerId(event.target.value)}><option value="">Explore catalog only</option>{owners.map(item=><option key={ownerKey(item)} value={ownerKey(item)}>{item.name} · {item.workspaceType==='functional'?'Project':'Code Architecture'}</option>)}</select></label>}
          {owner && <><button type="button" onClick={selectAll} disabled={saving||!!owner.error||owner.locked||!remaining.length}
            title="Select all scenarios across all pages">{activeGroup?'Select group scenarios':'Select all'}</button>
          <button type="button" onClick={()=>setSelection(previous=>activeGroup?previous.filter(item=>!groupMembers.has(item.scenarioId)):[])} disabled={saving||!!owner.error||owner.locked||!selection.some(item=>!activeGroup||groupMembers.has(item.scenarioId))}
            title="Unselect all scenarios across all pages">{activeGroup?'Unselect group scenarios':'Unselect all'}</button></>}
        </div><p aria-live="polite">{forHazardRun?`${selection.length} selected for this run. Select at least one scenario to continue.`:owner?`${selection.length} selected for this project. Saved analyses keep their original scenarios.`:'Choose a project to select its applicable scenarios. CONOPS sources are selected in Design Management.'}</p>{owner?.error&&<p role="alert" className="scenario-error">{owner.error}</p>}</div>
        {activeGroup && visibleRecords.length>0 && <div className="scenario-group-bulk">
          <button type="button" onClick={()=>setMembershipSelection(activeGroup.scenarioIds)} disabled={checkedMembers.length===visibleRecords.length}>Select all group members</button>
          <button type="button" disabled={!checkedMembers.length} onClick={()=>removeMembers(checkedMembers)}>Remove selected from group{checkedMembers.length ? ` (${checkedMembers.length})` : ''}</button>
        </div>}
        {view==='cards' ? <div className="scenario-grid">{pageRecords.map(record=>{
          const value=latestScenario(record), selected=selection.find(item=>item.scenarioId===record.id), count=projectUsage.filter(item=>item.scenarioId===record.id).length;
          return <article key={record.id} {...recordActions(record)} className={`scenario-card ${focused===record.id?'scenario-focused':''} ${selected?'scenario-selected':''}`}>
            <div className="scenario-card-top">{membershipCheck(record)}<span className="scenario-mode">{value.mode}</span><span>v{value.version}</span>{owner&&<input aria-label={`Use ${value.scenario}`} type="checkbox" checked={!!selected} disabled={saving||!!owner.error||owner.locked} onChange={()=>toggle(record)}/>}</div>
            <button className="scenario-card-title" aria-expanded={focused===record.id} onClick={()=>toggleDetails(record.id)}>{value.scenario}</button><p>{value.conditions || 'No operating conditions specified.'}</p>
            <div className="scenario-card-footer">{!forHazardRun&&<button aria-expanded={focused===record.id} onClick={()=>toggleDetails(record.id)}>{count} project{count===1?'':'s'} · Where used <ArrowUpRight size={12}/></button>}<div className="scenario-group-bulk"><button onClick={()=>setEditor({record})}>Edit</button>{menuButton('scenario',record.id,`Group actions for ${value.scenario}`)}</div></div>
            {selected&&selected.version!==value.version&&<button className="scenario-update" disabled={saving||owner?.locked} onClick={()=>setSelection(items=>items.map(item=>item.scenarioId===record.id?{scenarioId:record.id,version:value.version}:item))}>Using v{selected.version} · Select v{value.version}</button>}
            {focused===record.id&&details}
          </article>;
        })}</div> : <div className="scenario-table-scroll" tabIndex={0} role="region" aria-label="Scenario table">
          <table className="scenario-table"><caption className="sr-only">Workspace scenarios</caption><thead><tr>{activeGroup&&<th scope="col">Select</th>}{owner&&<th scope="col">Use</th>}<th scope="col">Scenario</th><th scope="col">Mode</th><th scope="col">Conditions</th><th scope="col">Assumptions</th><th scope="col">Version</th>{!forHazardRun&&<th scope="col">Projects</th>}<th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody>
          {pageRecords.map(record=>{
            const value=latestScenario(record),selected=selection.find(item=>item.scenarioId===record.id),count=projectUsage.filter(item=>item.scenarioId===record.id).length;
            return <React.Fragment key={record.id}><tr {...recordActions(record)} className={`${focused===record.id?'scenario-row-focused':''} ${selected?'scenario-row-selected':''}`}>
              {activeGroup&&<td>{membershipCheck(record)}</td>}
              {owner&&<td><input type="checkbox" aria-label={`Use ${value.scenario}`} checked={!!selected} disabled={saving||!!owner.error||owner.locked} onChange={()=>toggle(record)}/></td>}
              <th scope="row"><button className="scenario-table-title" aria-expanded={focused===record.id} onClick={()=>toggleDetails(record.id)}>{value.scenario}</button></th>
              <td><span className="scenario-table-text">{value.mode}</span></td>
              <td><span className="scenario-table-text" title={value.conditions}>{value.conditions||'—'}</span></td>
              <td><span className="scenario-table-text" title={value.assumptions}>{value.assumptions||'—'}</span></td>
              <td>v{value.version}{selected&&selected.version!==value.version&&<button className="scenario-update" disabled={saving||owner?.locked} onClick={()=>setSelection(items=>items.map(item=>item.scenarioId===record.id?{scenarioId:record.id,version:value.version}:item))}>Using v{selected.version} · Select v{value.version}</button>}</td>
              {!forHazardRun&&<td><button aria-label={`Where ${value.scenario} is used`} aria-expanded={focused===record.id} onClick={()=>toggleDetails(record.id)}>{count}<ArrowUpRight size={12}/></button></td>}
              <td><div className="scenario-group-bulk"><button aria-label={`Edit ${value.scenario}`} onClick={()=>setEditor({record})}>Edit</button>{menuButton('scenario',record.id,`Group actions for ${value.scenario}`)}</div></td>
            </tr>{focused===record.id&&<tr><td colSpan={6+Number(!!owner)+Number(!!activeGroup)+Number(!forHazardRun)}>{details}</td></tr>}</React.Fragment>;
          })}</tbody></table>
        </div>}
        {!records.length&&<div className="scenario-empty"><BookOpen size={32}/><h3>Your operational scenarios, together</h3><p>Create a scenario manually or describe your operations to AI. Select scenarios for each project when you are ready.</p></div>}
        {activeGroup&&!visibleRecords.length&&<div className="scenario-empty"><p>Drop scenarios on this group or add them from the catalog.</p><button type="button" onClick={()=>startGroupEditor('add',activeGroup.id)}>Add scenarios</button></div>}
        {pages>1&&<nav className="scenario-pages" aria-label="Scenario pages"><button disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}><ChevronLeft size={16}/>Previous</button><span>{currentPage+1} / {pages}</span><button disabled={currentPage+1===pages} onClick={()=>setPage(currentPage+1)}>Next<ChevronRight size={16}/></button></nav>}
      </div></div>
      <footer className="scenario-catalog-bottom"><p>{forHazardRun?'This selection applies to this analysis.':owner?.locked?'Stop the active analysis before changing project scenarios.':'Catalog edits do not change project selections automatically.'}</p><button onClick={onClose} disabled={saving}>{forHazardRun?'Cancel analysis':'Close'}</button>{owner&&<button className="scenario-primary" disabled={saving||!!owner.error||owner.locked||!!error||(forHazardRun&&!selection.length)} onClick={apply}>{saving?'Saving…':forHazardRun?'Continue with selected scenarios':'Use selected scenarios'}</button>}</footer>
      {menu && <div ref={menuRef} role="group" aria-label={menu.type==='group'?'Group actions':'Scenario group actions'} className="scenario-group-menu" style={{left:menu.x,top:menu.y}}>
        {menu.type==='group'?<>
          <button type="button" onClick={()=>startGroupEditor('add',menu.id)}>Add scenarios…</button>
          <button type="button" onClick={()=>startGroupEditor('remove',menu.id)}>Remove group…</button>
        </>:<>
          {groups.map(group=><button type="button" key={group.id} disabled={group.scenarioIds.includes(menu.id)}
            onClick={()=>{addMembers(group.id,[menu.id]);closeMenu(true);}}>Add to {group.name}</button>)}
          <button type="button" onClick={()=>startGroupEditor('create',menu.id)}>Add to new group…</button>
          {groupMembers.has(menu.id)&&<button type="button" onClick={()=>{removeMembers([menu.id]);closeMenu();}}>Remove from {activeGroup.name}</button>}
        </>}
      </div>}
      </>}
    {editor&&<HazardOperationalContextManager open embedded modal title={editor.record?'Edit scenario':'Create scenarios'} saveLabel="Save to catalog" startWithBlank={editor.blank} contexts={editorContexts} scopeLabel="workspace scenario catalog" generationHint="Uses your description and the selected project’s context. Review suggestions before saving them to the catalog." onClose={()=>setEditor(null)} onSave={saveEditor} onGenerate={editor.record || editor.blank?undefined:(description,drafts)=>onGenerate(description,[...(owner?.contexts || []),...drafts],owner)}/>}
    </section>
  </div>,document.body);
}
