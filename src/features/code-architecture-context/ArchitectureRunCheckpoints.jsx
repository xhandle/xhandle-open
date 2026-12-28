import React from 'react';
import { Check } from 'lucide-react';
import { FOLLOW_ON_STAGE } from './architectureFollowOnStages';

const checkpoint = {
  complete: { label: 'Completed', dot: 'border-emerald-700 bg-emerald-700 text-white' },
  running: { label: 'In progress', dot: 'border-blue-700 bg-blue-700' },
  pending: { label: 'Pending', dot: 'border-slate-400 bg-white' },
  error: { label: 'Failed', dot: 'border-red-700 bg-red-700' },
  canceled: { label: 'Stopped', dot: 'border-amber-600 bg-amber-600' },
};

export default function ArchitectureRunCheckpoints({ stages, completedStages, state }) {
  return <ol aria-label="Analysis stages" className="flex list-none px-0 py-1">
    {stages.map((stage, index) => {
      const phase = index < completedStages ? 'complete' : index === completedStages && state !== 'complete' ? state : 'pending';
      const { label, dot } = checkpoint[phase];
      return <li key={stage} aria-current={phase === 'running' ? 'step' : undefined}
        className="relative flex min-w-0 flex-1 flex-col items-center gap-1.5 px-1 text-center">
        {index < stages.length - 1 && <span aria-hidden="true"
          className={`absolute left-1/2 top-2 h-px w-full ${index + 1 < completedStages ? 'bg-emerald-600' : 'bg-slate-300'}`} />}
        <span aria-hidden="true" className={`relative flex h-4 w-4 items-center justify-center rounded-full border ${dot}`}>
          {phase === 'complete' && <Check size={11} strokeWidth={3} />}
          {phase === 'running' && <span className="absolute -inset-1 rounded-full border-2 border-blue-500 motion-safe:animate-ping" />}
        </span>
        <span className={`break-words text-[11px] leading-tight sm:text-xs ${phase === 'running' ? 'font-semibold text-blue-800' : 'text-slate-700'}`}>
          {stage === FOLLOW_ON_STAGE.safety ? 'Hazard Analysis' : stage}<span className="sr-only"> ({label})</span>
        </span>
      </li>;
    })}
  </ol>;
}
