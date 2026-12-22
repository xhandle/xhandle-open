import {synchronizeFunctionalRows} from './functionalSync';
import {functionalModelIsReady,buildFunctionalModelRows} from '../code-architecture-context/functionalModel';
import {functionalHierarchyIsReady} from '../code-architecture-context/functionalHierarchy';
import {processFunctionalModel} from '../code-architecture-context/testSupport/functionalHierarchyFixture';

const input=['open','store','close'].map((from,index)=>({from,fromFile:from+'.js',to:'store',toFile:'store.js',
  action:'request',controlActionDetails:'Store records',traceId:'r'+index}));
const progress=()=>{};
const process=async rows=>processFunctionalModel(rows,{request:async(prompt,signal,meta)=>{
  if(prompt.includes('Consolidation input: ')){
    const {functions}=JSON.parse(prompt.split('Consolidation input: ')[1]);
    return {responsibilities:functions.map(fn=>({members:[fn.id],name:fn.name,description:fn.description}))};
  }
  return {function:{name:'Perform '+meta.caller.name,description:'Process records',significance:'meaningful'},
    relationships:meta.evidence.map(({index})=>({index,significance:'meaningful',disposition:'interaction',
      target:{name:'Store records',description:'Persist the records'},kind:'data',action:'Request storage',
      description:'Records for storage',rationale:'Exchanges persistent data'}))};
}});
test('refreshes affected callers, reconnects unchanged edges and preserves source order',async()=>{
  const initial=await process(input);
  const changed=initial.map((row,i)=>i===1?{...row,action:'replace'}:row);
  const historical={...changed[0],traceId:'old',lineage:{status:'historical'}};
  changed.push(historical);
  const run=jest.fn(process);
  const {rows,functional}=await synchronizeFunctionalRows(changed,{progress,process:run});
  expect(run.mock.calls[0][0]).toEqual([changed[1]]);
  expect(functional).toEqual({active:3,processed:1});
  expect(rows.at(-1)).toBe(historical);
  expect(rows.map(r=>r.traceId)).toEqual(changed.map(r=>r.traceId));
  expect(rows[0].functionalAbstraction.target.id).toBe(rows[1].functionalAbstraction.source.id);
  expect(functionalModelIsReady(rows)).toBe(true);
  expect(functionalHierarchyIsReady(rows)).toBe(true);
  expect(new Set(buildFunctionalModelRows(rows).flatMap(r=>r.functionalModel.sourceTraceIds))).toEqual(new Set(['r0','r1','r2']));
  await synchronizeFunctionalRows(rows,{progress,process:run});
  expect(run).toHaveBeenCalledTimes(1);
});
test('rejects incomplete processing or reordered evidence',async()=>{
  const initial=await process(input);
  for(const result of [input,initial.slice(1),[...initial].reverse()]){
    await expect(synchronizeFunctionalRows(input,{initialize:true,progress,process:async()=>result})).rejects.toThrow();
  }
});
test('reassesses the remaining edges of a caller that lost an outgoing edge',async()=>{
  const original=await process([...input,{...input[0],to:'close',toFile:'close.js',traceId:'retired'}]);
  const retired={...original[3],lineage:{status:'historical'}};
  const run=jest.fn(process);
  const {rows}=await synchronizeFunctionalRows([...original.slice(0,3),retired],{progress,process:run,affected:[retired]});
  expect(run.mock.calls[0][0]).toEqual([original[0]]);
  expect(rows[3]).toBe(retired);
  expect(functionalModelIsReady(rows)).toBe(true);
});
test('rejects an interaction missing its destination even with matching fingerprints',async()=>{
  const result=await process(input);
  result[0].functionalAbstraction={...result[0].functionalAbstraction,disposition:'interaction',target:null};
  await expect(synchronizeFunctionalRows(input,{initialize:true,progress,process:async()=>result})).rejects.toThrow(/incomplete/);
});
