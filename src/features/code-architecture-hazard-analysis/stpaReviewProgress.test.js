import {stpaReviewProgress,codeHazardActivityDetail} from './stpaReviewProgress';
test('review stages show real counters and timing without a fabricated percentage',()=>{
 const value={status:'running',metrics:{reviewPhase:'analyzing',elapsedMs:125000,lastActivityAt:10000,analysisCalls:26,changedRecords:0,genericFallbackInitial:50,genericFallbackRemaining:50,interfaceReview:{required:200,verified:0}}};
 const first=stpaReviewProgress(value,250,45000);
 expect(first).toMatchObject({step:0,total:0,indeterminate:true,statusLabel:'Analyzing'});expect(first.message).toContain('26 data operations');expect(first.message).toContain('0 assessment updates saved');expect(first.message).not.toContain('interface checks');
 expect(first.progressLabel).toContain('Elapsed 2m 5s');expect(first.progressLabel).toContain('Last recorded activity 35s ago');expect(first.message).not.toContain('%');
 const later=stpaReviewProgress({...value,metrics:{...value.metrics,elapsedMs:145000}},250,65000);expect(later.progressLabel).toContain('55s ago');expect(later.message).toBe(first.message);
 expect(codeHazardActivityDetail(first)).toEqual({indeterminate:true,statusLabel:'Analyzing',progressLabel:first.progressLabel});
});
test('stages can move back to corrections without stale completion and CLI completion still waits for saving',()=>{
 for(const [phase,label] of [['correcting','Correcting'],['verifying','Verifying'],['reconciling','Reconciling']])expect(stpaReviewProgress({metrics:{reviewPhase:phase}}).statusLabel).toBe(label);
 expect(stpaReviewProgress({status:'pending',metrics:{reviewPhase:'correcting'}}).statusLabel).toBe('Waiting');
 expect(stpaReviewProgress({status:'complete',metrics:{reviewPhase:'complete'}}).statusLabel).toBe('Saving');
 expect(codeHazardActivityDetail({step:3,total:10})).toMatchObject({indeterminate:false,statusLabel:undefined,progressLabel:undefined});
});
