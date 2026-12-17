import React, {useState} from 'react';
import {architectureLinkClass} from '../../components/ArchitectureWorkspace';

export function traceColumnType(header) {
  const normalized=String(header || '').trim().toLowerCase();
  if (['function (from)','function','item / function'].includes(normalized)) return 'from';
  if (normalized==='control action') return 'action';
  if (normalized==='function (to)') return 'to';
  return '';
}

function diagramView(traceId, functionalTraceIds) {
  if (functionalTraceIds?.has(traceId)) return 'Functional';
  // A project-wide trace is a serialized [repository, trace] pair. Leave
  // it intact for the app to select the repository before resolving focus.
  let id=traceId;
  if (id.startsWith('[')) {
    try {
      const pair=JSON.parse(id);
      if (Array.isArray(pair) && pair.length===2) id=pair[1];
    } catch { /* Legacy plain identifiers are still resolved by the diagram. */ }
  }
  return functionalTraceIds?.has(id) || String(id).startsWith('functional-relationship:') ? 'Functional' : 'CSU';
}

function traceTarget(read,type,traceId) {
  const rowRef=read('Architecture Row Ref');
  const fromFunction=read('Function (From)') || read('Function') || read('Item / Function');
  const toFunction=read('Function (To)');
  const fromNodeId=read('From Node ID'), toNodeId=read('To Node ID');
  const file=read('Related Source File(s)');
  return {
    type:type==='action'?'edge':'node', mode:type==='action'?'edge':type,
    rowIndex:rowRef && Number.isFinite(Number(rowRef)) ? Number(rowRef)-1 : NaN,
    rowRef, traceId, fromNodeId, toNodeId,
    nodeId:type==='from'?fromNodeId:type==='to'?toNodeId:'',
    edgeId:type==='action'?read('Control Edge ID'):'',
    functionName:type==='from'?fromFunction:type==='to'?toFunction:'',
    fromFunction,controlAction:read('Control Action'),toFunction,fromFile:file,toFile:file,
  };
}

export default function HazardDiagramCell({header,value,read,onOpenArchitectureTarget, functionalTraceIds, compact=false}) {
  const [choosing,setChoosing]=useState(false);
  const type=traceColumnType(header);
  const label=compact ? <span className="line-clamp-3">{value}</span> : value;
  if (!value || !type || !onOpenArchitectureTarget) return label;
  const direct=read('Trace ID');
  const sources=read('Source Trace IDs');
  // Keep assumed boundary actions out of the source diagram.
  if (!direct && !sources && read('UCA / SD ID')) return label;
  const ids=direct || !sources ? [direct] : sources.split(/;\s*/).filter(Boolean);
  if (!ids.length) return label;
  const multi=ids.length>1;
  const view=diagramView(ids[0],functionalTraceIds);
  const records=multi ? read('Source Records (Header = 1)').split(/;\s*/) : [];
  const open=(event,id)=>{
    event.stopPropagation();
    setChoosing(false);
    onOpenArchitectureTarget(traceTarget(read,type,id));
  };
  return <>
    <div className="flex items-start gap-1">
      <span className="min-w-0 flex-1">{label}</span>
      <button type="button" className={architectureLinkClass}
        title={multi?'Choose a source to open in the diagram':`Open this trace in the ${view} diagram view`}
        aria-label={multi?`Choose a diagram source for ${header}`:`Open ${header} in the ${view} diagram view`}
        aria-expanded={multi ? choosing : undefined}
        onClick={event=>{
          event.stopPropagation();
          if (multi) setChoosing(!choosing);
          else open(event,ids[0]);
        }}>↗</button>
    </div>
    {multi && choosing && <div role="group" aria-label={`Diagram sources for ${header}`} className="mt-1 flex flex-wrap gap-1">
      {ids.map((id,i)=><button key={id} type="button" className="rounded border px-2 py-1 text-xs text-blue-700 hover:bg-blue-100"
        onClick={event=>open(event,id)}>
        {records.length===ids.length && records[i] ? 'Record '+records[i] : 'Source '+(i+1)} ↗
      </button>)}
    </div>}
  </>;
}
