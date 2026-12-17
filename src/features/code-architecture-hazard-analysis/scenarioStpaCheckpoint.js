// User-requested, per-tab recovery only. This never enters the published run
// store. The runner still checks the full input fingerprint before continuing.
export function checkpointKey(projectId,repoId,contextId) {
  if (!projectId || !repoId) return null;
  return 'xhandle.scenario.incomplete.'+JSON.stringify([projectId,repoId,contextId || 'all']);
}

export function readCheckpoint(key) {
  if (!key) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved?.key !== key || !saved.scope || !Number.isInteger(saved.total) ||
      !Number.isInteger(saved.index) || saved.index<0 || !Array.isArray(saved.responses) ||
      saved.index>=saved.responses.length || saved.responses.length>saved.total ||
      !saved.responses.every((text,i)=>typeof text==='string' && Array.isArray(saved.selections?.[i]?.ids))) return null;
    return saved;
  } catch { return null; }
}

export function clearCheckpoint(key,scope) {
  if (key && readCheckpoint(key)?.scope===scope) {
    try { sessionStorage.removeItem(key); } catch { /* Tab storage can be unavailable. */ }
  }
}
