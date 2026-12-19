import {focusReview,portOwners,overviewBatches,reviewBatches} from './focusedReview';

test('retains every priority item and samples across routine groups deterministically',()=>{
  const values=[1,3,4,2,6,7,8];
  expect(focusReview(values,x=>x>=7,x=>x%2,2)).toEqual([1,4,7,8]);
  expect(focusReview(values,()=>false,x=>x%2,20)).toEqual(values);
});

test('shared config evidence does not establish ownership of a port operation',()=>{
  const ports=[{role:'owner',useRole:'user',refs:[1,2,3]}];
  const owners=portOwners(ports,[{evidence:{kind:'interface'}},{evidence:{kind:'config'}}]);
  expect([...owners]).toEqual([[1,new Set(['owner','user'])]]);
});

test('oversized overview partitions preserve every behavior, flow and isolated name',()=>{
  const original={
    catalog:[['Input','Sampling',Array.from({length:3100},(_,i)=>'Observe measurement '+i)]],
    flows:[['Input to Storage',123]],
    disconnected:Array.from({length:1200},(_,i)=>'Isolated role '+i)
  };
  const parts=overviewBatches(original);
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.every(p=>p.partial && JSON.stringify(p).length<=50000)).toBe(true);
  expect(parts.flatMap(p=>p.catalog.flatMap(c=>c[2]))).toEqual(original.catalog[0][2]);
  expect(parts.flatMap(p=>p.flows)).toEqual(original.flows);
  expect(parts.flatMap(p=>p.disconnected)).toEqual(original.disconnected);
  const small={catalog:[],flows:[],disconnected:[]};
  expect(overviewBatches(small)).toEqual([small]);
});

test('counts serialized role context and escapes when partitioning review batches',()=>{
  const ids=Array.from({length:100},(_,i)=>i);
  const batches=reviewBatches(ids,rows=>({rows,context:'"'.repeat(rows.length*4)}),100);
  expect(batches.every(x=>JSON.stringify(x).length<=100)).toBe(true);
  expect(batches.flatMap(x=>x.rows)).toEqual(ids);
  expect(()=>reviewBatches(['oversized'],undefined,4)).toThrow(/exceeds/);
});
