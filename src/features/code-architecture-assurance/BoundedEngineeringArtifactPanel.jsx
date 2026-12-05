import React, { useEffect, useState, useRef, useCallback } from 'react';
import EngineeringArtifactTable from './EngineeringArtifactTable';
import { runArtifactDerivation, artifactDerivationScope } from './artifactDerivationJobs';
import { beginArtifactStorageWork,saveArtifactRowsAsync } from './artifactUtils';
import {deriveSoftwareRequirements} from './artifactAI';
import { ARTIFACT_DEFINITIONS,ARTIFACT_KINDS } from './artifactDefinitions';
import { resolveSoftwareHazardSource } from './softwareHazardSource';
import { softwareRequirementSource } from './softwareRequirementSource';
import { openBoundedArtifactStore, notifyBoundedArtifact, deriveBoundedSoftwareRequirements } from './boundedSoftwareRequirements';
import { createCompressedDiskArchiveSink } from '../code-architecture-transfer/diskArchiveSink';
const csv = row => row.map(value => '"' + String(value ?? '').replace(/"/g, '""') + '"').join(',') + '\r\n';
export default function BoundedEngineeringArtifactPanel({
  saved,
  kind,
  reviewMode,
  onOpenTrace,
  focusTarget,
  onFocusResolved,
  onCollaboratorSelectionChange,
  collaboratorSelection,
  cbaRows = [],
  project,
  repo,
  organizationContext,
  hazardAnalysis
}) {
  const [run, setRun] = useState(saved),
    [query, setQuery] = useState(null),
    [page, setPage] = useState(null),
    [offset, setOffset] = useState(0),
    [search, setSearch] = useState(''),
    [sort, setSort] = useState(''),
    [direction, setDirection] = useState('asc'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState(''),
    [editField, setEditField] = useState('requirementText'),
    [editValue, setEditValue] = useState('');
  const [deriving, setDeriving] = useState(false),
    [derivationMessage, setDerivationMessage] = useState(''),
    [freshness, setFreshness] = useState('Checking source freshness…');
  const deriveAbort = useRef(null);
  useEffect(() => {
    let active = true;
    resolveSoftwareHazardSource({
      projectId: run.metadata.projectId,
      repo,
      current: hazardAnalysis,
      cbaRows,
      organizationContext
    }).then(source => {
      if (active) setFreshness(source?.id === run.metadata.hazardRunId && source?.__xhandlePagedHazard?.revision === run.metadata.hazardRevision ? '' : 'Saved requirements refer to an earlier hazard source. Derive current requirements to update them.');
    }).catch(e => {
      if (active) setFreshness(e.message);
    });
    return () => {
      active = false;
    };
  }, [run.id, run.metadata.hazardRunId, run.metadata.hazardRevision, run.metadata.projectId, repo, hazardAnalysis, cbaRows, organizationContext]);
  useEffect(() => () => deriveAbort.current?.abort(), []);
  const derive = () => runArtifactDerivation(artifactDerivationScope(run.metadata.projectId, run.metadata.repoId), async publish => {
    let finish;
    setDeriving(true);
    setError('');
    const controller = new AbortController();
    deriveAbort.current = controller;
    try {
      finish = beginArtifactStorageWork(run.metadata.projectId, run.metadata.repoId);
      const source = await resolveSoftwareHazardSource({
        projectId: run.metadata.projectId,
        repo,
        current: hazardAnalysis,
        cbaRows,
        organizationContext
      });
      const onProgress = patch => {
        const message = patch.message || 'Deriving requirements…';
        setDerivationMessage(message);
        publish(message);
      };
      onProgress.signal = controller.signal;
      if(source?.__xhandlePagedHazard?.kind!=='ordinal'){
        const rows=await deriveSoftwareRequirements({cbaRows:softwareRequirementSource(cbaRows).rows,hazardAnalysis:source,projectName:project?.name,repoName:repo?.repoName,onProgress});
        if(controller.signal.aborted)throw new DOMException('Requirement derivation stopped.','AbortError');
        await saveArtifactRowsAsync(kind,run.metadata.projectId,run.metadata.repoId,rows);
        await Promise.all([ARTIFACT_KINDS.SYSTEM,ARTIFACT_KINDS.SUBSYSTEM,ARTIFACT_KINDS.DESIGN].map(downstream=>saveArtifactRowsAsync(downstream,run.metadata.projectId,run.metadata.repoId,[])));
        setDerivationMessage('Current requirements saved.');return;
      }
      const next = await deriveBoundedSoftwareRequirements({
        projectId: run.metadata.projectId,
        repoId: run.metadata.repoId,
        cbaRows: softwareRequirementSource(cbaRows).rows,
        hazardAnalysis: source,
        projectName: project?.name,
        repoName: repo?.repoName,
        onProgress,
        regenerate: true
      });
      await Promise.all([ARTIFACT_KINDS.SYSTEM,ARTIFACT_KINDS.SUBSYSTEM,ARTIFACT_KINDS.DESIGN].map(downstream=>saveArtifactRowsAsync(downstream,run.metadata.projectId,run.metadata.repoId,[])));
      setRun(next);
      setDerivationMessage('Current requirements saved.');
    } catch (e) {
      setError(e.message);
    } finally {
      finish?.();
      setDeriving(false);
    }
  });
  const [filters, setFilters] = useState({}),
    [options, setOptions] = useState([]),
    [optionsRequest, setOptionsRequest] = useState(null),
    [optionsLoading, setOptionsLoading] = useState(false),
    [optionsTruncated, setOptionsTruncated] = useState(false);
  useEffect(()=>{
    if(focusTarget?.tab!==kind || !focusTarget.rowIds?.length)return;
    if(focusTarget.rowIds.length>256){setError('Select at most 256 requirement links at once. Use the saved table query for larger selections.');return;}
    setSearch('');setSort('');setDirection('asc');setFilters({id:focusTarget.rowIds.map(String)});
  },[focusTarget,kind]);
  const optionAbort = useRef(null);
  const cancelOptions = useCallback(() => optionAbort.current?.abort(), []);
  const requestOptions = useCallback(async (column, search) => {
    cancelOptions();
    const controller = new AbortController();
    optionAbort.current = controller;
    setOptionsRequest({
      column,
      search
    });
    setOptionsLoading(true);
    setOptions([]);
    let store;
    try {
      store = await openBoundedArtifactStore();
      const result = await store.filterOptions(saved.id, column, {
        search,
        signal: controller.signal
      });
      if (!controller.signal.aborted) {
        setOptions(result.options);
        setOptionsTruncated(result.truncated);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message);
    } finally {
      store?.close();
      if (!controller.signal.aborted) setOptionsLoading(false);
    }
  }, [saved.id, saved.revision, cancelOptions]);
  useEffect(() => cancelOptions, [cancelOptions]);
  const definition = ARTIFACT_DEFINITIONS[kind];
  useEffect(() => setRun(saved), [saved]);
  useEffect(() => {
    const controller = new AbortController();
    let store;
    setBusy(true);
    setError('');
    setQuery(null);
    setPage(null);
    setOffset(0);
    (async () => {
      try {
        store = await openBoundedArtifactStore();
        const next = await store.prepareQuery(run.id, {
          search,
          filters,
          sort,
          direction,
          signal: controller.signal
        });
        if (!controller.signal.aborted) setQuery(next);
      } catch (e) {
        if (!controller.signal.aborted) setError(e.message);
      } finally {
        store?.close();
        if (!controller.signal.aborted) setBusy(false);
      }
    })();
    return () => controller.abort();
  }, [run.id, run.revision, search, filters, sort, direction]);
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    let store;
    setBusy(true);
    (async () => {
      try {
        store = await openBoundedArtifactStore();
        const next = await store.queryPage(query, offset, {
          signal: controller.signal
        });
        if (!controller.signal.aborted) setPage({
          ...next,
          offset,
          query
        });
      } catch (e) {
        if (!controller.signal.aborted) setError(e.message);
      } finally {
        store?.close();
        if (!controller.signal.aborted) setBusy(false);
      }
    })();
    return () => controller.abort();
  }, [query, offset]);
  const visiblePage = page?.offset === offset && page?.query === query ? page : null;
  const edit = async (id, patch) => {
    const index = visiblePage?.rows.findIndex(row => row.cells.id === id) ?? -1;
    if (index < 0) {
      setError('Select a requirement from the loaded page before editing.');
      return;
    }
    let store, finish;
    try {
      finish = beginArtifactStorageWork(run.metadata.projectId, run.metadata.repoId);
      store = await openBoundedArtifactStore();
      const next = await store.editCells(run.id, visiblePage.rowIndices[index], patch, {
        expectedRevision: run.revision || 0
      });
      setRun(next);
      notifyBoundedArtifact(next);
    } catch (e) {
      setError(e.message);
    } finally {
      store?.close();
      finish?.();
    }
  };
  const exportRows = async () => {
    let sink, store, finish;
    setBusy(true);
    try {
      finish = beginArtifactStorageWork(run.metadata.projectId, run.metadata.repoId);
      store = await openBoundedArtifactStore();
      sink = await createCompressedDiskArchiveSink(kind + '.csv.gz');
      const columns = definition.columns;
      await sink.write('\uFEFF' + csv(columns.map(column => column.label)));
      for (let start = 0; start < query.count; start += 256) {
        const page = await store.queryPage(query, start);
        for (const row of page.rows) await sink.write(csv(columns.map(column => column.getValue ? column.getValue(row.cells) : row.cells[column.key])));
      }
      const file = await sink.finish(),
        link = document.createElement('a');
      link.href = file.url;
      link.download = file.name;
      link.click();
    } catch (e) {
      await sink?.abort().catch(() => {});
      setError(e.message);
    } finally {
      store?.close();
      finish?.();
      setBusy(false);
    }
  };
  return <section aria-label="Saved paged engineering artifacts" className="flex h-full min-h-0 flex-col gap-2">
  <h2>{definition.title}</h2><p>{run.committed.toLocaleString()} saved requirements. Hazard source: {run.metadata.hazardRunId}.</p>
  {freshness && <p role="status">{freshness}</p>}{!reviewMode && <div><button disabled={deriving} onClick={derive}>Derive current requirements</button>{deriving && <button onClick={() => deriveAbort.current?.abort()}>Stop requirement derivation</button>}<span role="status">{derivationMessage}</span></div>}
  <div className="flex flex-wrap gap-2"><input aria-label="Search all saved requirements" value={search} onChange={e => setSearch(e.target.value)} /><select aria-label="Sort saved requirements" value={sort} onChange={e => setSort(e.target.value)}><option value="">Saved order</option>{definition.columns.map(column => <option value={column.key} key={column.key}>{column.label}</option>)}</select><select aria-label="Requirement sort direction" value={direction} onChange={e => setDirection(e.target.value)}><option value="asc">Ascending</option><option value="desc">Descending</option></select><button disabled={busy || !query} onClick={exportRows}>Export matching requirements CSV.gz</button><button disabled={busy || !visiblePage || !offset} onClick={() => setOffset(n => n - 256)}>Previous requirements page</button><button disabled={busy || !visiblePage || offset + 256 >= (query?.count || 0)} onClick={() => setOffset(n => n + 256)}>Next requirements page</button><span>Rows {query?.count ? offset + 1 : 0}–{Math.min(offset + 256, query?.count || 0)} of {query?.count || 0}</span></div>
  {error && <p role="alert">{error}</p>}{busy && <p role="status">Loading saved requirements…</p>}
  <EngineeringArtifactTable remotePage={{
      total: query?.count || 0,
      unfilteredTotal: run.committed,
      filters,
      setFilter: (column, values) => setFilters(old => {
        const next = {
          ...old
        };
        if (values.length) next[column] = values;else delete next[column];
        return next;
      }),
      clearFilters: () => setFilters({}),
      options,
      optionsRequest,
      optionsLoading,
      optionsTruncated,
      requestOptions,
      cancelOptions
    }} rows={visiblePage?.rows.map(row => row.cells) || []} columns={definition.columns.map(column => column.key === 'id' ? {
      ...column,
      readOnly: true
    } : column)} readOnly={true} showActions={false} showReview={false} focusRequestKey={focusTarget?.key} highlightedRowIds={focusTarget?.tab===kind?focusTarget.rowIds:[]} onFocusResolved={onFocusResolved} onUpdateRow={edit} onOpenTrace={onOpenTrace} storageKey={'bounded-artifact:' + run.id} onCollaboratorSelectionChange={onCollaboratorSelectionChange} collaboratorSelection={collaboratorSelection} />
 {!reviewMode && <div className="flex gap-2"><select aria-label="Requirement to edit" value={editId} onChange={e => {
        setEditId(e.target.value);
        setEditValue(visiblePage?.rows.find(row => row.cells.id === e.target.value)?.cells[editField] || '');
      }}><option value="">Select requirement</option>{visiblePage?.rows.map(row => <option key={row.id} value={row.cells.id}>{row.cells.id}</option>)}</select><select aria-label="Requirement field" value={editField} onChange={e => {
        setEditField(e.target.value);
        setEditValue(visiblePage?.rows.find(row => row.cells.id === editId)?.cells[e.target.value] || '');
      }}>{definition.columns.filter(column => !column.readOnly && !column.linkType && column.key !== 'id').map(column => <option key={column.key} value={column.key}>{column.label}</option>)}</select>{editId && <><textarea aria-label="Requirement analyst value" value={editValue} onChange={e => setEditValue(e.target.value)} /><button disabled={busy || !visiblePage} onClick={() => edit(editId, {
          [editField]: editValue
        })}>Save requirement edit</button></>}</div>}
 </section>;
}
