import React, {useState} from 'react';
import {isLocalCodeSource} from '../features/code-architecture-context/codeSourceIdentity';
import {resolveGitHubSourceUrl} from '../features/code-architecture-context/githubSourceUrl';

function SourceLink({source, href}) {
  const [openError, setOpenError] = useState(false);
  const {filePath, startLine, endLine} = source;
  const name = source.functionName || 'source';
  const title = `${name} (${filePath || 'unknown file'}${startLine ? `:${startLine}` : ''})`;
  const line = startLine ? `L${startLine}${endLine && endLine !== startLine ? `-L${endLine}` : ''}` : 'source';
  const label = `${name} - ${line}`;
  const style = {color: 'var(--link)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '2px 4px'};

  if (isLocalCodeSource(source)) return (
    <details>
      <summary style={{...style, cursor: 'pointer'}} title={title}>{label} · View saved source</summary>
      <pre style={{maxHeight: 320, overflow: 'auto', whiteSpace: 'pre', textAlign: 'left', padding: 8, background: 'var(--panel)'}}>
        {source.content || 'Source excerpt is unavailable. Reconnect this folder and analyze again to restore source evidence.'}
      </pre>
    </details>
  );
  if (!href) return <span title={title}>{label} · GitHub link unavailable</span>;
  return (
    <>
      <a href={href} target="_blank" rel="noopener noreferrer" title={`${title} · Open in GitHub`}
        style={{...style, textDecoration: 'underline'}} onClick={async event => {
          event.stopPropagation();
          if (typeof window.xhandleDesktop?.openExternal !== 'function') return;
          event.preventDefault();
          setOpenError(false);
          try {
            await window.xhandleDesktop.openExternal(href);
          } catch {
            setOpenError(true);
          }
        }}>
        {label}
      </a>
      {openError && <div role="alert">Couldn’t open GitHub in your browser.</div>}
    </>
  );
}

export default function ArchitectureSourceLinks({sources, repository}) {
  const links = new Map();
  for (const source of sources) {
    if (!source) continue;
    const href = resolveGitHubSourceUrl(source, repository);
    const key = JSON.stringify([source.filePath || '', source.functionName || '', String(source.startLine || '')]);
    const existing = links.get(key);
    if (!existing || (href && !existing.href) || (source.content && !existing.href && !existing.source.content) ||
        (href && source.commitSha && !existing.source.commitSha && !existing.source.sourceUrl)) {
      links.set(key, {source, href});
    }
  }
  if (!links.size) return null;
  return (
    <div style={{marginTop: 6}}>
      <div style={{fontWeight: 700, color: 'var(--text)', marginBottom: 4}}>Source Links</div>
      <div style={{display: 'grid', gap: 4}}>
        {[...links].slice(0, 8).map(([key, link]) => <SourceLink key={key} {...link}/>)}
      </div>
    </div>
  );
}
