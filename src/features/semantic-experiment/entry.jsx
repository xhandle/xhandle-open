import { runEndToEnd } from './endToEnd';
import { fileProject } from './fileProject';
import { reviewInterfaces } from './interfaceReview';
import { profileExperiment } from './profileExperiment';
import { generateModular } from './moduleGraph';
import { createValidatedFunctionalCache } from '../code-architecture-context/functionalRequestRuntime';
import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { generateFunctionalDecompositionFromGitHub, createSemanticTransport } from '../../components/generateFunctionalDecompositionFromGitHub';
import { registerLocalFolder, createLocalSourceProvider } from '../code-architecture-context/localCodeSource';
import { buildFunctionalModelRowsAsync } from '../code-architecture-context/functionalModel';
import { functionalTableCsv } from '../../components/FunctionalArchitectureDiagram';
import { generateCatalogFirst, scanPython } from './catalogFirst';
import { generateCoverage } from './coverage';
import { refine, verify } from './live';

import StageProgress, { duration } from './StageProgress';

function Experiment() {
  const [input, setInput] = useState(null);
  const [modular, setModular] = useState(false);
  const [comparison, setComparison] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [hybrid, setHybrid] = useState(false);
  const [mixed, setMixed] = useState(false);
  const localWork = useRef(new Map());
  const [direct, setDirect] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [coverage, setCoverage] = useState(false);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('Choose a local source folder or a functional CSV.');
  const [stats, setStats] = useState(null);
  const [downloads, setDownloads] = useState({});
  const controller = useRef();
  const prepared = useRef();
  const checkpoints = useRef(new Map());
  const select = (files, folder) => {
    if (!files.length) return;
    prepared.current = null;
    checkpoints.current.clear();
    setInput({ source: folder ? registerLocalFolder({ files }) : null, file: files[0],
      scope: 'cba:experiment:' + crypto.randomUUID() });
    setStatus(folder ? files.length + ' files submitted for scope selection' : 'Functional view selected');
    setStats(null);
    Object.values(downloads).forEach(url => URL.revokeObjectURL(url));
    setDownloads({});
  };
  const run = async () => {
    const active = new AbortController();
    controller.current = active;
    const { signal } = active;
    setRunning(true);
    const start = Date.now();
    let phase = 'Preparation', last = start;
    const metrics = { start: new Date(start).toISOString(), requests: 0, cacheHits: 0, phases: {}, details: {}, reuse: !!prepared.current || !input.source };
    const tick = () => {
      const now = Date.now();
      metrics.phases[phase] = (metrics.phases[phase] || 0) + now - last;
      last = now;
      metrics.elapsed = now - start;
      setStats({ ...metrics, phase, details: { ...metrics.details }, phases: { ...metrics.phases } });
    };
    const change = next => { if (next && next !== phase) { tick(); phase = next; } };
    const timer = setInterval(tick, 1000);
    const save = (name, text) => {
      const url = URL.createObjectURL(new Blob([text], { type: name.endsWith('.csv') ? 'text/csv' : 'application/json' }));
      setDownloads(previous => ({ ...previous, [name]: url }));
    };
    try {
      const { send, guard, routes } = createSemanticTransport(() => { metrics.requests++; });
      metrics.model = guard.settings.model;
      if (!guard.settings.provider) throw Error('Select a provider in xHandle settings first.');
      const { source, scope, file } = input;
      if ((direct || coverage || modular) && (source || input.indexed)) {
        metrics.direct = true;
        metrics.modular = modular;
        metrics.hybrid = modular && hybrid;
        metrics.coverageMode = coverage;
        metrics.reviewed = reviewed;
        change('Source extraction');
        setStatus(input.indexed ? 'Reading source evidence' : 'Indexing local Python source');
        const provider = input.indexed ? null : await createLocalSourceProvider(source, { signal });
        const scan = input.indexed ? JSON.parse(await file.text()) : await scanPython(provider, signal, (completed, total) => {
          metrics.details[phase] = { completed, total, unit: 'files' };
        }, reviewed || modular);
        if (input.indexed) {
          if (!scan.indexed || !scan.files?.length || !scan.callers?.length || !scan.sites?.length ||
              !scan.sites.every(s=>scan.ledger[s.ref-1]?.ref===s.ref && scan.callers[s.caller-1]?.[0]===s.caller &&
                s.targets.every(id=>scan.callers[id-1]?.[0]===id))) throw Error('Invalid source index');
          metrics.scope=scan.scope;
          metrics.details[phase]={completed:scan.files.length,total:scan.files.length,unit:'files'};
        }
        if (modular) {
          const profile = comparison && hybrid ? profileExperiment(enabled ? 'on' : 'off') : null;
          if (profile) metrics.profile = profile.report;
          change('Module analysis');
          const cache = createValidatedFunctionalCache({
            scope: 'graph-v1', revision: 'content-addressed', settings: guard.settings,
            read: key => localWork.current.get(key),
            write: (key,value) => localWork.current.set(key,value),
            onEvent: event => { if (event.type === 'cache-hit') metrics.cacheHits++; },
          });
          const interfaces = input.indexed && scan.interfaces && (scan.baseline || scan.fresh);
          metrics.fresh=!!scan.fresh;
          if(scan.fresh)metrics.reuse=false;
          metrics.interfaceReview=!!interfaces;
          const generate = scan.fresh ? runEndToEnd : interfaces ? reviewInterfaces : generateModular;
          const { candidate, ...report } = await generate(scan, { profile, hybrid, mixed, send, cache, signal,
            progress: (stage,completed,total) => {
              change(stage);
              setStatus(stage + ' · ' + completed + ' of ' + total);
              metrics.details[phase] = {completed,total,unit:'batches'};
            },
          });
          guard.check();
          signal.throwIfAborted();
          change('Validation');
          verify(candidate);
          const project = interfaces ? JSON.stringify(fileProject(candidate,report,scan.sites)) : null;
          metrics.outcome = 'Complete';
          metrics.routes = routes();
          tick();
          const basename = interfaces ? 'operational' : input.indexed ? 'indexed-profile' : profile ? 'profile-'+profile.report.mode : 'modular';
          save(basename+'.csv', candidate);
          if (project) save(basename+'-project.json', project);
          save(basename+'.json', JSON.stringify({ ...report, metrics }, null, report.ledger?.length > 50000 ? 0 : 2));
          setStatus((interfaces ? report.scorecard.deferred+' middleware operations queued. ' : '') + report.counts.interactions + ' interactions. ' + report.scorecard.classified +
            ' calls accounted for. ' + report.scorecard.after.unresolved.length + ' unresolved. ' + report.scorecard.unexplained.length + ' unexplained disconnected roles. Screening deferred.');
          return;
        }
        change(coverage ? 'Global architecture' : 'Responsibility catalog');
        setStatus('Grouping ' + scan.callers.length + ' callers into responsibilities');
        const { candidate, ...report } = await (coverage ? generateCoverage : generateCatalogFirst)(scan, {
          cache: reviewed ? createValidatedFunctionalCache({
            scope, revision: provider.source.snapshotId, settings: guard.settings,
            read: key => checkpoints.current.get(key),
            write: (key,value) => checkpoints.current.set(key,value),
            onEvent: event => { if (event.type === 'cache-hit') metrics.cacheHits++; },
          }) : undefined,
          reviewed, signal, send: (...args) => { guard.check(); return send(...args); },
          progress: coverage ? (stage, completed, total) => {
            change(stage);
            setStatus(stage + ' · ' + completed + ' of ' + total);
            if (total) metrics.details[phase] = { completed, total, unit: 'batches' };
          } : (completed, total) => {
            change('Interaction selection');
            setStatus('Selecting exchanges from static evidence');
            metrics.details[phase] = { completed, total, unit: 'batches' };
          },
        });
        guard.check();
        signal.throwIfAborted();
        change('Validation');
        verify(candidate);
        metrics.outcome = 'Complete';
        tick();
        if (coverage) {
          save(reviewed ? 'reviewed.csv' : 'coverage.csv', candidate);
          save(reviewed ? 'reviewed.json' : 'coverage.json', JSON.stringify({ ...report, metrics }, null, report.ledger?.length > 50000 ? 0 : 2));
          const { classified, after } = report.scorecard;
          setStatus(classified + ' calls accounted for. ' + report.counts.interactions + ' interactions, ' +
            after.orphanRoles.length + ' disconnected roles, ' + after.unresolved.length + ' calls needing review.');
          return;
        }
        save('catalog-first.csv', candidate);
        save('catalog-first.json', JSON.stringify({ ...report, metrics }, null, report.ledger?.length > 50000 ? 0 : 2));
        setStatus('Validated ' + report.counts.interactions + ' interactions. ' + report.unselected +
          ' calls remain unselected. All eligibility decisions require review.');
        return;
      }
      if (!prepared.current && source) {
        change('Source extraction');
        const result = await generateFunctionalDecompositionFromGitHub(() => {}, () => {}, null, {
          repoConfig: source, signal, storageKey: scope, experimentGuard: guard,
          onProgress: update => {
            if (update.phase === 'classification') change('Classification');
            if (update.phase === 'functional' || update.phase === 'hierarchy') change('Functional processing');
            if (update.phase === 'publication') change('Saving baseline');
            if (phase === 'Source extraction' && update.phase !== 'scan' && update.totalFiles && update.completedFiles != null) {
              metrics.details[phase] = { completed: update.completedFiles, total: update.totalFiles, unit: 'files' };
            }
            if (phase === 'Functional processing' && update.completed != null && update.total > 0) {
              metrics.details[phase] = { completed: update.completed, total: update.total,
                unit: update.phase === 'hierarchy' ? 'hierarchy assignments' : 'relationships' };
            }
            if (update.message) setStatus(update.currentFile && phase === 'Source extraction' && !update.message.includes(update.currentFile)
              ? update.currentFile + ' — ' + update.message : update.message);
          },
        });
        const { metadata, rows } = result;
        metrics.coverage = metadata.coverage;
        if (metadata.functionalProcessingError || metadata.failedFileCount || metadata.skippedForScale) {
          throw Error(metadata.functionalProcessingError || 'Incomplete source selection');
        }
        const projected = await buildFunctionalModelRowsAsync(rows, { signal });
        const files = new Map();
        for (const row of rows) {
          for (const unit of [row.functionalAbstraction?.source, row.functionalAbstraction?.target]) {
            if (!unit) continue;
            if (!files.has(unit.id)) files.set(unit.id, new Set());
            for (const path of [...(unit.files || []), unit.file]) if (path) files.get(unit.id).add(path);
          }
        }
        prepared.current = { csv: functionalTableCsv(projected), files };
        save('source-functional-view.csv', '\uFEFF' + prepared.current.csv);
      }
      if (!prepared.current) prepared.current = { csv: await file.text() };
      change('Semantic generation');
      setStatus('Mapping capabilities across the repository');
      const output = await refine({ ...prepared.current, scope, guard, send, signal, event: ({ type, completed, total }) => {
        if (type === 'scope') metrics.details[phase] = { completed, total, unit: 'components reviewed' };
        if (type === 'cache-hit') metrics.cacheHits++;
        if (type === 'responsibilities') setStatus('Reviewing responsibility groups across components');
        if (type === 'validation') { change('Validation'); setStatus('Checking CSV import and projection'); }
      } });
      metrics.outcome = 'Complete';
      const { candidate, ...report } = output;
      tick();
      save('semantic-functional-view.csv', candidate);
      save('semantic-validation.json', JSON.stringify({ ...report, metrics }, null, report.ledger?.length > 50000 ? 0 : 2));
      setStatus('Validated ' + output.counts.interactions + ' interactions, ' + output.counts.traces +
        ' traces and ' + output.plan.groups.length + ' merges.');
    } catch (error) {
      metrics.outcome = signal.aborted ? 'Cancelled' : 'Stopped';
      setStatus(signal.aborted ? 'Cancelled' : 'Stopped — ' + error.message);
    } finally {
      clearInterval(timer);
      tick();
      setRunning(false);
    }
  };
  return <main className="h-screen bg-slate-950 text-slate-100 p-6 overflow-auto">
    <div className="max-w-3xl mx-auto space-y-3">
      <p className="text-teal-300">xHandle · Isolated preview</p>
      <h1 className="text-3xl font-semibold">Semantic architecture analysis</h1>
      <p>{input?.source?.folderName || input?.file?.name || 'Uses the configured AI provider and a new storage scope.'}</p>
      <fieldset hidden={running} disabled={running} className="space-y-4">
        <label className="block">Source folder <input type="file" webkitdirectory="" multiple onChange={e => select(e.target.files, true)}/></label>
        <label className="block">Prepared source index <input type="file" accept=".json" onChange={e=>{
          const file=e.target.files[0];
          if (!file) return;
          setInput({indexed:true,file}); setModular(true); setComparison(true); setEnabled(true);
          setHybrid(true); setMixed(false); setCoverage(false); setReviewed(false); setDirect(false);
          setStats(null); setDownloads({}); setStatus('Hybrid · organization profile enabled · sends indexed symbols and excerpts to the configured model. Screening deferred.');
        }}/></label>
        <label className="block">Functional CSV <input type="file" accept=".csv" onChange={e => select(e.target.files, false)}/></label>
        {input?.source && <label className="block"><input type="checkbox" checked={direct}
          onChange={e => { setModular(false); setDirect(e.target.checked); setCoverage(false); setReviewed(false); setStats(null); setDownloads({}); }}/>
          {' '}Catalog first (Python only). Sends symbols and call excerpts to the configured model.
          Exports selected interactions and a separate evidence ledger.</label>}
        {input?.source && <label className="block"><input type="checkbox" checked={coverage && !reviewed}
          onChange={e => { setModular(false); setCoverage(e.target.checked); setReviewed(false); setDirect(false); setStats(null); setDownloads({}); }}/>
          {' '}Coverage validation (Python only). Sends symbols and excerpts to the configured model for classification and gap recovery.</label>}
        {input?.source && <label className="block"><input type="checkbox" checked={reviewed}
          onChange={e => { setModular(false); setReviewed(e.target.checked); setCoverage(e.target.checked); setDirect(false); setStats(null); setDownloads({}); }}/>
          {' '}Architecture review (Python only). Includes coverage, declaration context, global review and preliminary hazard screening using the configured model.</label>}
        {input?.source && <label className="block"><input type="checkbox" checked={modular}
          onChange={e => { setModular(e.target.checked); setReviewed(false); setDirect(false); setCoverage(false); setStats(null); setDownloads({}); }}/>
          {' '}Modular architecture (Python only). Sends symbols and excerpts for architecture generation. Defers hazard screening.</label>}
        {modular && input?.source && <label className="block"><input type="checkbox" checked={hybrid}
          onChange={e => { setHybrid(e.target.checked); setDownloads({}); setStats(null); }}/> Hybrid coverage and configured service recovery</label>}
        {modular && hybrid && input?.source && <label className="block"><input type="checkbox" checked={comparison}
          onChange={e=>{setComparison(e.target.checked); setStats(null); setDownloads({});}}/> Compare organization guidance (isolated cache, global profile only)</label>}
        {modular && hybrid && comparison && input?.source && <label className="block"><input type="checkbox" checked={enabled}
          onChange={e=>{setEnabled(e.target.checked); setStats(null); setDownloads({});}}/> Include profile in this run (unchecked runs the control)</label>}
        {modular && input?.source && <label className="block"><input type="checkbox" checked={mixed}
          onChange={e => { setMixed(e.target.checked); setDownloads({}); setStats(null); }}/> Use Claude Sonnet 5 Medium for classification only</label>}
        <button disabled={!input} className="rounded bg-teal-600 px-5 py-2 disabled:opacity-40" onClick={run}>Run analysis</button>
      </fieldset>
      {running && <button className="underline" onClick={() => controller.current.abort()}>Cancel analysis</button>}
      <section className="bg-slate-800 p-5 rounded space-y-3 break-words">
        {stats?.profile && <p>Organization profile · {stats.profile.mode}</p>}
        <p role="status">{status}</p>
        {stats && <><p>{stats.model} · {stats.requests} requests · {stats.cacheHits} semantic cache hits</p>
          <p className="font-mono text-2xl">Elapsed {duration(stats.elapsed)}</p>
          <StageProgress stats={stats}/></>}
      </section>
      {Object.entries(downloads).map(([name,url]) => <a key={name} download={name} href={url} className="block underline text-teal-300">{name}</a>)}
    </div>
  </main>;
}
createRoot(document.getElementById('root')).render(<Experiment/>);
