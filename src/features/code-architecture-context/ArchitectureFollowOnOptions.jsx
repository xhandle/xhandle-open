import React from 'react';

export default function ArchitectureFollowOnOptions({ value, onChange }) {
  const toggle = key => event => onChange({ ...value, [key]: event.target.checked });
  return <fieldset className="rounded-lg border px-3 py-2 text-sm">
    <legend className="px-1 font-semibold">Generate after architecture analysis</legend>
    <div className="flex flex-wrap gap-x-5 gap-y-2">
      <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(value.safety)} onChange={toggle('safety')} />Hazard Analysis</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(value.software || value.system)} disabled={Boolean(value.system)} onChange={toggle('software')} />Software Requirements</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(value.system)} onChange={toggle('system')} />System Requirements</label>
    </div>
    <p className="mt-2 text-xs text-slate-600">Hazard Analysis prompts for scenarios and runs Scenario-first STPA across all generated CSCIs. System Requirements uses the newly generated Software Requirements.</p>
  </fieldset>;
}
