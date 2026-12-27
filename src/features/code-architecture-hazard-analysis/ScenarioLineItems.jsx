import {sheetReadOptions} from './hazardSheetProjection';
import HazardDiagramCell from './HazardDiagramCell';
import React, {useEffect, useMemo, useState} from 'react';
import {resolveCodeArchitectureHazardRun} from './codeArchitectureHazardStore';
import {filterCodeArchitectureHazardRowsByContext} from './codeArchitectureHazardGrouping';

const sourceFields = ['Function (From)','Control Action','Function (To)'];
const headings = ['Scenario ID','Finding ID','Finding','Safety Significance','Guide Phrase','Record',...sourceFields,'Status','Operational Scenario'];
const recordIndex = headings.indexOf('Record');
const statusIndex = headings.indexOf('Status');

// Keep the saved Summary row as the identity of a finding. Record numbers
// refer to the original sheet including its header, even after filtering.
export function lineItemResults(sheets, contextId) {
  const sources = sheets?.['Functional Decomposition'];
  const summary = sheets?.Summary;
  if (!sources?.length || !summary?.length) throw Error('This analysis has no saved source inventory.');
  const fields = sourceFields.map(name=>sources[0].indexOf(name));
  const coverage = sources[0].indexOf('Finding coverage');
  const columns = new Map(summary[0].map((name,i)=>[name,i]));
  const refs = columns.get('Source Records (Header = 1)');
  if (fields.includes(-1) || refs == null || !columns.has('UCA / SD ID')) throw Error('The saved source mapping is unavailable.');
  const findings = filterCodeArchitectureHazardRowsByContext(summary[0],summary.slice(1).map(row=>({row})),contextId);
  const cited = new Set();
  const counts = new Map();
  let unlinked = 0;
  const rows = findings.map(({row})=>{
    const read = name=>String(row[columns.get(name)] ?? '').trim();
    const value = String(row[refs] ?? '').trim();
    const records = !value || /^(not evidenced|not applicable|n\/a)$/i.test(value) ? [] : value.split(/\s*;\s*/);
    const id = read('UCA / SD ID');
    if (!id || records.some(token=>!/^\d+$/.test(token) || Number(token)<2 || Number(token)>sources.length)) {
      throw Error('The saved finding references an invalid source record or has no ID.');
    }
    for (const token of records) cited.add(Number(token));
    if (!records.length) unlinked++;
    const label = read('Operational Scenario');
    const scenario = read('Scenario ID') || label || read('Operational Context ID');
    if (scenario) counts.set(scenario,(counts.get(scenario) || 0)+1);
    const names = records.length
      ? fields.map(i=>records.map(token=>String(sources[Number(token)-1][i] ?? '')).join('\n'))
      : sourceFields.map(read);
    return [scenario,id,read('Unsafe Control Action'),read('Safety Significance') || read('Safety Classification') || 'No prior decision',read('Guide Phrase'),records.join('; '),...names,
      records.length?'Cited':'No source',label];
  });
  // Preserve coverage without creating findings for uncited relationships.
  for (let i=1;i<sources.length;i++) {
    if (!cited.has(i+1)) rows.push(['','','','','',String(i+1),...fields.map(j=>String(sources[i][j] ?? '')),
      sources[i][coverage] === 'Not supplied' ? 'Not supplied' : 'No finding citation','']);
  }
  return {rows,eligible:sources.length-1,cited:cited.size,unlinked,findings:findings.length,counts,split:columns.has('Scenario Part')};
}

const safeCell = value => /^\s*[=+@-]/.test(value) ? "'"+value : value;

const pageSize=200;
function PageControls({page,total,onChange}) {
  if (total<=pageSize) return null;
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" className="rounded border px-2 py-1 disabled:opacity-50" disabled={!page}
      onClick={()=>onChange(page-1)}>Previous page</button>
    <span>{page*pageSize+1}–{Math.min(total,(page+1)*pageSize)} of {total}</span>
    <button type="button" className="rounded border px-2 py-1 disabled:opacity-50" disabled={(page+1)*pageSize>=total}
      onClick={()=>onChange(page+1)}>Next page</button>
  </div>;
}

function GuideDecisions({sheet,contextId,onExport}) {
  const [open,setOpen] = useState(false);
  const [page,setPage] = useState(0);
  if (!sheet?.length) return null;
  const [headers,...entries] = sheet;
  const applicable=headers.indexOf('Applicable');
  const rows = filterCodeArchitectureHazardRowsByContext(headers,entries.map(row=>({row})),contextId).map(({row})=>
    row[applicable]==='Needs Review' ? row.map((value,i)=>i===applicable?'No prior decision':value) : row);
  return <details className="shrink-0 overflow-auto rounded border p-2" style={{maxHeight:'45%'}}
    onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">Guide phrase decisions by control action ({rows.length})</summary>
    {open && <>
      <button type="button" className="my-2 rounded border px-3 py-1" disabled={!rows.length}
        onClick={()=>onExport([headers,...rows.map(row=>row.map(safeCell))],'scenario_guide_decisions')}>Export guide decisions</button>
      <PageControls page={page} total={rows.length} onChange={setPage}/>
      <table aria-label="Guide phrase decisions"  className="w-full min-w-[860px] text-left text-xs">
        <thead><tr>{headers.map(name=><th key={name} className="p-2">{name}</th>)}</tr></thead>
        <tbody>{rows.slice(page*pageSize,(page+1)*pageSize).map((row,i)=><tr key={i} className="border-t align-top">
          {row.map((value,j)=><td key={headers[j]} className="break-words p-2">{value || '—'}</td>)}
        </tr>)}</tbody>
      </table>
    </>}
  </details>;
}

function LineItemTable({result,onExport,decisions,contextId,sources,onOpenArchitectureTarget,functionalTraceIds}) {
  const [search,setSearch] = useState('');
  const [status,setStatus] = useState('');
  const [page,setPage] = useState(0);
  const scroll=React.useRef(null);
  const {rows,eligible,cited,unlinked,findings,counts} = result;
  const renderCell = (row,i)=>{
    if (!sourceFields.includes(headings[i]) || !row[recordIndex]) return row[i] || '—';
    const records = row[recordIndex].split('; ');
    return records.map(record=>{
      const read = name=>String(sources[Number(record)-1][columns.get(name)] ?? '').trim();
      const value = read(headings[i]);
      return <div key={record} className="mb-1">
        {records.length>1 && <span className="text-xs opacity-70">#{record} </span>}
        {value ? <HazardDiagramCell header={headings[i]} value={value} read={read}
          onOpenArchitectureTarget={onOpenArchitectureTarget} functionalTraceIds={functionalTraceIds}/> : '—'}
      </div>;
    });
  };
  const columns=useMemo(()=>new Map(sources[0].map((name,index)=>[name,index])),[sources]);
  const query = search.trim().toLowerCase();
  const visible = useMemo(()=>rows.filter(row=>(!status || row[statusIndex]===status) &&
    (!query || row.some(value=>value.toLowerCase().includes(query)))),[rows,status,query]);
  const exportItems = () => onExport([headings,...visible.map(row=>row.map(safeCell))], 'scenario_line_items');
  return <section aria-label="Scenario line items" className="flex min-h-0 flex-1 flex-col gap-2 text-sm">
    {result.split && <p className="text-xs">Large scenarios were analyzed in parts.</p>}
    <GuideDecisions sheet={decisions} contextId={contextId} onExport={onExport}/>
    {eligible>0 && <div className="flex items-center gap-3">
      <strong>Source citation coverage · {(100*cited/eligible).toFixed(1)}%</strong>
      <progress className="min-w-0 flex-1" aria-label="Source citation coverage" value={cited} max={eligible}/>
    </div>}
    <p><strong>{findings} findings</strong> · {eligible} eligible line items · {cited} cited · {eligible-cited} uncited
      {unlinked > 0 && ' · '+unlinked+' findings without a source'}</p>
    {counts.size>0 && <div aria-label="Findings by scenario" className="flex flex-wrap gap-2 text-xs">
      {[...counts].map(([scenario,count])=><span key={scenario} className="rounded border px-2 py-1">{scenario} · {count}</span>)}
    </div>}
    <div className="flex flex-wrap items-center gap-2">
      <input aria-label="Search line items" value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}}
        placeholder="Search line items" className="rounded border px-2 py-1" />
      <select aria-label="Line item status" value={status} onChange={event=>{setStatus(event.target.value);setPage(0);}} className="rounded border px-2 py-1">
        <option value="">All statuses</option><option>Cited</option><option>No source</option><option>No finding citation</option><option>Not supplied</option>
      </select>
      <PageControls page={page} total={visible.length} onChange={next=>{setPage(next);scroll.current.scrollTop=0;}}/>
      <span role="status">{visible.length} of {rows.length} rows</span>
      <button type="button" className="ml-auto rounded border px-3 py-1" disabled={!visible.length} onClick={exportItems}>Export matching line items</button>
    </div>
    <div ref={scroll} className="min-h-0 flex-1 overflow-auto rounded border">
      <table aria-label="Source line item results" className="w-full min-w-[1830px] table-fixed text-left">
        <thead className="sticky top-0 bg-slate-100 text-xs text-slate-700"><tr>
          {headings.map((name,i)=><th key={name} className={'p-2 '+(i===2?'w-72':i<2 || i===recordIndex || i===statusIndex?'w-24':'')}>{name}</th>)}
        </tr></thead>
        <tbody>{visible.slice(page*pageSize,(page+1)*pageSize).map(row=><tr key={JSON.stringify([row[0],row[1],row[recordIndex]])} className="border-t align-top">
          {row.map((value,i)=><td key={headings[i]} className="break-words p-2">{renderCell(row,i)}</td>)}
        </tr>)}</tbody>
      </table>
      {!visible.length && <p className="p-3">No line items match this selection.</p>}
    </div>
  </section>;
}

export default function ScenarioLineItems({run,contextId,onExport,onOpenArchitectureTarget,functionalTraceIds}) {
  const [loaded,setLoaded] = useState(null);
  const direct = run.generatedSheets?.['Functional Decomposition'] && run.generatedSheets?.Summary;
  useEffect(()=>{
    if (direct) return;
    const controller = new AbortController();
    resolveCodeArchitectureHazardRun(run,{...sheetReadOptions(run),signal:controller.signal}).then(full=>{
      if (!controller.signal.aborted) setLoaded({run,sheets:full.generatedSheets});
    }).catch(error=>{
      if (!controller.signal.aborted) setLoaded({run,error:error.message});
    });
    return ()=>controller.abort();
  },[run,direct]);
  const current = loaded?.run===run ? loaded : null;
  const sheets = direct ? run.generatedSheets : current?.sheets;
  const result = useMemo(()=>{
    if (!sheets) return null;
    try { return lineItemResults(sheets,contextId); }
    catch(error) { return {error:error.message}; }
  },[sheets,contextId]);
  const error = current?.error || result?.error;
  if (error) return <p role="alert">{error}</p>;
  if (!result) return <p role="status">Loading source coverage…</p>;
  return <LineItemTable key={contextId} result={result} onExport={onExport} contextId={contextId} decisions={sheets['Guide Phrase Decisions']}
    sources={sheets['Functional Decomposition']} onOpenArchitectureTarget={onOpenArchitectureTarget} functionalTraceIds={functionalTraceIds}/>;
}
