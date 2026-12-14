import '../../scenario-catalog/sourceSelectionTable.css';
import React, { useEffect, useState } from 'react';
import { readCodeCsciCatalog } from './codeCsciSources';
import { requestArtifactWorker } from './requestArtifactWorker';
export default function CodeCsciPicker({ source, value = [], onChange }) {
  const [state, setState] = useState({}), [query, setQuery] = useState(''), [page, setPage] = useState(0), [retry, setRetry] = useState(0);
  const identity = JSON.stringify([source.projectId, source.repoId]);
  useEffect(() => {
    const controller = new AbortController(); setState({});
    const request = typeof Worker === 'undefined' ? readCodeCsciCatalog(source) : requestArtifactWorker('csci-catalog', { source, storage: {'xhandle.codeArchitectureProjects': localStorage.getItem('xhandle.codeArchitectureProjects')} }, {signal:controller.signal});
    request.then(groups => { if (!controller.signal.aborted) setState({groups}); }, error => { if (!controller.signal.aborted) setState({error:error.message}); });
    return () => controller.abort();
  // The source identity, rather than its changing selection, controls reads.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity, retry]);
  const filtered = (state.groups || []).filter(group => group.label.toLowerCase().includes(query.toLowerCase()));
  const pages = Math.max(1, Math.ceil(filtered.length / 12)), current = Math.min(page, pages - 1);
  const missing = state.groups && value.filter(key => !state.groups.some(group => group.key === key));
  return <fieldset><legend>Included CSCIs — {source.projectName}</legend>
    <p>Select one or more CSCI categories from the saved architecture. {value.length} selected.</p>
    {!value.length && <p role="alert">Choose at least one CSCI.</p>}
    {state.error ? <p role="alert">{state.error} <button type="button" onClick={() => setRetry(n => n + 1)}>Retry CSCI loading</button></p> : !state.groups ? <p role="status">Loading saved CSCIs…</p> : <>
      {!!missing?.length && <p role="alert">Some selected CSCIs are unavailable. <button type="button" onClick={() => onChange(value.filter(key => !missing.includes(key)))}>Remove unavailable selections</button></p>}
      <label className="setup-search">Find CSCIs<input value={query} onChange={event => {setQuery(event.target.value);setPage(0);}} /></label>
      <div className="selection-table-wrap"><table className="selection-table" aria-label={`CSCIs for ${source.projectName}`}><thead><tr><th scope="col">CSCI category</th></tr></thead><tbody>{filtered.slice(current * 12, (current + 1) * 12).map(group => <tr key={group.key} data-selected={value.includes(group.key)}><td><label><input type="checkbox" checked={value.includes(group.key)} onChange={event => onChange(event.target.checked ? [...value,group.key] : value.filter(key => key !== group.key))} /> {group.label}</label></td></tr>)}</tbody></table></div>
      {!filtered.length && <p>No matching saved CSCIs.</p>}
      {pages > 1 && <div><button type="button" disabled={!current} onClick={() => setPage(current-1)}>Previous CSCIs</button> {current+1} / {pages} <button type="button" disabled={current+1===pages} onClick={() => setPage(current+1)}>Next CSCIs</button></div>}
    </>}
  </fieldset>;
}
