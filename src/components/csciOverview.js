import {architectureRowScopes,architectureEndpointResolver,architectureScopeKey} from './architectureSceneScope';

export const CSCI_OVERVIEW_PAGE_SIZE = 24;
export const csciOverviewStorageKey = (storageKey, firstGroup) => `${storageKey || 'diagram'}:csci-overview:interfaces:${firstGroup || 'empty'}`;
export const CSCI_OVERVIEW_LAYOUT_FIELDS = ['', ':groups:v1', ':manual:v1', ':element-sizes:v1',
  ':edge-aggregation:v1', ':edge-routing:v1', ':comments:v1', ':initial-layout:v1', ':safety-highlights:v1'];

function compact(text, limit) {
  const value = text.replace(/\s+/g, ' ').trim();
  return value.length > limit ? value.slice(0, limit - 1).trimEnd() + '…' : value;
}

function interfaceLabel({ examples, count }) {
  if (!examples?.length) return count === 1 ? '1 relationship' : count + ' relationships';
  if (examples.length === 1) return compact(examples[0], 44) + (count > 1 ? ' ×' + count : '');
  const combined = examples.join(' · ');
  return combined.length <= 48 && examples.length === count
    ? combined
    : compact(examples[0], 32) + ' +' + (count - 1);
}

export function csciOverviewGraph(groups, allGroups, interfaces) {
  const visible = new Set(groups.map(group => group.key));
  const names = new Map();
  for (const { key } of allGroups) {
    const name = JSON.parse(key)[1];
    names.set(name, (names.get(name) || 0) + 1);
  }
  const labels = Object.fromEntries(groups.map(({ key }) => {
    const [parent, name] = JSON.parse(key);
    return ['n:' + key, names.get(name) > 1 ? name + ' · ' + parent : name];
  }));
  const rows = [], isolated = new Set(visible);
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
  for (const key of isolated) rows.push({ fromFunction: key, toFunction: '', controlAction: '' });
  return { boundary, rows, labels, visible };
}

// Summarize saved allocations without constructing the detailed function graph.
export async function scanCsciOverview(rows, {signal} = {}) {
  const groups=new Map(), interfaces=new Map();
  const resolve=architectureEndpointResolver(rows);
  for(let index=0;index<rows.length;index++) {
    if(signal?.aborted)return null;
    const row=rows[index], scopes=architectureRowScopes(row, resolve);
    for(const scope of scopes) {
      if(!groups.has(scope.key))groups.set(scope.key,{...scope,count:0,descriptions:new Set(),incoming:0,outgoing:0});
      groups.get(scope.key).count++;
    }
    const endpoints={};
    for(const side of ['from','to']) {
      if(!row[side+'Function'] && !row[side])continue;
      const allocation=resolve(row, side);
      const key=architectureScopeKey(allocation);
      endpoints[side]=key;
      const description=String(allocation.descriptions?.csci || '').trim();
      if(description && groups.get(key).descriptions.size<2)groups.get(key).descriptions.add(description);
    }
    if(endpoints.from && endpoints.to && endpoints.from!==endpoints.to && ![endpoints.from,endpoints.to].some(key=>JSON.parse(key)[1]==='Unassigned CSCI')) {
      const key=JSON.stringify([endpoints.from,endpoints.to]);
      if(!interfaces.has(key))interfaces.set(key,{key,source:endpoints.from,target:endpoints.to,count:0,examples:new Set()});
      const connection=interfaces.get(key);connection.count++;
      const action=String(row.action || row.controlAction || '').trim();
      if(action && connection.examples.size<8)connection.examples.add(action);
      groups.get(endpoints.from).outgoing++;groups.get(endpoints.to).incoming++;
    }
    if((index+1)%2048===0)await new Promise(resolve=>setTimeout(resolve,0));
  }
  return {groups:[...groups.values()].map(group=>({...group,descriptions:[...group.descriptions]})),interfaces:[...interfaces.values()].map(connection=>({...connection,examples:[...connection.examples]}))};
}

export function csciDefinition(group) {
  return group.descriptions?.length===1 ? group.descriptions[0]
    : group.descriptions?.length>1 ? 'Multiple saved descriptions — needs review.' : 'Needs definition';
}
