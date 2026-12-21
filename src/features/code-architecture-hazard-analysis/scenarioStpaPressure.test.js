import {scenarioPressureGate,underPressure} from './scenarioStpaPressure';
import {createScenarioMeter} from './scenarioStpaLines';
import {runScenarioPool} from './scenarioStpaPool';

beforeEach(()=>jest.useFakeTimers());
afterEach(()=>jest.useRealTimers());
const flush=async()=>{for(let i=0;i<20;i++) await Promise.resolve();};

test('six workers share a pause, drain active work and resume automatically after stable readings',async()=>{
  const publish=jest.fn();
  let high=false;
  const ready=scenarioPressureGate(undefined,publish,()=>high);
  const sent=[],finished=[];
  const run=runScenarioPool(Array.from({length:260},(_,i)=>i),async i=>{
    await ready();
    sent.push(i);
    await Promise.resolve();
    if(i===0)high=true;
    finished.push(i);
  },undefined,undefined,6);
  await flush();
  expect(sent).toEqual([0,1]);
  expect(finished).toEqual(sent);
  expect(publish).toHaveBeenCalledTimes(1);
  for(const level of [false,true,false,false]){
    high=level;
    jest.advanceTimersByTime(2500);
    await flush();
  }
  expect((await run).size).toBe(0);
  expect(new Set(sent).size).toBe(260);
  expect(finished).toHaveLength(260);
  expect(jest.getTimerCount()).toBe(0);
});

test('a long pause keeps progress visible and restarts one request at a time',async()=>{
  let high=true;
  const publish=jest.fn(),ready=scenarioPressureGate(undefined,publish,()=>high);
  const starts=[],releases=[];
  const jobs=Array.from({length:5},async(_,i)=>{
    const release=await ready.acquire(6);
    starts.push(i);
    releases.push(release);
  });
  for(let i=0;i<60;i++){jest.advanceTimersByTime(2500);await flush();}
  expect(starts).toHaveLength(0);
  expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({progressLabel:expect.stringContaining('150s paused')}));
  high=false;
  for(let i=0;i<2;i++){jest.advanceTimersByTime(2500);await flush();}
  expect(starts).toHaveLength(1);
  for(let i=0;i<3;i++){releases.shift()(true);await flush();}
  expect(releases).toHaveLength(2);
  releases.forEach(release=>release(true));
  await Promise.all(jobs);
  expect(jest.getTimerCount()).toBe(0);
});

test('rising heap use reduces new requests and cancellation releases queued sends',async()=>{
  const previous=Object.getOwnPropertyDescriptor(performance,'memory');
  const old=window.xhandleDesktop;
  try {
    const memory={usedJSHeapSize:1050*1024**2,jsHeapSizeLimit:4*1024**3};
    Object.defineProperty(performance,'memory',{value:memory,configurable:true});
    window.xhandleDesktop={memoryPressure:()=>false};
    const controller=new AbortController(),ready=scenarioPressureGate(controller.signal,jest.fn());
    const one=await ready.acquire(6),two=await ready.acquire(6);
    const started=jest.fn();
    const queued=ready.acquire(6).then(started);
    await flush();
    expect(started).not.toHaveBeenCalled();
    memory.usedJSHeapSize=1190*1024**2;
    one(true);
    await flush();
    expect(started).not.toHaveBeenCalled();
    expect(ready.detail()).toContain('Request limit 1');
    controller.abort();
    await expect(queued).rejects.toMatchObject({name:'AbortError'});
    two(true);
  } finally {
    window.xhandleDesktop=old;
    if(previous)Object.defineProperty(performance,'memory',previous);
    else delete performance.memory;
  }
});

test('cancelling a pressure pause releases all waiting workers',async()=>{
  const controller=new AbortController();
  const ready=scenarioPressureGate(controller.signal,jest.fn(),()=>true);
  const jobs=[ready(),ready()];
  controller.abort();
  for(const job of jobs)await expect(job).rejects.toMatchObject({name:'AbortError'});
  expect(jest.getTimerCount()).toBe(0);
});

test('desktop pressure and heap limits independently stop admission',()=>{
  const previous=Object.getOwnPropertyDescriptor(performance,'memory');
  const old=window.xhandleDesktop;
  try {
    const memory={usedJSHeapSize:850*1024**2,jsHeapSizeLimit:4*1024**3};
    Object.defineProperty(performance,'memory',{value:memory,configurable:true});
    window.xhandleDesktop={memoryPressure:()=>true};
    expect(underPressure()).toBe(true);
    window.xhandleDesktop={memoryPressure:()=>false};
    expect(underPressure()).toBe(false);
    memory.usedJSHeapSize=1400*1024**2;
    expect(underPressure()).toBe(true);
    window.xhandleDesktop.stpaCapacity=()=>8;
    const gate=scenarioPressureGate(undefined,jest.fn());
    expect(underPressure()).toBe(false);
    expect(gate.detail()).toContain('Request limit 8');
    memory.usedJSHeapSize=2100*1024**2;
    expect(gate.detail()).toContain('Request limit 2');
    memory.usedJSHeapSize=2400*1024**2;
    expect(gate.detail()).toContain('Request limit 1');
    memory.usedJSHeapSize=2560*1024**2;
    expect(underPressure()).toBe(true);
    memory.usedJSHeapSize=1500*1024**2;
    memory.jsHeapSizeLimit=2*1024**3;
    expect(underPressure()).toBe(true);
    memory.jsHeapSizeLimit=4*1024**3;
    window.xhandleDesktop.memoryPressure=()=>true;
    expect(underPressure()).toBe(true);
  } finally {
    window.xhandleDesktop=old;
    if(previous) Object.defineProperty(performance,'memory',previous);
    else delete performance.memory;
  }
});

test('small streaming deltas preserve the final progress counts',()=>{
  const meter=createScenarioMeter();
  const body=JSON.stringify({controlActions:[{controller:'Display',NP:{f:[{u:'Missing update'}]}}]});
  for(const character of body)meter.add(character);
  expect(meter.snapshot().detail).toContain('1 action · 1 finding');
  expect(meter.snapshot().label).toMatch(/Unsafe actions/);
});

test('a transient desktop heap spike leaves all four dispatch slots available on a large host',async()=>{
  const previous=Object.getOwnPropertyDescriptor(performance,'memory');
  const old=window.xhandleDesktop;
  try {
    const memory={usedJSHeapSize:1600*1024**2,jsHeapSizeLimit:4*1024**3};
    Object.defineProperty(performance,'memory',{value:memory,configurable:true});
    window.xhandleDesktop={stpaCapacity:()=>16,memoryPressure:()=>false};
    const publish=jest.fn(),ready=scenarioPressureGate(undefined,publish);
    const releases=[];
    const jobs=Array.from({length:4},()=>ready.acquire(4).then(release=>releases.push(release)));
    await flush();
    expect(releases).toHaveLength(4);
    memory.usedJSHeapSize=1010*1024**2;
    expect(ready.detail()).toContain('Request limit 16');
    expect(publish).not.toHaveBeenCalled();
    releases.forEach(release=>release(true));
    await Promise.all(jobs);
  } finally {
    window.xhandleDesktop=old;
    if(previous)Object.defineProperty(performance,'memory',previous);
    else delete performance.memory;
  }
});

test('server capacity follows available RAM without exceeding the measured renderer heap',async()=>{
  const previous=Object.getOwnPropertyDescriptor(performance,'memory');
  const old=window.xhandleDesktop;
  try {
    const memory={usedJSHeapSize:1600*1024**2,jsHeapSizeLimit:4*1024**3};
    Object.defineProperty(performance,'memory',{value:memory,configurable:true});
    let slots=16;
    window.xhandleDesktop={stpaCapacity:()=>slots};
    const ready=scenarioPressureGate(undefined,jest.fn());
    const releases=await Promise.all(Array.from({length:16},()=>ready.acquire(16)));
    slots=8;
    let extra;
    const queued=ready.acquire(16).then(release=>{ extra=release; });
    releases.splice(0,8).forEach(release=>release(true));
    await flush();
    expect(extra).toBeUndefined();
    releases.pop()(true);
    await queued;
    extra(true);
    releases.forEach(release=>release(true));
    slots=0;
    expect(underPressure()).toBe(true);
    slots=16;
    memory.usedJSHeapSize=2.9*1024**3;
    expect(underPressure()).toBe(true);
    memory.jsHeapSizeLimit=16*1024**3;
    expect(underPressure()).toBe(false);
    memory.usedJSHeapSize=10*1024**3;
    expect(underPressure()).toBe(true);
  } finally {
    window.xhandleDesktop=old;
    if(previous)Object.defineProperty(performance,'memory',previous);
    else delete performance.memory;
  }
});
