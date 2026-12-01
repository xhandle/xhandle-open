import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
global.IS_REACT_ACT_ENVIRONMENT=true;
let root;
function render(element){const host=document.createElement('div');root=createRoot(host);act(()=>root.render(element));return {rerender:next=>act(()=>root.render(next))};}
import useAutomaticStpaReview from './useAutomaticStpaReview';
function Harness(props){useAutomaticStpaReview(props);return null;}
afterEach(()=>{act(()=>root?.unmount());jest.useRealTimers();});
test('automatically resumes a restored pending review, respects outages/toggle and never starts a completed run',()=>{
 jest.useFakeTimers();localStorage.setItem('xhandle.claudeCode.enabled','true');const onContinue=jest.fn();const run={id:'synthetic',runState:'reviewing',updatedAt:'initial',reviewRetryAt:Date.now()+30000};
 const view=render(<Harness run={run} isRunning={false} onContinue={onContinue}/>);act(()=>jest.advanceTimersByTime(29999));expect(onContinue).not.toHaveBeenCalled();act(()=>jest.advanceTimersByTime(1));expect(onContinue).toHaveBeenCalledTimes(1);
 view.rerender(<Harness run={{...run,updatedAt:'finished',runState:'complete'}} isRunning={false} onContinue={onContinue}/>);act(()=>jest.advanceTimersByTime(60000));expect(onContinue).toHaveBeenCalledTimes(1);
 localStorage.setItem('xhandle.claudeCode.enabled','false');view.rerender(<Harness run={{...run,updatedAt:'pending'}} isRunning={false} onContinue={onContinue}/>);act(()=>jest.advanceTimersByTime(60000));expect(onContinue).toHaveBeenCalledTimes(1);
});
