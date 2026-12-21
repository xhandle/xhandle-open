import {runScenarioPool} from './scenarioStpaPool';

test('admission expands to four but never exceeds four',async()=>{
  let active=0,peak=0;
  const errors=await runScenarioPool(Array.from({length:15},(_,i)=>i),async()=>{
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setTimeout(resolve,1));
    active--;
  });
  expect(errors.size).toBe(0);
  expect(peak).toBe(4);
});

test('capacity pressure drains outstanding work and serializes the rest',async()=>{
  let active=0;
  const starts=[];
  await runScenarioPool([1,2,3,4,5],async(i,status)=>{
    starts.push(++active);
    if(i===1) status('Provider rate limit reached. Waiting to retry.');
    await Promise.resolve();
    active--;
  });
  expect(starts).toEqual([1,2,1,1,1]);
});

test('stop admits no further work',async()=>{
  const controller=new AbortController();
  const generate=jest.fn(async()=>controller.abort());
  await runScenarioPool([1,2,3,4,5],generate,controller.signal);
  expect(generate).toHaveBeenCalledTimes(2);
});

test('sustained success after throttling restores bounded concurrency',async()=>{
  const levels=[];
  let active=0;
  await runScenarioPool(Array.from({length:24},(_,i)=>i),async(i,status)=>{
    levels.push(++active);
    if(!i) status('429');
    await new Promise(resolve=>setTimeout(resolve,1));
    active--;
  });
  expect(levels.slice(0,5)).toEqual([1,2,1,1,1]);
  expect(Math.max(...levels.slice(5))).toBe(4);
});

test.each([4,6,8,16])('same synthetic workload honors a ceiling of %i',async ceiling=>{
  jest.useFakeTimers();
  try {
    let active=0,peak=0;
    const start=Date.now();
    const run=runScenarioPool(Array.from({length:96},(_,i)=>i),async i=>{
      peak=Math.max(peak,++active);
      await new Promise(resolve=>setTimeout(resolve,100+(i%5)*10));
      active--;
    },undefined,undefined,ceiling);
    for(let tick=0;tick<=96;tick++){
      for(let microtask=0;microtask<16;microtask++) await Promise.resolve();
      if(!jest.getTimerCount()) break;
      jest.advanceTimersToNextTimer();
    }
    expect((await run).size).toBe(0);
    expect(peak).toBe(ceiling);
    console.info('Synthetic scenario pool',{ceiling,peak,virtualMs:Date.now()-start});
  } finally { jest.useRealTimers(); }
});
