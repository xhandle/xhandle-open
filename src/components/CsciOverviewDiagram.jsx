import React,{useMemo} from 'react';
import ProjectDiagram from './LiteSummaryDiagramReactFlow';

export default function CsciOverviewDiagram({groups,interfaces,choose,storageKey}) {
  const model=useMemo(()=>{
    const ids=new Set(groups.map(group=>group.key));
    const connections=interfaces.filter(edge=>ids.has(edge.source)&&ids.has(edge.target));
    const boundary=interfaces.filter(edge=>ids.has(edge.source)!==ids.has(edge.target));
    const labels=Object.fromEntries(groups.map(group=>[`n:${group.key}`,JSON.parse(group.key)[1]]));
    const allocation=key=>({subsystem:JSON.parse(key)[0]});
    const rows=connections.map(edge=>({fromFunction:edge.source,toFunction:edge.target,controlAction:`${edge.count} relationships`,...allocation(edge.source)}));
    // Include isolated CSCIs without inventing an interface.
    groups.forEach(group=>rows.push({fromFunction:group.key,toFunction:'',controlAction:'',...allocation(group.key)}));
    const categories=new Map();
    groups.forEach(group=>{const parent=JSON.parse(group.key)[0];if(!categories.has(parent)) categories.set(parent,[]);categories.get(parent).push(group.key);});
    return {boundary,connections,rows,labels,categories:{source:'table-subsystems',categories:[...categories].map(([name,functions])=>({name,functions}))}};
  },[groups,interfaces,choose]);
  return <>
    {model.boundary.length>0 && <span className="csci-overview-boundary">{model.boundary.length} interfaces connect to CSCIs on other pages.</span>}
    <div className="csci-overview-graph" aria-label="CSCI interface diagram">
      <ProjectDiagram key={groups.map(group=>group.key).join('|')} rows={model.rows} nodeLabels={model.labels} autoCategories={model.categories} storageKey={`${storageKey || 'diagram'}:csci-overview:${groups[0]?.key || 'empty'}`} cleanOnceKey="initial-csci-overview-v1" layoutOnly onInspectElement={element=>{if(element.type==='node' && element.id.startsWith('n:')) choose(element.id.slice(2));}}/>
    </div>
  </>;
}
