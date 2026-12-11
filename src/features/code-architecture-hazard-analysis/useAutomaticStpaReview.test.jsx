import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
global.IS_REACT_ACT_ENVIRONMENT=true;
let root;
function render(element){const host=document.createElement('div');root=createRoot(host);act(()=>root.render(element));return {rerender:next=>act(()=>root.render(next))};}
import useAutomaticStpaReview, {pauseAutomaticStpaReview,resumeAutomaticStpaReview} from './useAutomaticStpaReview';
function Harness(props){useAutomaticStpaReview(props);return null;}
afterEach(()=>{localStorage.clear();resumeAutomaticStpaReview('project-a');act(()=>root?.unmount());jest.useRealTimers();});
test('automatically resumes a restored pending review, respects outages/toggle and never starts a completed run',()=>{
 jest.useFakeTimers();localStorage.setItem('xhandle.claudeCode.enabled','true');const onContinue=jest.fn();const run={id:'synthetic',runState:'reviewing',postProcessingReview:{phase:'review'},updatedAt:'initial',reviewRetryAt:Date.now()+30000};
 const view=render(<Harness run={run} isRunning={false} onContinue={onContinue}/>);act(()=>jest.advanceTimersByTime(29999));expect(onContinue).not.toHaveBeenCalled();act(()=>jest.advanceTimersByTime(1));expect(onContinue).toHaveBeenCalledTimes(1);
 view.rerender(<Harness run={{...run,updatedAt:'finished',runState:'complete'}} isRunning={false} onContinue={onContinue}/>);act(()=>jest.advanceTimersByTime(60000));expect(onContinue).toHaveBeenCalledTimes(1);
 localStorage.setItem('xhandle.claudeCode.enabled','false');view.rerender(<Harness run={{...run,updatedAt:'pending'}} isRunning={false} onContinue={onContinue}/>);act(()=>jest.advanceTimersByTime(60000));expect(onContinue).toHaveBeenCalledTimes(1);
});

test('narrative validation is not an automatic CLI review',()=>{
 jest.useFakeTimers();localStorage.setItem('xhandle.claudeCode.enabled','true');
 const onContinue=jest.fn();render(<Harness run={{id:'narrative',runState:'reviewing'}} isRunning={false} onContinue={onContinue}/>);
 act(()=>jest.advanceTimersByTime(60000));expect(onContinue).not.toHaveBeenCalled();
});
test('Stop cancels an already scheduled retry and survives remount, online events and provider changes',()=>{
 jest.useFakeTimers();localStorage.setItem('xhandle.claudeCode.enabled','true');
 const onContinue=jest.fn(),run={id:'pending',runState:'reviewing',postProcessingReview:{phase:'review'}};
 render(<Harness scope="project-a" run={run} isRunning={false} onContinue={onContinue}/>);
 pauseAutomaticStpaReview('project-a');
 act(()=>jest.advanceTimersByTime(1000));expect(onContinue).not.toHaveBeenCalled();
 expect(localStorage.getItem('xhandle.hazard.automaticReviewPaused:project-a')).toBe('true');
 act(()=>root.unmount());
 const view=render(<Harness scope="project-a" run={run} isRunning={false} onContinue={onContinue}/>);
 act(()=>{window.dispatchEvent(new Event('online'));jest.advanceTimersByTime(60000);});
 expect(onContinue).not.toHaveBeenCalled();
 view.rerender(<Harness scope="project-b" run={run} isRunning={false} onContinue={onContinue}/>);
 act(()=>jest.advanceTimersByTime(1000));expect(onContinue).toHaveBeenCalledTimes(1);
 resumeAutomaticStpaReview('project-a');
 view.rerender(<Harness scope="project-a" run={run} isRunning={false} onContinue={onContinue}/>);
 act(()=>jest.advanceTimersByTime(1000));expect(onContinue).toHaveBeenCalledTimes(2);
});
test('a persisted pause prevents retry after application restart',()=>{
 jest.useFakeTimers();localStorage.setItem('xhandle.claudeCode.enabled','true');
 localStorage.setItem('xhandle.hazard.automaticReviewPaused:restored-project','true');
 const onContinue=jest.fn();render(<Harness scope="restored-project" run={{id:'pending',runState:'reviewing',postProcessingReview:{phase:'review'}}} isRunning={false} onContinue={onContinue}/>);
 act(()=>jest.advanceTimersByTime(60000));expect(onContinue).not.toHaveBeenCalled();
});
