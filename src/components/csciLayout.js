import { compactArchBoxSize } from './architectureNodeStyle';

function box(node) {
  const fallback = compactArchBoxSize(node.data.label, 'subsystem');
  return {
    width: node.data.customSize?.width || node.width || fallback.width,
    height: node.data.customSize?.height || node.height || fallback.height,
  };
}

// Score the actual fitted scale, including gutters for routing. Pages have at most 24 items.
export function arrangeCsciNodes(nodes, edges, viewport) {
  if (!nodes.length) return [];
  const sizes = nodes.map(box);
  const width = Math.max(...sizes.map(s => s.width));
  const height = Math.max(...sizes.map(s => s.height));
  const dx = width + 184, dy = height + 150;
  const aspect = viewport?.width && viewport.height ? viewport.width / viewport.height : 1.8;
  let columns = 1, best = -Infinity;
  for (let c = 1; c <= nodes.length; c++) {
    const rows = Math.ceil(nodes.length / c);
    const scale = Math.min(aspect / (width + (c - 1) * dx), 1 / (height + (rows - 1) * dy));
    const score = scale * (nodes.length / (rows * c)) ** 0.25;
    if (score > best) { best = score; columns = c; }
  }
  const ids = new Map(nodes.map((n, i) => [n.id, i]));
  const links = edges.filter(e => ids.has(e.source) && ids.has(e.target))
    .map(e => [ids.get(e.source), ids.get(e.target)]);
  const slots = nodes.map((_, i) => ({ x: i % columns, y: Math.floor(i / columns) }));
  // Shorten frequent paths and discourage long routes through intervening boxes.
  // A small direction penalty breaks ties in favor of left-to-right flow.
  function cost() {
    let total = 0;
    for (const [a,b] of links) {
      const x = slots[b].x - slots[a].x, y = slots[b].y - slots[a].y;
      total += x*x + y*y + (x < 0 ? 0.25 : 0) + (Math.max(Math.abs(x),Math.abs(y)) > 1 ? 2 : 0);
    }
    return total;
  }
  let min = cost();
  for (let pass = 0; pass < nodes.length; pass++) {
    let improved = false;
    for (let i = 0; i < slots.length; i++) for (let j = i+1; j < slots.length; j++) {
      [slots[i],slots[j]] = [slots[j],slots[i]];
      const next = cost();
      if (next < min) { min = next; improved = true; }
      else [slots[i],slots[j]] = [slots[j],slots[i]];
    }
    if (!improved) break;
  }
  return nodes.map((n,i) => ({...n, position: {
    x: Math.round(slots[i].x * dx + (width - sizes[i].width)/2),
    y: Math.round(slots[i].y * dy + (height - sizes[i].height)/2),
  }}));
}

// Route through a free row or column gutter. Leave user-edited routes alone.
export function routeCsciEdges(nodes, edges) {
  const boxes = nodes.map(n => {
    const {width, height} = box(n);
    return {id:n.id, x:n.position.x+width/2, y:n.position.y+height/2, width, height};
  });
  const byId = new Map(boxes.map(b => [b.id,b]));
  const occupied = new Set();
  return edges.map(e => {
    const a = byId.get(e.source), b = byId.get(e.target);
    if (!a || !b || e.type !== 'manualOrthogonal' || e.data?.manualRoute) return e;
    const dx = b.x-a.x, dy = b.y-a.y;
    const horizontal = Math.abs(dx) > 1 && (Math.abs(dy) < 1 || Math.abs(dx)/a.width < Math.abs(dy)/a.height);
    const axis = horizontal ? 'x' : 'y', other = horizontal ? 'y' : 'x';
    const size = horizontal ? 'width' : 'height';
    const distance = b[axis]-a[axis];
    if (Math.abs(distance) < (a[size]+b[size])/2 + 60) return e;
    const forward = distance > 0;
    const lo = forward ? a : b, hi = forward ? b : a;
    const between = boxes.filter(n => n[axis] > lo[axis]+1 && n[axis] < hi[axis]-1);
    let start = horizontal ? 'right' : 'bottom', end = horizontal ? 'left' : 'top';
    let corridor = (lo[axis]+hi[axis])/2;
    let routeAxis = axis;
    if (between.length && Math.abs(a[other]-b[other]) < 1) {
      // Go around the intermediate nodes rather than cutting straight through them.
      routeAxis = other;
      const outer = a[other] <= (Math.min(...boxes.map(n=>n[other]))+Math.max(...boxes.map(n=>n[other])))/2;
      start = end = horizontal ? (outer ? 'top':'bottom') : (outer ? 'left':'right');
      corridor = a[other] + (outer ? -1:1) * (Math.max(...boxes.map(n=>horizontal?n.height:n.width))/2 + 44);
    } else if (between.length) {
      // A diagonal spanning several rows and columns needs an extra turn.
      const across = Math.max(...boxes.map(n => n.width))/2 + 54;
      const down = Math.max(...boxes.map(n => n.height))/2 + 54;
      const signX = Math.sign(dx), signY = Math.sign(dy);
      return {...e, sourceHandle:(signX>0?'right':'left')+'-source-1',
        targetHandle:(signX>0?'left':'right')+'-target-1',
        data:{...e.data, manualRoute:{axis:'y', corridor:a.y+signY*down,
          sourceOffset:signX*(across-a.width/2-40),targetOffset:-signX*(across-b.width/2-40)}}};
    }
    if (!forward) [start,end] = [end,start];
    function port(n,side,delta,type) {
      const wide = side==='top'||side==='bottom';
      const order = wide ? [2,1,3,0,4] : [1,0,2];
      if (delta) {
        order.sort((i,j)=>delta>0 ? j-i : i-j);
      }
      const key = n.id+'|'+side;
      const index = order.find(i=>!occupied.has(key+i)) ?? order[0];
      occupied.add(key+index);
      return side+'-'+type+'-'+index;
    }
    const delta = b[routeAxis==='x'?'y':'x']-a[routeAxis==='x'?'y':'x'];
    return {...e, sourceHandle:port(a,start,delta,'source'), targetHandle:port(b,end,-delta,'target'),
      data:{...e.data,manualRoute:{axis:routeAxis,corridor:corridor + Math.sign(delta)*12}}};
  });
}
