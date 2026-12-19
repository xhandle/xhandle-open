import React from 'react';

export const duration = ms => [Math.floor(ms/3600000), Math.floor(ms/60000)%60, Math.floor(ms/1000)%60]
  .map(n => String(n).padStart(2,'0')).join(':');

const standardStages = ['Preparation', 'Source extraction', 'Classification', 'Functional processing',
  'Saving baseline', 'Semantic generation', 'Validation'];

export default function StageProgress({ stats }) {
  const stages = stats.fresh
    ? ['Preparation','Source extraction','Module analysis','Global architecture','Interaction discovery','Source review',
      'Capability review','Interface resolution','Interface critique','Global catalog','Consolidation','Architecture critique','Validation']
    : stats.modular
    ? ['Preparation','Source extraction','Module analysis','Global architecture','Interaction discovery','Architecture critique','Validation']
    : stats.coverageMode
    ? ['Preparation', 'Source extraction', 'Global architecture', 'Responsibility generation', 'Interaction discovery',
      'Coverage validation', 'Targeted recovery', ...(stats.reviewed ? ['Global review','Hazard screening'] : []), 'Validation']
    : stats.direct
    ? ['Preparation', 'Source extraction', 'Responsibility catalog', 'Interaction selection', 'Validation']
    : standardStages;
  const active = stages.indexOf(stats.phase);
  return <ol aria-label="Analysis stages" className="divide-y divide-slate-700">
    {stages.map((name, i) => {
      const skipped = !stats.direct && stats.reuse && i > 0 && i < 5;
      const state = skipped ? 'Skipped' : i > active ? 'Pending' : i < active ? 'Complete' : stats.outcome || 'Running';
      const current = state === 'Running';
      const detail = stats.details[name];
      return <li key={name} className="py-2" aria-current={current ? 'step' : undefined}>
        <div className="flex items-center gap-3">
          <span className={current ? 'text-teal-300 font-semibold' : ''}>{i + 1}. {name}</span>
          <span className="ml-auto text-sm">{state}</span>
          <span className="font-mono w-20 text-right">{stats.phases[name] == null ? '—' : duration(stats.phases[name])}</span>
        </div>
        {detail && <div className="flex gap-3 items-center mt-1 text-xs text-slate-300">
          <progress aria-label={name} value={detail.completed} max={detail.total} className="accent-teal-400"/>
          {detail.completed} of {detail.total} {detail.unit} · {Math.floor(100 * detail.completed / detail.total)}%
        </div>}
      </li>;
    })}
  </ol>;
}
