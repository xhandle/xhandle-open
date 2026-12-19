import {expandSemantic} from './semanticStpa';
import {scenarioVersion,scenarioGuides} from './scenarioStpaGuides';
import React, {useMemo,useState} from 'react';
import {prepareCitationEdits,inspectCitations} from './scenarioStpaCitations';
import {contractPlan} from './scenarioStpaContract';
import {readJson} from './scenarioStpaEvidence';
import {parseScenarioRecords} from './scenarioStpaRecords';
import {checkpointKey,readCheckpoint,clearCheckpoint} from './scenarioStpaCheckpoint';
import {SCENARIO_STPA} from './codeArchitectureHazardTypes';

export default function ScenarioStpaRecovery(props) {
  const key = checkpointKey(props.projectId,props.repoId,props.contextId);
  return <RecoverySlot key={key} storageKey={key} {...props}/>;
}

function RecoverySlot({storageKey,recovery,...props}) {
  const [saved,setSaved] = useState(()=>readCheckpoint(storageKey));
  const [restore,setRestore] = useState(false);
  if (!recovery && !saved) return null;
  const active = recovery || saved;
  if (active.semanticPlan && scenarioVersion(active)===6) {
    const retry=!active.retry;
    const next=active.index+1;
    return <div className="mx-3 flex flex-wrap items-center gap-3 p-2 text-sm">
      <span>STPA paused at request {retry ? next : next+1} of {active.total}. Validated responses can be reused. The saved analysis is unchanged.</span>
      <button type="button" className="rounded border px-2 py-1" disabled={props.disabled}
        onClick={()=>props.onRunAnalysis(SCENARIO_STPA,{scenarioRecovery:{...active,regenerateLast:retry}})}>
        Resume automatic recovery
      </button>
      {saved && !recovery && <button type="button" className="underline" onClick={()=>{
        clearCheckpoint(storageKey,saved.scope);
        setSaved(readCheckpoint(storageKey));
      }}>Remove tab copy</button>}
    </div>;
  }
  if (!recovery && !restore) return <div className="mx-3 flex flex-wrap items-center gap-3 p-2 text-sm">
    <span>Incomplete response saved in this tab · request {saved.index+1} of {saved.total}</span>
    <button type="button" className="rounded border px-2 py-1" onClick={()=>setRestore(true)}>Restore for local review</button>
    <button type="button" className="underline" onClick={()=>{
      clearCheckpoint(storageKey,saved.scope);
      setSaved(readCheckpoint(storageKey));
    }}>Remove tab copy</button>
  </div>;
  return <RecoveryEditor key={active.scope+'-'+active.index} {...props}
    storageKey={storageKey} recovery={active} restored={!recovery}/>;
}

function RecoveryEditor({recovery,onRunAnalysis,disabled,storageKey,restored}) {
  const [text,setText] = useState(recovery.responses[recovery.index]);
  const [beforeEdit,setBeforeEdit] = useState(null);
  const [notice,setNotice] = useState('');
  const version = scenarioVersion(recovery);
  const visibleIds = recovery.selections?.[recovery.index]?.ids;
  const local = useMemo(()=>{
    if (!visibleIds?.length) return {valid:false,message:'Original evidence selection unavailable.'};
    try {
      const parsed = parseScenarioRecords(text,new Set(visibleIds),version,recovery.governed,!!recovery.semanticPlan);
      return {valid:true,findings:parsed.findings.length};
    } catch (error) {
      return {valid:false,message:error.message,coverage:error.coverage};
    }
  },[text,visibleIds,version,recovery.governed,recovery.semanticPlan]);
  const coverage = local?.coverage;
  const check = useMemo(() => {
    if (!recovery.citationIssues) return null;
    try {
      const input = recovery.semanticPlan ? expandSemantic(readJson(text)).expanded : readJson(text);
      const {contract:data,linkIssues} = contractPlan(input,version,recovery.governed);
      const visible = new Set(recovery.selections[recovery.index].ids);
      return {data:input,issues:[...linkIssues.map(message=>({message})),...inspectCitations(data,visible)]};
    } catch { return null; }
  },[recovery,text,version]);
  const responses = recovery.responses.slice();
  responses[recovery.index] = text;
  const remaining = recovery.total - responses.length - (recovery.pending?.length || 0);
  const saveCopy = () => {
    try {
      sessionStorage.setItem(storageKey,JSON.stringify({...recovery,key:storageKey,responses,
        originals:recovery.originals || recovery.responses}));
      setNotice('Incomplete copy saved in this tab. Save again after further edits.');
    } catch {
      setNotice('Tab storage unavailable or full. Download the response before leaving.');
    }
  };
  const download = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], {type:'text/plain;charset=utf-8'}));
    link.download = 'stpa-unvalidated-scenario-' + (recovery.index+1) + '.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),1000);
  };
  const focusLine = event => {
    if (!recovery.lineNumber) return;
    const field = event.currentTarget;
    const lines = text.split('\n');
    const start = lines.slice(0,recovery.lineNumber-1).reduce((n,line) => n + line.length + 1,0);
    field.setSelectionRange(start,start+(lines[recovery.lineNumber-1]?.length || 0));
    field.scrollTop = Math.max(0,(recovery.lineNumber-3)*20);
  };
  return <details open={restored || !!recovery.coverage || !!recovery.retry} className="mx-3 mb-2 max-h-80 shrink-0 overflow-auto rounded border border-amber-500/50 p-3 text-sm">
    <summary className="cursor-pointer font-medium">Review and correct model output · {recovery.split ? 'request' : 'scenario'} {recovery.index+1} of {recovery.total}</summary>
    {recovery.retry && <p className="my-2">The next request stopped. The last completed response is shown below. Continue to reuse the {responses.length} completed requests after local validation.</p>}
    <p className="my-2">Unvalidated work is separate from saved findings. Keep a copy before leaving or reloading.</p>
    {local && <div role="status" className="my-2 rounded border p-2">
      {local.valid ? <p>Local checks passed for {local.findings} findings. Review the content before saving.</p> :
        coverage ? <>
          <strong>Incomplete · {coverage.covered} of {coverage.required} required combinations present · {coverage.findings} findings received</strong>
          <ul className="mt-1 max-h-32 list-disc overflow-auto pl-5">
            {coverage.missing.map(item=><li key={item.path}><code>{item.path}</code> · {item.actionId} · missing entry</li>)}
          </ul>
        </> : <p>{local.message}</p>}
    </div>}
    {version === 6 ? <p>Check all seven entries per action ({Object.keys(scenarioGuides).join(', ')}). Each needs applicable, rationale and findings. Include at least one finding when applicable. Otherwise explain why and use an empty findings array.{recovery.governed && ' Use true or false for applicability. Each finding requires a specific significance, significanceBasis and verificationType.'}</p> :
    /^\s*(?:```(?:json|text|plaintext)?\s*)?\{/i.test(text) ? <p>Each action needs NP, P and T findings. Include D findings when duration applies, otherwise use an empty D array. For older flat records use OS-01 for scenario.id and check durationApplicable. Check hazardIds and sourceRowIds. Corrections are validated locally.</p> :
    <code className="block text-xs">GROUP|ID|controller|target|action|SD or UCA|basis|sources or -|yes or no|rationale</code>}
    {check && <div className="my-2 rounded border border-amber-500/40 p-2">
      <strong>Relationship IDs belong to the selected evidence. File line numbers are separate.</strong>
      {check.issues.length ? <ul className="my-2 max-h-36 list-disc overflow-auto pl-5">
        {check.issues.map(({message,proposal},i)=><li key={i}>{message} {proposal}</li>)}
      </ul> : <p>Source IDs and duration conflicts checked. Validate the full draft before saving.</p>}
      {check.issues.some(issue=>issue.replacement) &&
        <button type="button" className="rounded border px-2 py-1" onClick={()=>{
          setBeforeEdit(text);
          setText(prepareCitationEdits(check.data,check.issues,version));
        }}>Apply proposed source edits for review</button>}
      {beforeEdit!==null && <button type="button" className="ml-2 rounded border px-2 py-1"
        onClick={()=>{setText(beforeEdit);setBeforeEdit(null);}}>Restore text before source edits</button>}
      {recovery.evidenceRows && <details className="mt-2">
        <summary className="cursor-pointer">Inspect {recovery.evidenceRows.length} selected relationships</summary>
        <div className="max-h-40 overflow-auto">{recovery.evidenceRows.map(([id,from,action,to])=>
          <p key={id}><b>{id}</b> {from} → {action} → {to}</p>)}</div>
      </details>}
    </div>}
    <textarea aria-label="Scenario response" spellCheck={false} wrap="off" onFocus={focusLine}
      className="my-2 h-32 w-full rounded border bg-white p-2 font-mono text-xs leading-5 text-slate-900"
      value={text} onChange={event=>setText(event.target.value)} />
    <button type="button" className="mr-2 rounded border px-3 py-2" disabled={!text} onClick={download}>
      Download unvalidated response
    </button>
    {storageKey && recovery.scope && <button type="button" className="mr-2 rounded border px-3 py-2"
      onClick={saveCopy}>Save incomplete copy in this tab</button>}
    {notice && <p role="status">{notice}</p>}
    {version === 6 && !recovery.retry && recovery.index===responses.length-1 && !local?.valid &&
      <button type="button" className="mr-2 rounded border px-3 py-2" disabled={disabled}
        onClick={()=>onRunAnalysis(SCENARIO_STPA,{scenarioRecovery:{...recovery,regenerateLast:true}})}>
        Regenerate failed request and continue ({remaining+1} paid requests possible)
      </button>}
    <button type="button" className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-50"
      disabled={disabled || !text.trim() || local?.valid===false}
      onClick={()=>onRunAnalysis(SCENARIO_STPA,{scenarioRecovery:{...recovery,responses}})}>
      {remaining ? (recovery.split ? 'Validate and continue remaining requests (' : 'Validate and generate remaining scenarios (') + remaining + ')' : 'Validate and save locally without AI'}
    </button>
    {remaining>0 && <p className="mt-2">Editing runs local checks only. Continuing sends {remaining} more {remaining===1?'request':'requests'} to the provider and may incur charges.</p>}
  </details>;
}
