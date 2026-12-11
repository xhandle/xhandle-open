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

const legacyCall = overrides => ({fromFile:'src/client.js',from:'send',fromNodeId:'caller',
  toFile:'src/helper.js',to:'helper',toNodeId:'legacy-target',traceId:'incremental-trace',classificationPolicyVersion:3,
  lineage:{status:'current',observedAtCommit:'a'.repeat(40)},...overrides});

test('legacy cross-file targets join an established identity without rewriting saved rows', async()=>{
  const rows=[self({to:'other',toNodeId:'other'}),legacyCall()],before=JSON.stringify(rows);
  const result=await index(rows);
  expect(result.nodes.get(endpointKey(self(),'from'))).not.toBeNull();
  expect(result.aliases[0]).toMatchObject({reason:'saved-cross-file-update',nodeIds:['legacy-target','source-id']});
  expect(JSON.stringify(rows)).toBe(before);
  expect((await index([...rows].reverse())).aliases[0].canonicalNodeId).toBe(result.aliases[0].canonicalNodeId);
});

test('cross-file recovery composes with self-reference aliases and supports target-only endpoints',async()=>{
  expect((await index([self(),legacyCall()])).aliases[0].nodeIds).toEqual(['legacy-target','source-id','target-id']);
  const result=await index([legacyCall(),legacyCall({toNodeId:'another-target',traceId:'second-trace'})]);
  expect(result.aliases[0].nodeIds).toEqual(['another-target','legacy-target']);
});

test.each([
  {lineage:{observedAtCommit:'invalid'}}, {traceId:null}, {classificationPolicyVersion:2},
  {fromFile:'src/helper.js'}, {relationshipEvidence:{to:'different.scope.helper'}},
])('legacy recovery rejects missing provenance or conflicting semantic identity: %j',async overrides=>{
  expect((await index([self({to:'other',toNodeId:'other'}),legacyCall(overrides)])).nodes.get(endpointKey(self(),'from'))).toBeNull();
});

test('legacy recovery rejects a reused ID and multiple unexplained anchors',async()=>{
  for(const extra of [self({from:'different',fromNodeId:'legacy-target'}),self({to:'other',fromNodeId:'unexplained',toNodeId:'other'})]) {
    expect((await index([self({to:'other',toNodeId:'other'}),legacyCall(),extra])).nodes.get(endpointKey(self(),'from'))).toBeNull();
  }
});
