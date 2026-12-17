import React, {useMemo} from 'react';
import ProjectDiagram from './LiteSummaryDiagramReactFlow';

function compact(text, limit) {
  const value = text.replace(/\s+/g, ' ').trim();
  return value.length > limit ? value.slice(0, limit - 1).trimEnd() + '…' : value;
}

function interfaceLabel({examples, count}) {
  const total = count === 1 ? '1 relationship' : count + ' relationships';
  if (!examples?.length) return total;
  if (examples.length === 1) return compact(examples[0], 44) + (count > 1 ? ' ×' + count : '');
  const combined = examples.join(' · ');
  return combined.length <= 48 && examples.length === count
    ? combined
    : compact(examples[0], 32) + ' +' + (count - 1);
}

export default function CsciOverviewDiagram({groups, allGroups = groups, interfaces, choose, storageKey}) {
  const model = useMemo(() => {
    const visible = new Set(groups.map(group => group.key));
    const names = new Map();
    for (const {key} of allGroups) {
      const name = JSON.parse(key)[1];
      names.set(name, (names.get(name) || 0) + 1);
    }
    const labels = Object.fromEntries(groups.map(({key}) => {
      const [parent, name] = JSON.parse(key);
      return ['n:' + key, names.get(name) > 1 ? name + ' · ' + parent : name];
    }));

    // The overview owns one node per CSCI. Keep the detailed graph intact
    // for drill-down and give this projection its own saved layout.
    const rows = [];
    const isolated = new Set(visible);
    let boundary = 0;
    for (const edge of interfaces) {
      const from = visible.has(edge.source), to = visible.has(edge.target);
      if (from !== to) boundary++;
      if (!from || !to || edge.source === edge.target) continue;
      rows.push({
        fromFunction: edge.source, toFunction: edge.target,
        controlAction: interfaceLabel(edge), controlDetails: edge.examples?.join('\n'),
      });
      isolated.delete(edge.source);
      isolated.delete(edge.target);
    }
    for (const key of isolated) rows.push({fromFunction: key, toFunction: '', controlAction: ''});
    return {boundary, rows, labels, visible};
  }, [groups, allGroups, interfaces]);
  return <>
    {groups.length > 0 && <span className="csci-overview-boundary">
      {interfaces.length === 0
        ? 'No interfaces between CSCIs are recorded.'
        : 'Arrows show exchanges between CSCIs.'}
      {model.boundary > 0 && ` ${model.boundary} off-page interface${model.boundary === 1 ? '' : 's'}.`}
      {' Select a CSCI to see its functions.'}
    </span>}
    <div className="csci-overview-graph" aria-label="CSCI interface diagram">
      <ProjectDiagram key={JSON.stringify([...model.visible])}
        rows={model.rows} nodeLabels={model.labels} subsystemEndpoints
        storageKey={`${storageKey || 'diagram'}:csci-overview:interfaces:${groups[0]?.key || 'empty'}`}
        cleanOnceKey="initial-csci-overview-v1" layoutOnly
        onInspectElement={element => {
          if (element.type !== 'node' || !element.id.startsWith('n:')) return;
          const key = element.id.slice(2);
          if (model.visible.has(key)) choose(key);
        }}/>
    </div>
  </>;
}
