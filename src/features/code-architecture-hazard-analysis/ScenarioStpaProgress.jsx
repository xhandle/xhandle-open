import React from 'react';

export default function ScenarioStpaProgress({progress}) {
  const history = progress?.scenarioStages || [];
  return (
    <section aria-label="Scenario-first STPA activity" className="m-3 max-h-64 shrink-0 overflow-auto rounded-lg border border-slate-400/40 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="h-2 w-2 animate-pulse rounded-full bg-sky-500" aria-hidden="true" />
        <strong>Scenario-first STPA</strong>
        <span className="rounded bg-sky-500/10 px-2 py-1 text-xs">{progress?.statusLabel || 'xHandle'}</span>
      </div>
      <p className="mt-2 font-medium" role="status">{progress?.message || 'Preparing analysis'}</p>
      {progress?.progressLabel && <p className="mt-1 text-xs tabular-nums">{progress.progressLabel}</p>}
      {history.length > 1 && <details className="mt-3 border-t border-slate-400/30 pt-2">
        <summary className="cursor-pointer text-xs font-medium">Activity history</summary>
        <ol className="mt-2 space-y-1 text-xs">
          {history.map(({tool,task},i) => <li key={i}><strong>{tool}</strong> · {task}</li>)}
        </ol>
      </details>}
    </section>
  );
}
