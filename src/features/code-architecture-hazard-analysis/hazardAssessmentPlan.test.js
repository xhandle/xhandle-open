import {createHazardAssessmentPlan,assertEagerHazardCapacity} from './hazardAssessmentPlan';
import {buildCodeArchitectureHazardInput,prepareCodeArchitectureHazardInput,CODE_ARCHITECTURE_STPA_GUIDE_PHRASES as phrases} from './codeArchitectureHazardUtils';
const contexts=Array.from({length:8},(_,index)=>({id:`scenario-${index}`,scenario:`Synthetic scenario ${index}`,mode:'Automatic',conditions:'Synthetic conditions',assumptions:'Synthetic assumption'}));
const source=index=>({traceId:`trace-${index}`,fromNodeId:`from-${index}`,toNodeId:`to-${index}`,edgeId:`edge-${index}`,from:`Producer ${index}`,action:'Send status',to:'Consumer',hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual',relationshipEvidence:{fromFile:'synthetic.js',text:'if (ready) send(status);'},codeEvidence:{files:[{filePath:'synthetic.js',content:'if (ready) send(status);'}]}});
it('represents the full product without allocating assessment rows; keeps exact ordinal identities and complete evidence',()=>{
 const sources=Array.from({length:121000},(_,index)=>source(index));
 const plan=createHazardAssessmentPlan(sources,phrases,contexts);
 expect(plan.total).toBe(6776000);
 expect(plan.sourceCount).toBe(121000);
 for(const offset of [0,55,56,255,6775744,6775999]){
  const rows=plan.read(offset);
  expect(rows.length).toBeLessThanOrEqual(256);
  rows.forEach((row,index)=>{
   const ordinal=offset+index,original=sources[Math.floor(ordinal/56)];
   expect(row.traceId).toBe(original.traceId);
   expect(row.guidePhrase).toBe(phrases[Math.floor(ordinal/8)%7]);
   expect(row.operationalContextId).toBe(contexts[ordinal%8].id);
   expect(row.relationshipEvidence).toBe(original.relationshipEvidence);
   expect(row.codeEvidence).toBe(original.codeEvidence);
  });
 }
 expect(()=>plan.read(0,6776000)).toThrow(RangeError);
 expect(()=>assertEagerHazardCapacity(plan.total)).toThrow(expect.objectContaining({code:'HAZARD_CAPACITY_UNSUPPORTED',totalAssessments:6776000}));
});
it.each(['STPA-Textbook','STPA-Scenario','HARA'])('bounded production preparation matches legacy sheets, trace identities and scenario order for %s',async method=>{
 const options={cbaRows:[source(0),source(1)],operationalContexts:contexts,method};
 const legacy=buildCodeArchitectureHazardInput(options);
 const compact=buildCodeArchitectureHazardInput({...options,materialize:false});
 expect(compact.tableRows).toEqual([]);
 expect(compact.sheets['Functional Decomposition']).toHaveLength(1);
 expect(compact.assessmentPlan.read(0)).toEqual(legacy.tableRows);
 expect(await prepareCodeArchitectureHazardInput(options)).toEqual(legacy);
});
it('yields before expansion and cancels without consuming another batch',async()=>{
 const controller=new AbortController();
 const plan=createHazardAssessmentPlan([source(0),source(1)],phrases,contexts);
 let count=0;
 await expect((async()=>{for await(const batch of plan.batches({signal:controller.signal,batchSize:13})){count+=batch.rows.length;controller.abort();}})()).rejects.toMatchObject({name:'AbortError'});
 expect(count).toBe(13);
 await expect(prepareCodeArchitectureHazardInput({cbaRows:[source(0)]},{signal:controller.signal})).rejects.toMatchObject({name:'AbortError'});
});
it('covers every ordinal exactly once across non-divisible batches and resume boundaries',async()=>{
 const plan=createHazardAssessmentPlan([source(0),source(1),source(2)],phrases,contexts);
 let next=19;
 for await(const batch of plan.batches({offset:19,batchSize:31})){
  expect(batch.offset).toBe(next);
  expect(batch.rows).toEqual(plan.read(next,31));next+=batch.rows.length;
 }
 expect(next).toBe(168);
});

it('cooperative source preparation preserves ordinals across excluded rows and chunk boundaries',async()=>{
 const {prepareCompactCodeArchitectureHazardInput}=require('./codeArchitectureHazardUtils');
 const rows=Array.from({length:193},(_,i)=>({...source(i),...(i%9===0?{hazardAnalysisEligibility:'Exclude'}:{})}));
 const options={cbaRows:rows,operationalContexts:contexts};
 const expected=buildCodeArchitectureHazardInput({...options,materialize:false});
 const phases=[];
 const actual=await prepareCompactCodeArchitectureHazardInput(options,{onProgress:event=>phases.push(event.phase)});
 const {assessmentPlan,preparationTimings,...body}=actual;
 const {assessmentPlan:expectedPlan,...expectedBody}=expected;
 expect(body).toEqual(expectedBody);
 expect(assessmentPlan.total).toBe(expectedPlan.total);
 for(let offset=0;offset<assessmentPlan.total;offset+=256)expect(assessmentPlan.read(offset)).toEqual(expectedPlan.read(offset));
 expect(phases).toEqual(expect.arrayContaining(['trace-normalization','source-conversion','source-fingerprint']));
 expect(preparationTimings.sourceMs).toBeGreaterThan(0);
 expect(preparationTimings.expansionMs).toBe(0);
});

it('services cancellation during fingerprinting before scenario expansion',async()=>{
 const {prepareCompactCodeArchitectureHazardInput}=require('./codeArchitectureHazardUtils');
 const controller=new AbortController();let timerRan=false;
 const row={...source(0),codeEvidence:{files:[{filePath:'synthetic.js',content:'x'.repeat(1024*1024)}]}};
 const promise=prepareCompactCodeArchitectureHazardInput({cbaRows:[row],operationalContexts:contexts},{signal:controller.signal,onProgress:event=>{
  if(event.phase==='source-fingerprint' && event.completed===0)setTimeout(()=>{timerRan=true;controller.abort();},0);
 }});
 await expect(promise).rejects.toMatchObject({name:'AbortError'});
 expect(timerRan).toBe(true);
});
