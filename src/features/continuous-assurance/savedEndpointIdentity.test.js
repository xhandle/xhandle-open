import {endpointKey,indexSavedEndpoints} from './savedEndpointIdentity';
const self = overrides => ({fromFile:'src/helper.js',toFile:'src/helper.js',from:'helper',to:'helper',
  fromNodeId:'source-id',toNodeId:'target-id',traceId:'original-trace',classificationPolicyVersion:3,...overrides});
const index = rows => indexSavedEndpoints(async function*(){for (const row of rows) yield [row];},new Set([endpointKey(self(),'from')]));

test('resolves proven self-reference aliases without mutating saved identities',async()=>{
  const rows=[self()],copy=JSON.parse(JSON.stringify(rows));
  const result=await index(rows);
  expect(result.nodes.get(endpointKey(self(),'from'))).toBe('source-id');
  expect(result.aliases[0]).toMatchObject({nodeIds:['source-id','target-id'],witnesses:[{traceId:'original-trace'}]});
  expect(rows).toEqual(copy);
});

test.each([
  [self(),self({from:'another',fromNodeId:'source-id',toNodeId:'target-id'})],
  [self(),self({fromNodeId:'third-id',to:'other',toNodeId:'other-id'})],
  [self({relationshipEvidence:{from:'scopeA.helper',to:'scopeB.helper'}})],
  [self(),self({from:'another',fromNodeId:'other-id',toNodeId:'target-id',relationshipEvidence:{to:'scopeB.helper'}})],
])('rejects unrelated IDs, reused IDs and different semantic symbols',async(...rows)=>{
  expect((await index(rows)).nodes.get(endpointKey(self(),'from'))).toBe(null);
});

test('historical self-reference remains evidence for active downstream aliases',async()=>{
  const rows=[self({lineage:{status:'historical'}}),
    self({to:'other',toNodeId:'other-id'}),self({from:'other',fromNodeId:'other-id'})];
  expect((await index(rows)).aliases).toHaveLength(1);
});

test('an unconnected third identity is not absorbed by a proven pair',async()=>{
  const result=await index([self(),self({from:'other',fromNodeId:'other-id',toNodeId:'third-id'})]);
  expect(result.aliases).toEqual([]);
  expect(result.nodes.get(endpointKey(self(),'from'))).toBe(null);
});
