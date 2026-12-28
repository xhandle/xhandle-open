import '../../scenario-catalog/sourceSelectionTable.css';
import React, { useEffect, useMemo, useState } from 'react';
import { BACKUP_DATA_CHANGED_EVENT } from '../../../lib/localBackupEvents';
import { XHANDLE_IDB_NAME, XHANDLE_IDB_CBA_STORE } from '../../code-architecture-assurance/codeArchitectureStorage';
import { INDEX_DIRTY_PREFIX } from '../../workspace-graph/workspaceGraphFreshness';
import { CODE_PROJECTS_KEY, readCodeCsciCatalog, resolveCodeCsciSource } from './codeCsciSources';
import { requestArtifactWorker } from './requestArtifactWorker';
export default function CodeCsciPicker({ source, value, onChange }) {
  const [state, setState] = useState({}), [query, setQuery] = useState(''), [page, setPage] = useState(0), [retry, setRetry] = useState(0);
  const { projectId, repoId } = source;
  const identity = JSON.stringify([projectId, repoId]);
  useEffect(() => {
    let controller, keys;
    const load = async () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller, source = { projectId, repoId };
      setState({ identity });
      const onProgress = ({ stage, progressLabel }) => {
        if (!signal.aborted) setState({ identity, progress: [stage, progressLabel].filter(Boolean).join(' · ') });
      };
      try {
        let groups;
        if (typeof Worker === 'undefined') groups = await readCodeCsciCatalog(source, localStorage, { signal, onProgress });
        else {
          keys = resolveCodeCsciSource(source).keys;
          groups = await requestArtifactWorker('csci-catalog', { keys }, { signal, onProgress });
        }
        if (!signal.aborted) setState({ identity, groups });
      } catch (error) {
        if (!signal.aborted) setState({ identity, error: error.message });
      }
    };
    const changed = ({ detail }) => {
      if (detail?.db === XHANDLE_IDB_NAME && detail.stores?.includes(XHANDLE_IDB_CBA_STORE) &&
          (!detail.architectureSourceKey || !keys || keys.includes(detail.architectureSourceKey))) load();
    };
    const storageChanged = ({ key }) => {
      if (key === CODE_PROJECTS_KEY || key === null || key === INDEX_DIRTY_PREFIX + 'codeArchitecture') load();
    };
    load();
    window.addEventListener(BACKUP_DATA_CHANGED_EVENT, changed);
    window.addEventListener('storage', storageChanged);
    window.addEventListener('focus', load);
    return () => {
      controller.abort();
      window.removeEventListener(BACKUP_DATA_CHANGED_EVENT, changed);
      window.removeEventListener('storage', storageChanged);
      window.removeEventListener('focus', load);
    };
  }, [identity, projectId, repoId, retry]);
  const { groups, error, progress } = state.identity === identity ? state : {};
  useEffect(() => {
    if (value === undefined && groups?.length) onChange(groups.map(group => group.key));
  }, [groups, onChange, value]);
  const filtered = useMemo(() => {
    const needle = query.toLowerCase();
    return needle ? (groups || []).filter(group => group.label.toLowerCase().includes(needle)) : groups || [];
  }, [groups, query]);
  const available = useMemo(() => groups && new Set(groups.map(group => group.key)), [groups]);
  const selectedKeys = value || [];
  const selected = new Set(selectedKeys);
  const pages = Math.max(1, Math.ceil(filtered.length / 12)), current = Math.min(page, pages - 1);
  const missing = available && selectedKeys.filter(key => !available.has(key));
  return <fieldset><legend>Included CSCIs — {source.projectName}</legend>
    <p>Select one or more CSCI categories from the saved architecture. {selectedKeys.length} selected.</p>
    {value?.length === 0 && !!groups?.length && <p role="alert">Choose at least one CSCI.</p>}
    {error ? <p role="alert">{error} <button type="button" onClick={() => setRetry(n => n + 1)}>Retry CSCI loading</button></p> : !groups ? <p role="status">{progress || 'Loading saved CSCIs…'}</p> : <>
      {!!missing?.length && <p role="alert">Some selected CSCIs are unavailable. <button type="button" onClick={() => onChange(selectedKeys.filter(key => available.has(key)))}>Remove unavailable selections</button></p>}
      <label className="setup-search">Find CSCIs<input value={query} onChange={event => {setQuery(event.target.value);setPage(0);}} /></label>
      <div className="artifact-actions">
        <button type="button" disabled={groups.every(group => selected.has(group.key))} onClick={() => onChange([...new Set([...selectedKeys, ...available])])}>Select all CSCIs</button>
        <button type="button" disabled={!selectedKeys.length} onClick={() => onChange([])}>Deselect all CSCIs</button>
      </div>
      <div className="selection-table-wrap"><table className="selection-table" aria-label={`CSCIs for ${source.projectName}`}><thead><tr><th scope="col">CSCI category</th></tr></thead><tbody>{filtered.slice(current * 12, (current + 1) * 12).map(group => <tr key={group.key} data-selected={selected.has(group.key)}><td><label><input type="checkbox" checked={selected.has(group.key)} onChange={event => onChange(event.target.checked ? [...selectedKeys, group.key] : selectedKeys.filter(key => key !== group.key))} /> {group.label}</label></td></tr>)}</tbody></table></div>
      {!filtered.length && <p>{groups.length ? 'No matching saved CSCIs.' : 'The saved architecture has no CSCI categories.'}</p>}
      {pages > 1 && <div><button type="button" disabled={!current} onClick={() => setPage(current-1)}>Previous CSCIs</button> {current+1} / {pages} <button type="button" disabled={current+1===pages} onClick={() => setPage(current+1)}>Next CSCIs</button></div>}
    </>}
  </fieldset>;
}
