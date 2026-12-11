import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import AutomaticProgressDetails,{mergeAutomaticProgress,automaticProgressHeading,UpdateRevisionDetails} from './AutomaticProgressDetails';
import {ReviewProgressTrend} from './DriftOverview';
global.IS_REACT_ACT_ENVIRONMENT=true;
test('saved progress survives phase changes but never leaks into another file',()=>{
 const previous={status:'running',path:'large.js',completedChunks:91,totalChunks:215,lastSavedAt:100,retryCount:2};
 expect(mergeAutomaticProgress(previous,{status:'running',path:'large.js',phase:'Consolidating'})).toMatchObject({completedChunks:91,totalChunks:215,phase:'Consolidating'});
 expect(mergeAutomaticProgress(previous,{status:'running',path:'next.js'}).totalChunks).toBeUndefined();
 expect(mergeAutomaticProgress(previous,{status:'stopped'}).totalChunks).toBeUndefined();
});
test('shows saved chunks, last save age, and expandable retry reason',()=>{
 const host=document.createElement('div'),root=createRoot(host);
 try{
  act(()=>root.render(<AutomaticProgressDetails progress={{status:'stopped',completedChunks:91,totalChunks:215,lastSavedAt:Date.now()-12000,retryCount:2,retryReason:'Analyzing smaller source sections',savedSections:1}}/>));
  expect(host.textContent).toContain('91 / 215');expect(host.textContent).toContain('12s ago');
  expect(host.querySelector('summary').textContent).toBe('Retries / splits: 2');
  expect(host.textContent).toContain('1 smaller sections saved');
 }finally{act(()=>root.unmount());}
});
test('chunk graph starts at resumed count rather than fabricating zero-based history',()=>{
 const host=document.createElement('div'),root=createRoot(host),now=Date.now();
 try{
  act(()=>root.render(<ReviewProgressTrend chunks total={215} points={[{at:now-10000,reviews:89},{at:now,reviews:91}]}/>));
  expect(host.textContent).toContain('Observed start · 89');expect(host.textContent).toContain('91 / 215 saved');
  expect(host.querySelector('svg').getAttribute('aria-label')).toContain('91 of 215 chunks saved');
 }finally{act(()=>root.unmount());}
});

test('recovery counts and revisions are distinct from the latest drift target',()=>{
 const progress={status:'running',updateStage:'recovery',completed:30,total:143,updateTargetSha:'a'.repeat(40),latestTargetSha:'b'.repeat(40)};
 expect(automaticProgressHeading(progress)).toBe('Recovering previous update: 30 / 143 files');
 expect(automaticProgressHeading({...progress,updateStage:'latest'})).toBe('Updating latest checked revision: 30 / 143 files');
 const host=document.createElement('div'),root=createRoot(host);
 try{act(()=>root.render(<UpdateRevisionDetails progress={progress}/>));
 expect(host.textContent).toContain('Recovery target aaaaaaaa');expect(host.textContent).toContain('Latest checked revision bbbbbbbb follows after recovery');
 }finally{act(()=>root.unmount());}
});
