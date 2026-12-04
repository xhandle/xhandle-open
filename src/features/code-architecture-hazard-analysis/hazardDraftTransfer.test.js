import {assertDraftScope,draftTransferPages,draftReceiver,DRAFT_MESSAGE_BYTES,DRAFT_INPUT_BYTES,DRAFT_OUTPUT_BYTES,DRAFT_SCOPE_MESSAGE} from './hazardDraftTransfer';
test('large strings cross the worker boundary as bounded pages without losing data',async()=>{
 const input={options:{cbaRows:[{description:'synthetic '.repeat(80000)}]},headers:['Function']};
 const receiver=draftReceiver(DRAFT_INPUT_BYTES);let count=0;
 for await(const tokens of draftTransferPages(input,DRAFT_INPUT_BYTES)){
  expect(JSON.stringify(tokens).length*2).toBeLessThanOrEqual(DRAFT_MESSAGE_BYTES+2);
  receiver.add(tokens);count++;
 }
 expect(count).toBeGreaterThan(1);expect(receiver.finish()).toEqual(input);
});
test('oversized scopes and repeated scenario text are rejected before expansion',()=>{
 expect(()=>assertDraftScope({options:{cbaRows:new Array(120000),method:'STPA'}})).toThrow(DRAFT_SCOPE_MESSAGE);
 expect(()=>assertDraftScope({options:{cbaRows:new Array(100),operationalContexts:[{scenario:'x'.repeat(50000)}]}})).toThrow(DRAFT_SCOPE_MESSAGE);
 expect(()=>assertDraftScope({options:{cbaRows:[{}],method:'STPA'}})).not.toThrow();
});
test('both sides enforce budgets rather than retaining an unbounded draft',async()=>{
 await expect((async()=>{for await(const page of draftTransferPages({text:'x'.repeat(10000)},1000))void page;})()).rejects.toThrow(DRAFT_SCOPE_MESSAGE);
 const receiver=draftReceiver(100);expect(()=>receiver.add([['string'],['text','x'.repeat(DRAFT_OUTPUT_BYTES/100)]])).toThrow(DRAFT_SCOPE_MESSAGE);
});
