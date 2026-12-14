import {architectureRowScopes,architectureEndpointResolver} from './architectureSceneScope';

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
      const key=JSON.stringify([String(allocation.subsystem || '').trim() || 'Unassigned subsystem',String(allocation.csci || '').trim() || 'Unassigned CSCI']);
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
