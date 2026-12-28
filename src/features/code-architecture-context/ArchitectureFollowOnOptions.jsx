import React from 'react';

export default function ArchitectureFollowOnOptions({ value, onChange, fromSavedArchitecture = false }) {
  const toggle = key => event => onChange({ ...value, [key]: event.target.checked });
  const system = Boolean(value.system || value.engineeringArtifacts);
  return <fieldset className="rounded-lg border px-3 py-2 text-sm">
    <legend className="px-1 font-semibold">{fromSavedArchitecture ? 'Stages to run' : 'Generate after architecture analysis'}</legend>
    <div className="flex flex-wrap gap-x-5 gap-y-2">
      <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(value.safety)} onChange={toggle('safety')} />Hazard Analysis</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(value.software || system)} disabled={system} onChange={toggle('software')} />Software Requirements</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={system} disabled={Boolean(value.engineeringArtifacts)} onChange={toggle('system')} />System Requirements</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(value.engineeringArtifacts)} onChange={toggle('engineeringArtifacts')} />Systems Engineering Artifacts</label>
    </div>
    <p className="mt-2 text-xs text-slate-600">Hazard Analysis prompts for scenarios and runs Scenario-first STPA across all generated CSCIs. System Requirements uses the newly generated Software Requirements.</p>
    {value.engineeringArtifacts && <p className="mt-1 text-xs text-slate-600">Create a Design Management project with the saved system and software requirements and the architecture for all CSCIs.</p>}
  </fieldset>;
}
