import React from 'react';
import {createRoot} from 'react-dom/client';
import {act} from 'react';
import HazardRunRecoveryNotice from './HazardRunRecoveryNotice';
let container,root;
beforeEach(()=>{global.IS_REACT_ACT_ENVIRONMENT=true;container=document.createElement('div');document.body.appendChild(container);root=createRoot(container);});
afterEach(()=>{act(()=>root.unmount());container.remove();});
const render=node=>act(()=>root.render(node));
const button=text=>[...container.querySelectorAll('button')].find(node=>node.textContent===text);
jest.mock('./CodeArchitectureHazardSummaryTable',()=>()=> <div>Validated partial table</div>);
const partial={id:'partial',runState:'incomplete',validatedAssessments:6,totalAssessments:7,
  generatedSheets:{Summary:[['Function'],['Control']]},failureMessage:'Validation failed',
  failedAssessments:[{id:'HA-1',action:'Analyze source',phrase:'Too late',reasons:['Missing verification']}]};
test('failure remains visible with previous completed results and partial export',()=>{
  const onExport=jest.fn();
  render(<HazardRunRecoveryNotice run={{id:'complete',repoName:'test',pendingAttempt:partial}} onExport={onExport} />);
  act(()=>{const details=container.querySelector('details');details.open=true;details.dispatchEvent(new Event('toggle'));});
  expect(container.querySelector('[role=alert]').textContent).toContain('6 of 7');
  expect(container.textContent).toContain('previous completed analysis');
  expect(container.textContent).toContain('HA-1 — Analyze source — Too late: Missing verification');
  act(()=>button('Export validated partial results').click());
  expect(onExport).toHaveBeenCalledWith(partial.generatedSheets.Summary,'test-incomplete');
});
test('unsaved recovery offers retry-save and reports errors without hiding results',async()=>{
  const run={...partial,finalSavePending:true},onRetrySave=jest.fn().mockRejectedValue(new Error('Storage unavailable'));
  render(<HazardRunRecoveryNotice run={run} onExport={jest.fn()} onRetrySave={onRetrySave} />);
  await act(async()=>{button('Retry save').click();});
  expect(container.textContent).toContain('Storage unavailable');
  expect(onRetrySave).toHaveBeenCalledWith(run);
  expect(button('Export validated partial results')).toBeTruthy();
});
test.each([false,true])('active progress replaces historical recovery warnings (pending attempt: %s)',pending=>{
  const run=pending?{id:'complete',pendingAttempt:partial}:partial;
  render(<HazardRunRecoveryNotice run={run} onExport={jest.fn()} isRunning />);
  expect(container.textContent).toBe('');
  render(<HazardRunRecoveryNotice run={run} onExport={jest.fn()} isRunning={false} />);
  expect(container.querySelector('[role=alert]').textContent).toContain('Validation failed');
});
test.each(['','This analysis was interrupted. Continue to reuse saved assessments with matching inputs.'])('an unfinished checkpoint is resumable without inventing failure details (%s)',failureMessage=>{
  render(<HazardRunRecoveryNotice run={{...partial,failureMessage,failedAssessments:[]}} onExport={jest.fn()} />);
  expect(container.querySelector('[role=alert]')).toBeNull();
  expect(container.querySelector('[role=status]').textContent).toContain('Saved analysis is unfinished: 6 of 7');
  expect(container.textContent).toContain('resume saved work');
  expect(container.querySelector('details')).toBeNull();
  expect(button('Export validated partial results')).toBeTruthy();
});
test('a genuine save failure stays visible during generation without historical interruption text',()=>{
  const onExport=jest.fn();
  render(<HazardRunRecoveryNotice run={{...partial,finalSavePending:true,saveFailureMessage:'Storage unavailable'}} isRunning onExport={onExport} />);
  expect(container.querySelector('[role=alert]').textContent).toContain('Storage unavailable');
  expect(container.textContent).not.toContain('Validation failed');
  expect(container.querySelector('details')).toBeNull();
  act(()=>button('Export recovered results').click());
  expect(onExport).toHaveBeenCalledWith(partial.generatedSheets.Summary,undefined);
});
