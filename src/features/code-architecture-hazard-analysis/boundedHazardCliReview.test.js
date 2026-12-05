import 'fake-indexeddb/auto';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {packageFixture} from '../../lib/claudeCodeStpaReviewFixture.cjs';
import {openBoundedHazardStore} from './boundedHazardStore';
import {reviewBoundedHazardsWithCli} from './boundedHazardCliReview';
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
test('CLI pages commit with their resume cursor and preserve required source and analyst fields',async()=>{
 const pkg=packageFixture(),rows=pkg.rows.map((row,i)=>({...row,id:`HA-${i+1}`,cells:{...row.cells,'Raw Analysis Row ID':`HA-${i+1}`},assessment:{id:`HA-${i+1}`,applicable:'Yes'}}));
 const store=await openBoundedHazardStore({name:'cli-test-'+Math.random()});try{
  await store.begin({id:'run',identity:'cli',scope:'scope',total:rows.length,sourceCount:1,metadata:{requiresCliReview:true}});await store.commitSources('run',0,[{traceId:'synthetic'}]);await store.commitPage('run',0,rows);
  await store.editCells('run',0,{'Safety Constraint':'The controller shall retain this analyst value.'},{expectedRevision:0});let uploaded;
  const request=jest.fn(async(path,options)=>{
   if(path==='/ordinal')return {jobId:'synthetic-job',progress:{rows:0,sources:0}};
   if(path.includes('/sources/'))return {};
   if(path.includes('/rows/0')){uploaded=options.body.rows;return {};}
   if(path.endsWith('/start'))return {};
   if(path==='/job/synthetic-job')return {status:'complete',totalOrdinals:rows.length,metrics:{analysisCalls:1}};
   if(path.includes('/rows?'))return {rows:uploaded.map((row,ordinal)=>({...row,ordinal,cells:{...row.cells,'Causal Factor':'Synthetic reviewed causal factor.'}}))};
   throw Error(path);
  });
  const result=await reviewBoundedHazardsWithCli({store,id:'run',request});expect(result.metadata.cliReview).toMatchObject({status:'complete',applied:rows.length,basisRevision:2});
  await store.publish('run');const saved=await store.readPage('run');expect(saved[0].cells['Safety Constraint']).toBe('The controller shall retain this analyst value.');expect(saved[0].assessment.causalFactor).toBe('Synthetic reviewed causal factor.');
  expect(uploaded[0].cells['Control Action']).toBe(rows[0].cells['Control Action']);
 }finally{store.close();}
});
