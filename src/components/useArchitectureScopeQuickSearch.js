import {useEffect} from 'react';
import {QUICK_SEARCH_COLLECT, filterSearchEntries, isSearchVisible} from './quickSearchUtils';
import {architectureRowScopes} from './architectureSceneScope';

// Search the source model on demand without constructing hidden diagram nodes.
// Bound results and yield between source blocks, using the shared Quick Search UI.
export async function searchArchitectureScopes({rows, groups, query, signal, storageKey, openScope, openTarget, available = () => true}) {
  const found = [], seen = new Set();
  const add = entry => {
    if (found.length < 200 && !seen.has(entry.id) && filterSearchEntries([entry], query).length) {seen.add(entry.id);found.push(entry);}
  };
  let groupIndex=0, groupDeadline=performance.now()+8;
  for (const group of groups || []) {
    if (signal?.aborted || !available()) return [];
    add({id: `${storageKey}:scope:${group.key}`, kind: 'CSCI', label: group.label, text: `${group.count} relationships`,
      activate: () => available() && openScope(group.key)});
    if (found.length >= 200) return found;
    if (++groupIndex % 256 === 0 && performance.now() >= groupDeadline) {
      await new Promise(resolve => setTimeout(resolve, 0));
      groupDeadline=performance.now()+8;
    }
  }
  for (let index = 0; index < rows.length && found.length < 200; index++) {
    if (signal?.aborted || !available()) return [];
    const row = rows[index], context = architectureRowScopes(row).map(group => group.label).join(' · ');
    for (const side of ['from', 'to']) {
      const label = row[`${side}Function`] || row[side];if (!label) continue;
      const nodeId = row[`${side}NodeId`] || `n:${label}`;
      add({id: `${storageKey}:scope-node:${nodeId}`, kind: 'Diagram node', label, text: `${context} ${row[`${side}Details`] || ''}`,
        activate: () => available() && openTarget({type: 'node', nodeId, traceId: row.traceId, rowIndex: index})});
    }
    const edgeId = row.edgeId || `e:${row.fromNodeId || `n:${row.fromFunction}`}->${row.toNodeId || `n:${row.toFunction}`}-${index}`;
    add({id: `${storageKey}:scope-edge:${edgeId}`, kind: 'Diagram connection', label: row.controlAction || row.action || 'Connection',
      text: `${row.fromFunction || row.from} → ${row.toFunction || row.to} ${context} ${row.controlDetails || ''}`,
      activate: () => available() && openTarget({type: 'edge', edgeId, traceId: row.traceId, rowIndex: index})});
    if ((index + 1) % 512 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return signal?.aborted || !available() ? [] : found;
}

export default function useArchitectureScopeQuickSearch({hostRef, rows, groups, storageKey, openScope, openTarget}) {
  useEffect(() => {
    let live = true;
    const available = () => live && isSearchVisible(hostRef.current);
    const collect = event => {
      if (!available()) return;
      // Browsing stays small. Typing searches every scope and off-page source.
      for (const group of (groups || []).slice(0, 100)) event.detail.entries.push({
        id: `${storageKey}:scope:${group.key}`, kind: 'CSCI', label: group.label, text: `${group.count} relationships`,
        navigator: {group: 'CSCI', context: 'Architecture', identity: group.key},
        activate: () => available() && openScope(group.key),
      });
      event.detail.providers?.push((query, signal) => searchArchitectureScopes({rows, groups: groups?.slice(100), storageKey, query, signal, openScope, openTarget, available}));
    };
    window.addEventListener(QUICK_SEARCH_COLLECT, collect);
    return () => {live = false;window.removeEventListener(QUICK_SEARCH_COLLECT, collect);};
  }, [hostRef, rows, groups, storageKey, openScope, openTarget]);
}
