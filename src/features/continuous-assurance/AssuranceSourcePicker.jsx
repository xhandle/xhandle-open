import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown, ChevronLeft, ChevronRight, FolderGit2, LayoutGrid, Search, Table2, X} from 'lucide-react';
import {QUICK_SEARCH_COLLECT, filterSearchEntries, openQuickSearch} from '../../components/quickSearchUtils';
import '../scenario-catalog/scenarioCatalog.css';

export function assuranceSources(projects) {
  return projects.flatMap(project => {
    const repos = project.repos?.length ? project.repos : [null];
    return repos.map(repo => {
      const local = repo?.sourceType === 'local';
      const slug = String(repo?.repoId || repo?.repoUrl || '').replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '');
      const [savedOwner, savedName] = slug.split('/');
      const owner = repo?.owner || (savedName ? savedOwner : '');
      const name = repo?.repo || savedName || '';
      const reason = !repo ? 'Add a repository in Code-Based Architecture.' : local
        ? 'Repository monitoring is available for GitHub sources. This source is a local folder.'
        : !owner || !name ? 'Connect a GitHub repository in Code-Based Architecture.' : '';
      return {key: JSON.stringify([project.id, repo?.id]), project,
        repo: repo ? {...repo, owner, repo: name} : null, reason,
        label: repo ? local ? repo.folderName || repo.repoName || 'Local folder' : [owner, name].filter(Boolean).join('/') : 'No sources'};
    });
  });
}

export function matchesAssuranceSource(source,repo) {
  if(!source || source.sourceType==='local' || source.id!==repo.id)return false;
  const normalized=assuranceSources([{id:'source-match',repos:[source]}])[0]?.repo;
  return normalized?.owner===repo.owner && normalized?.repo===repo.repo;
}

function SourceDialog({entries, selected, onSelect, onClose}) {
  const host = useRef(null), close = useRef(null);
  const [page, setPage] = useState(Math.max(0, Math.floor(entries.findIndex(item => item.key === selected?.key) / 12)));
  const [view, setView] = useState('cards');
  const [choice, setChoice] = useState(selected);
  const [branch, setBranch] = useState(selected?.repo?.branch || '');
  useEffect(() => {
    const previous = document.activeElement;
    close.current?.focus();
    return () => previous?.focus?.({preventScroll:true});
  }, []);
  const choose = useCallback(item => {
    setChoice(item);
    setBranch(item.repo?.branch || '');
  }, []);
  useEffect(() => {
    const collect = event => {
      const matches = entries.map((item, index) => ({
        id: 'assurance-source:' + item.key, kind: 'Architecture source',
        label: item.project.name, text: [item.label, item.repo?.branch, item.reason].filter(Boolean).join(' · '),
        activate() { setPage(Math.floor(index / 12)); choose(item); },
      }));
      event.detail.entries.push(...matches.slice(0, 100));
      event.detail.providers?.push(async (query, signal) => signal.aborted ? [] : filterSearchEntries(matches.slice(100), query).slice(0, 100));
    };
    window.addEventListener(QUICK_SEARCH_COLLECT, collect);
    return () => window.removeEventListener(QUICK_SEARCH_COLLECT, collect);
  }, [entries, choose]);
  const pages = Math.max(1, Math.ceil(entries.length / 12));
  const current = Math.min(page, pages - 1);
  const visible = entries.slice(current * 12, current * 12 + 12);
  const selectedInput = item => <input type="radio" name="assurance-source" checked={choice?.key === item.key}
    aria-label={'Choose ' + item.project.name + ' · ' + item.label} onChange={() => choose(item)}/>;
  return createPortal(<div className="scenario-catalog-backdrop">
    <section className="scenario-catalog assurance-source-dialog" role="dialog" aria-modal="true" aria-labelledby="assurance-sources-title" ref={host}
      onKeyDown={event => {
        if (!host.current?.contains(event.target)) return;
        if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
        if (event.key === 'Tab') {
          const nodes = [...host.current.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
          const first = nodes[0], last = nodes.at(-1);
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      }}>
      <header className="scenario-catalog-header"><div className="scenario-catalog-brand"><span><FolderGit2 size={22}/></span>
        <div><h2 id="assurance-sources-title">Choose architecture source</h2><p>Explore every code-based project and its saved sources.</p></div></div>
        <button ref={close} aria-label="Close source selection" onClick={onClose}><X size={20}/></button></header>
      <div className="scenario-catalog-toolbar"><button onClick={openQuickSearch}><Search size={16}/>Find with Quick Search</button>
        <span className="scenario-catalog-count">{new Set(entries.map(item => item.project.id)).size} projects · {entries.filter(item => item.repo).length} sources</span>
        <div className="scenario-view-toggle" role="group" aria-label="Source view">
          <button aria-pressed={view === 'cards'} onClick={() => setView('cards')}><LayoutGrid size={15}/>Cards</button>
          <button aria-pressed={view === 'table'} onClick={() => setView('table')}><Table2 size={15}/>Table</button>
        </div></div>
      <div className="scenario-catalog-main">
        {view === 'cards' ? <div className="scenario-grid">{visible.map(item =>
          <article key={item.key} className={'scenario-card ' + (choice?.key === item.key ? 'scenario-selected' : '')}>
            <label className="csci-card-label">{selectedInput(item)}<span>{item.project.name}</span></label>
            <p>{item.label}</p><div className="scenario-card-footer"><span>{item.reason || item.repo.branch || 'Choose a branch'}</span></div>
          </article>)}</div> : <div className="scenario-table-scroll"><table className="scenario-table">
            <thead><tr><th>Select</th><th>Project</th><th>Source</th><th>Branch / availability</th></tr></thead>
            <tbody>{visible.map(item => <tr key={item.key}><td>{selectedInput(item)}</td><th scope="row">{item.project.name}</th>
              <td>{item.label}</td><td>{item.reason || item.repo.branch || 'Choose a branch'}</td></tr>)}</tbody>
          </table></div>}
        {!entries.length && <p className="scenario-empty">Create a code-based architecture project to start monitoring.</p>}
      </div>
      {pages > 1 && <nav className="scenario-pages" aria-label="Source pages">
          <button disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft size={16}/>Previous</button><span>{current + 1} / {pages}</span>
          <button disabled={current + 1 === pages} onClick={() => setPage(current + 1)}>Next<ChevronRight size={16}/></button>
        </nav>}
      <footer className="scenario-catalog-bottom">
        <div className="as-source-choice">{choice?.reason ? <p>{choice.reason}</p> : choice &&
          <label>Branch or revision <input value={branch} onChange={event => setBranch(event.target.value)} placeholder="Choose the revision to monitor"/></label>}</div>
        <button onClick={onClose}>Cancel</button>
        <button className="scenario-primary" disabled={!choice || !!choice.reason || !branch.trim()}
          onClick={() => onSelect({...choice, repo:{...choice.repo, branch:branch.trim()}})}>Open source</button>
      </footer>
    </section>
  </div>, document.body);
}

export default function AssuranceSourcePicker({projects, selected, onSelect, initiallyOpen = false}) {
  const entries = useMemo(() => assuranceSources(projects), [projects]);
  const [open, setOpen] = useState(initiallyOpen);
  return <>
    <button className="as-source-trigger" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {selected ? selected.project.name + ' · ' + selected.label : 'Choose architecture source'}<ChevronDown size={15}/>
    </button>
    {open && <SourceDialog entries={entries} selected={selected} onClose={() => setOpen(false)}
      onSelect={item => {onSelect(item); setOpen(false);}}/>}
  </>;
}
