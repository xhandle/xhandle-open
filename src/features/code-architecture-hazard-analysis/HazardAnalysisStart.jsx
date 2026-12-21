import React, {useEffect, useRef, useState} from 'react';
import {Sparkles} from 'lucide-react';
import {SCENARIO_STPA} from './codeArchitectureHazardTypes';
import {ProjectTabToolbarButton} from '../../components/ProjectTabSideToolbar';

// Keep large architecture bodies out of memory until Run is clicked. The
// scope panel stays mounted while the table switches between paging strategies.
export function useEntireProjectStart(props) {
  const {hazardScope:scope, projectId, selectedOperationalContextId='all', onRunAnalysis} = props;
  const [pending,setPending] = useState(null);
  const intent = useRef(null);
  const available = scope?.mode === 'entire' && !scope.error && !scope.invalid &&
    !props.startBlocked && !props.reviewMode && !props.isRunning && !!onRunAnalysis;
  const canPrepare = available && scope.awaitingSelection && !scope.loading && (scope.groups.length > 0 || scope.sources?.some(source => source.rowCount > 0));
  const cancel = () => {
    intent.current = null;
    setPending(null);
  };
  useEffect(() => {
    if (!pending || intent.current !== pending) return;
    if (!available || pending.method !== props.method || pending.projectId !== projectId || pending.scopeId !== scope.id ||
        pending.contextId !== selectedOperationalContextId || pending.contexts !== props.operationalContexts ||
        pending.organization !== props.organizationContext || props.latestRun?.runState === 'reviewing') {
      cancel();
      return;
    }
    if (scope.awaitingSelection || scope.loading) return;
    cancel();
    if (!scope.blocked && !props.analysisBlocked && scope.rows.length) onRunAnalysis(pending.method || SCENARIO_STPA);
  });
  const prepare = () => {
    if (!canPrepare || intent.current) return;
    const next = {method:props.method, projectId, scopeId:scope.id, contextId:selectedOperationalContextId,
      contexts:props.operationalContexts, organization:props.organizationContext};
    intent.current = next;
    setPending(next);
    if(scope.prepareEntire)scope.prepareEntire();
    else scope.change('entire', []);
  };
  return {prepare:canPrepare ? prepare : null, pending:!!pending, cancel};
}

export default function HazardAnalysisStart({start, onRunAnalysis, collapsed, disabled, blocked}) {
  const notice = 'Run hazard analysis. Sends the selected scope to the configured AI provider. Large runs may use multiple paid requests.';
  return <>
    <ProjectTabToolbarButton icon={<Sparkles size={17}/>} label="Run hazard analysis" title={notice}
      collapsed={collapsed} tone="primary"
      disabled={disabled || !onRunAnalysis || start?.pending || (blocked && !start?.prepare)}
      onClick={start?.prepare || (() => onRunAnalysis(SCENARIO_STPA))} />
    {start?.pending
      ? <div role="status" className="text-xs">Preparing entire project…
          <button type="button" className="underline" onClick={start.cancel}>Cancel start</button>
        </div>
      : !collapsed && <p className="text-xs text-slate-600">{notice}</p>}
  </>;
}
