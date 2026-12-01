import React, {useState} from 'react';
import CodeArchitectureHazardSummaryTable from './CodeArchitectureHazardSummaryTable';
import HazardFailureDetails from './HazardFailureDetails';

export default function HazardRunRecoveryNotice({run,onExport,onRetrySave,isRunning=false}) {
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const pendingSave=['saving','slow','retrying'].includes(run?.finalSaveStatus);
  const attempt=run?.pendingAttempt || (run?.runState==='incomplete'?run:null);
  // Older checkpoints claimed interruption before any provider work occurred.
  // Keep them resumable without treating that manufactured message as a failure.
  const legacyCheckpointMessage='This analysis was interrupted. Continue to reuse saved assessments with matching inputs.';
  const hasFailure=Boolean((attempt?.failureMessage && attempt.failureMessage!==legacyCheckpointMessage) || attempt?.failedAssessments?.length);
  const showRecovery=Boolean(attempt && !isRunning);
  if(!showRecovery && !run?.finalSavePending)return null;
  const warning=Boolean((showRecovery && hasFailure) || run?.finalSavePending);
  return <div role={warning ? 'alert' : 'status'} className={`m-3 rounded border p-3 text-sm ${warning ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`}>
    {showRecovery && <>
      <p>{hasFailure ? 'Analysis incomplete:' : 'Saved analysis is unfinished:'} {attempt.validatedAssessments || 0} of {attempt.totalAssessments || 0} assessments validated. Use Continue hazard analysis to resume saved work.</p>
      {run.pendingAttempt && <p>The previous completed analysis remains in the main table. The incomplete attempt is separate.</p>}
      {hasFailure && <HazardFailureDetails run={run} attempt={attempt} partial={Boolean(run.pendingAttempt)} />}
      <button type="button" onClick={()=>onExport(attempt.generatedSheets?.Summary,`${run.repoName || 'analysis'}-incomplete`)}>Export validated partial results</button>
      {run.pendingAttempt && <details><summary>Inspect validated partial results</summary>
        <div className="h-96 overflow-auto"><CodeArchitectureHazardSummaryTable summarySheet={attempt.generatedSheets?.Summary} hazardMethod={attempt.hazardMethod} storageKey={`hazard-recovery:${attempt.id}`} readOnly /></div>
      </details>}
    </>}
    {run.finalSavePending && <>
      <p>{pendingSave ? (run.finalSaveStatus==='retrying' ? 'Retrying save automatically. Results remain available; export them before reloading.' : run.finalSaveStatus==='slow' ? 'Saving is taking longer than usual. Results remain available; export them before reloading.' : 'Saving results. Keep this page open until saving finishes.') : 'Saving failed. Recovered results are in memory; export them before reloading.'}</p>
      {!pendingSave && run.saveFailureMessage && <p>Save error: {run.saveFailureMessage}</p>}
      {!showRecovery && <button type="button" onClick={()=>onExport((attempt || run).generatedSheets?.Summary,run.repoName)}>Export recovered results</button>}
      <button type="button" disabled={saving || pendingSave || isRunning || !onRetrySave} onClick={async()=>{
        setSaving(true);setError('');
        try{await onRetrySave(run);}catch(err){setError(err.message || 'Saving failed.');}finally{setSaving(false);}
      }}>{saving?'Saving…':'Retry save'}</button>
      {error && <p>{error}</p>}
    </>}
  </div>;
}
