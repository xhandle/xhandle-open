import {responsibilityContext} from './scenarioStpaResponsibilities';

const row={functionalModel:{},fromFunction:'Reader',fromDetails:'Read 測定 values',toFunction:'Monitor',
  toDetails:'Display approved values',fromNodeId:'r',toNodeId:'m'};
test('supplement fits spare UTF-8 bytes exactly or is omitted in full',()=>{
  const visible=new Map([[5,row],[101,row]]);
  const value=responsibilityContext(visible,2000);
  expect(value.count).toBe(2);
  expect(value.bytes).toEqual(Buffer.byteLength(value.prefix));
  expect(responsibilityContext(visible,value.bytes)).toEqual(value);
  expect(responsibilityContext(visible,value.bytes-1).prefix).toBe('');
  expect(responsibilityContext(new Map([[5,{...row,fromDetails:'x'.repeat(13000)}]]),50000).prefix).toBe('');
});
test('distinguishes identical functions across sources and ignores raw implementation rows',()=>{
  const visible=new Map([[2,row],[3,{...row,sourceConnectionId:'other'}],[4,{...row,functionalModel:null,fromDetails:'raw only'}]]);
  const value=responsibilityContext(visible,2000);
  expect(value.count).toBe(4);
  expect(value.prefix).not.toContain('raw only');
});
