import { captureHazardSnapshot, createHazardGraphTransport, largeHazardMessage } from './hazardMessageGraph';

test('snapshot isolation retains shared cells, cycles, undefined and prototype-named data', () => {
  const row = ['Hazard'], input = { Summary: [row], HARA: [row], absent: undefined };
  input.self = input;
  Object.defineProperty(input, '__proto__', { enumerable: true, value: { description: 'Source fact' } });
  const snapshot = captureHazardSnapshot(input); row[0] = 'Edited';
  expect(snapshot.Summary[0][0]).toBe('Hazard'); expect(snapshot.Summary[0]).toBe(snapshot.HARA[0]);
  expect(snapshot.self).toBe(snapshot); expect(Object.hasOwn(snapshot, 'absent')).toBe(true);
  expect(snapshot.__proto__).toEqual({ description: 'Source fact' });
  expect(Object.getPrototypeOf(snapshot)).toBe(Object.prototype);
});

test('large graph transfer gives input time, preserves aliases and exposes only completed results', async () => {
  const row = ['Hazard', 'x'.repeat(2048)], sheet = Array.from({ length: 600 }, () => [...row]);
  const input = { Summary: sheet, HARA: sheet }, snapshot = captureHazardSnapshot(input);
  let sender, receiver, result, parts = 0, inFlight = 0, peakInFlight = 0;
  sender = createHazardGraphTransport(message => {
    if (message.graph === 'part') { parts++; inFlight++; peakInFlight = Math.max(peakInFlight, inFlight); }
    queueMicrotask(() => receiver.receive(message));
  }, () => {});
  receiver = createHazardGraphTransport(message => {
    if (message.graph === 'ack') inFlight--;
    queueMicrotask(() => sender.receive(message));
  }, (_, value) => { result = value; });
  expect(largeHazardMessage(input)).toBe(true);
  const work = sender.send(1, snapshot); sheet[0][0] = 'Caller edit';
  let serviced = false; setTimeout(() => { serviced = true; }, 0);
  await Promise.resolve(); expect(result).toBeUndefined();
  await work; await Promise.resolve();
  expect(serviced).toBe(true); expect(parts).toBeGreaterThan(1); expect(peakInFlight).toBe(1);
  expect(result.Summary).toBe(result.HARA); expect(result.Summary).toHaveLength(600);
  expect(result.Summary[0][0]).toBe('Hazard'); expect(result.Summary[599][1]).toBe(row[1]);
});

test('a closed transport releases an unacknowledged transfer', async () => {
  const sender = createHazardGraphTransport(() => {}, () => {});
  const work = sender.send(1, { rows: [['Hazard']] });
  const rejected = expect(work).rejects.toThrow('Stopped');
  sender.close(new Error('Stopped')); await rejected;
});

test('wide containers, long keys, escaped cells and root strings stay within the hard frame budget', async () => {
  const {HAZARD_GRAPH_PART_BYTES} = require('./hazardMessageGraph');
  const long='"\\\n'.repeat(12000), key='k'.repeat(20000);
  const values=[Array.from({length:120000},(_,i)=>i),{[key]:long},long];
  for (const input of values) {
    let sender,receiver,result,peak=0;
    sender=createHazardGraphTransport(message=>{
      if(message.graph==='part')peak=Math.max(peak,JSON.stringify(message).length*2);
      queueMicrotask(()=>receiver.receive(message));
    },()=>{});
    receiver=createHazardGraphTransport(message=>queueMicrotask(()=>sender.receive(message)),(_,value)=>{result=value;});
    await sender.send(1,input);
    expect(result).toEqual(input);expect(peak).toBeLessThanOrEqual(HAZARD_GRAPH_PART_BYTES);
  }
},30000);

test('range frames preserve sparse arrays, cycles, aliases and prototype-named long values', async()=>{
 const input=new Array(2000);input[1999]={text:'x'.repeat(18000)};input[0]=input[1999];input[1]=input;
 Object.defineProperty(input[0],'__proto__',{value:'y'.repeat(15000),enumerable:true});
 let sender,receiver,result;
 sender=createHazardGraphTransport(message=>queueMicrotask(()=>receiver.receive(message)),()=>{});
 receiver=createHazardGraphTransport(message=>queueMicrotask(()=>sender.receive(message)),(_,value)=>{result=value;});
 await sender.send(1,input);
 expect(result.length).toBe(2000);expect(2 in result).toBe(false);expect(result[0]).toBe(result[1999]);expect(result[1]).toBe(result);
 expect(result[0].__proto__).toBe('y'.repeat(15000));expect(Object.getPrototypeOf(result[0])).toBe(Object.prototype);
});

test('failed sends cancel incomplete receiver graphs and permit a subsequent request',async()=>{
 let sender,receiver,result,fail=true,cancelled=0;
 sender=createHazardGraphTransport(message=>{
  if(message.graph==='part'&&fail){fail=false;throw Error('Channel failed');}
  queueMicrotask(()=>receiver.receive(message));
 },()=>{});
 receiver=createHazardGraphTransport(message=>queueMicrotask(()=>sender.receive(message)),(_,value)=>{result=value;},()=>{},()=>{cancelled++;});
 await expect(sender.send(1,{rows:Array.from({length:1000},()=>['synthetic'])})).rejects.toThrow('Channel failed');
 await Promise.resolve();expect(cancelled).toBe(1);expect(result).toBeUndefined();
 await sender.send(2,{complete:true});expect(result).toEqual({complete:true});
});

test('non-plain containers and binary values cannot bypass large-message admission',()=>{
 expect(largeHazardMessage(new Map([['data','x'.repeat(50000)]]))).toBe(true);
 expect(largeHazardMessage(new Set(['x'.repeat(50000)]))).toBe(true);
 expect(largeHazardMessage(new Uint8Array(50000))).toBe(true);
});

test('oversized whole responses fail before posting even a begin frame',async()=>{
 const post=jest.fn(),sender=createHazardGraphTransport(post,()=>{});
 await expect(sender.send(1,'x'.repeat(70*1024*1024))).rejects.toThrow('interactive memory budget');
 expect(post).not.toHaveBeenCalled();
});
