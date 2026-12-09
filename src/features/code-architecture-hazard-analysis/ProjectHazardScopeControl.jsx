import React, {useState} from 'react';
import {Layers} from 'lucide-react';
import ProjectHazardScopeDialog from './ProjectHazardScopeDialog';

export default function ProjectHazardScopeControl({scope, disabled}) {
  const [open,setOpen]=useState(false);
  const title=scope.awaitingSelection?'Choose analysis scope':scope.mode==='entire'?'Entire project':scope.mode==='legacy'?'Current source':scope.selected.length===1?scope.groups.find(group=>group.key===scope.selected[0])?.label || 'Choose a CSCI':`${scope.selected.length} CSCIs selected`;
  return <fieldset disabled={disabled} className="mb-3 min-w-0 space-y-2 text-xs">
    <legend className="mb-2 flex items-center gap-2 font-semibold text-slate-700"><Layers size={15}/>Analysis scope</legend>
    <p className="break-words font-medium text-slate-700">{title}</p>
    <button type="button" className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-blue-700" onClick={()=>setOpen(true)}>Choose CSCIs</button>
    {scope.loading && <p role="status" className="text-slate-500">{scope.loadingMessage || 'Loading saved project architecture…'}</p>}
    {scope.error && <p role="alert" className="text-red-700">{scope.error}</p>}
    {(scope.invalid || scope.awaitingSelection) && !scope.loading && <p role="status" className="text-amber-700">Choose an available CSCI scope.</p>}
    {open&&!disabled&&<ProjectHazardScopeDialog scope={scope} onClose={()=>setOpen(false)}/>}
  </fieldset>;
}
