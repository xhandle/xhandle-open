import { arrangeCsciNodes, routeCsciEdges } from './csciLayout';

const nodes = Array.from({length:9},(_,i)=>({id:String(i),data:{label:'Group '+i},width:320,height:128}));
const connections = nodes.slice(1).map(n=>({source:'0',target:n.id,type:'manualOrthogonal'}));
const wide={width:1050,height:560};

test('a connected overview uses both axes and places the hub in the center',()=>{
  const layout=arrangeCsciNodes(nodes,connections,wide);
  for(const axis of ['x','y']){
    const values=[...new Set(layout.map(n=>n.position[axis]))].sort((a,b)=>a-b);
    expect(values).toHaveLength(3);
    expect(layout[0].position[axis]).toBe(values[1]);
  }
  expect(arrangeCsciNodes(layout,connections,wide)).toEqual(layout);
});

test('portrait, disconnected nodes and custom sizes fit without overlapping',()=>{
  const input=nodes.map((n,i)=>i===1?{...n,width:520,height:250}:n);
  const layout=arrangeCsciNodes(input,[],{width:500,height:900});
  expect(new Set(layout.map(n=>n.position.y)).size).toBeGreaterThan(3);
  for(const [i,a] of layout.entries())for(const b of layout.slice(i+1)){
    expect(a.position.x+a.width < b.position.x || b.position.x+b.width < a.position.x ||
      a.position.y+a.height < b.position.y || b.position.y+b.height < a.position.y).toBe(true);
  }
});

test('long links use a gutter and user-edited routes keep their geometry',()=>{
  const layout=arrangeCsciNodes(nodes,[],wide);
  const manual={...connections[1],data:{manualRoute:{axis:'x',corridor:15}}};
  const [long,kept]=routeCsciEdges(layout,[connections[1],manual]);
  expect(long.data.manualRoute.axis).toBe('y');
  expect(long.data.manualRoute.corridor).toBeLessThan(layout[1].position.y);
  expect(kept).toBe(manual);
});
