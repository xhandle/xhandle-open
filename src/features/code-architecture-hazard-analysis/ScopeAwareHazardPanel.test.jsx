import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import Panel from './ScopeAwareHazardPanel';
import {getCodeArchitectureHazardRunById} from './codeArchitectureHazardStore';
import {SCENARIO_STPA} from './codeArchitectureHazardTypes';
jest.mock('./codeArchitectureHazardStore',()=>({getCodeArchitectureHazardRunById:jest.fn()}));
jest.mock('./SavedHazardPanelLoader',()=>props=><div data-testid="result" data-row={props.highlightedRowIndex} data-focus={props.forceSummaryOpenKey}>{props.latestRun?.id || 'current'} {props.reviewMode?'read-only':'editable'} {props.selectedOperationalContextId}</div>);
global.IS_REACT_ACT_ENVIRONMENT=true;
let root,host;
beforeEach(()=>{host=document.createElement('div');document.body.append(host);root=createRoot(host);jest.clearAllMocks();});
afterEach(()=>{act(()=>root.unmount());host.remove();});
const run={id:'saved-a',repoId:'original-scope',hazardMethod:'HARA',analysisScope:{mode:'selected',csciKeys:['a']}};
const props={projectId:'project',hazardScope:{id:'new-scope',mode:'selected',selected:['a','b'],groups:[{key:'a',label:'Component A'},{key:'b',label:'Component B'}]},savedCatalog:{runs:[run]},restoration:{status:'empty'}};
test('automatically displays related saved run read-only without changing scope or starting generation',async()=>{
 getCodeArchitectureHazardRunById.mockResolvedValue(run);
 const generate=jest.fn();
 await act(async()=>root.render(<Panel {...props} onRunAnalysis={generate}/>));
 expect(host.textContent).toContain('saved-a read-only all');
 expect(host.textContent).toContain('Showing the full saved scope: Component A');
 expect(generate).not.toHaveBeenCalled();
 act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Back to selected scope').click());
 expect(host.textContent).toContain('current editable');
});
test('does not replace an exact saved result or a running analysis',async()=>{
 await act(async()=>root.render(<Panel {...props} latestRun={{id:'exact'}} restoration={{status:'loaded'}}/>));
 expect(host.textContent).toContain('exact editable');expect(getCodeArchitectureHazardRunById).not.toHaveBeenCalled();
 await act(async()=>root.render(<Panel {...props} isRunning/>));
 expect(getCodeArchitectureHazardRunById).not.toHaveBeenCalled();
});
test.each([false, true])('shows saved source STPA on entry when the selected scope has no result (awaiting selection: %s)', async awaitingSelection => {
 const saved = {id:'source-stpa', projectId:'project', repoId:'example/current', hazardMethod:SCENARIO_STPA, runState:'complete'};
 const otherSource = {...saved, id:'other-stpa', repoId:'example/other'};
 const pending = {...saved, id:'pending-stpa', runState:'incomplete'};
 const hazardScope = {...props.hazardScope, awaitingSelection, change:jest.fn()};
 const onRunAnalysis = jest.fn();
 getCodeArchitectureHazardRunById.mockResolvedValue(saved);
 const view = <Panel {...props} hazardScope={hazardScope} sourceRepoId={saved.repoId}
  savedCatalog={{runs:[otherSource, pending, saved]}} onRunAnalysis={onRunAnalysis}/>;

 await act(async () => root.render(React.cloneElement(view, {latestRun:{id:'scoped-stpa'}, restoration:{status:'loaded'}})));
 expect(host.textContent).toContain('scoped-stpa editable');
 expect(getCodeArchitectureHazardRunById).not.toHaveBeenCalled();

 await act(async () => root.render(view));
 expect(host.textContent).toContain('source-stpa read-only all');
 expect(host.textContent).toContain('Current source');
 expect(getCodeArchitectureHazardRunById).toHaveBeenCalledTimes(1);
 expect(getCodeArchitectureHazardRunById).toHaveBeenCalledWith(saved.id, expect.objectContaining({paged:true}));
 expect(hazardScope.change).not.toHaveBeenCalled();
 expect(onRunAnalysis).not.toHaveBeenCalled();
});
test('late saved read cannot leak results across projects',async()=>{
 let finish;getCodeArchitectureHazardRunById.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 await act(async()=>root.render(<Panel {...props}/>));
 await act(async()=>root.render(<Panel {...props} projectId="other" savedCatalog={{runs:[]}}/>));
 await act(async()=>finish(run));expect(host.textContent).not.toContain('saved-a read-only');
});

test('opens the linked finding in its saved analysis even when the current scope has results', async () => {
 const saved = {id:'source-run', projectId:'project', repoId:'example/current', hazardMethod:SCENARIO_STPA, runState:'complete'};
 const latestRun = {id:'scoped-run'};
 const view = <Panel {...props} sourceRepoId={saved.repoId} focusRunId={saved.id} forceSummaryOpenKey="finding-link"
  highlightedRowIndex={280} latestRun={latestRun} restoration={{status:'loaded'}}/>;
 getCodeArchitectureHazardRunById.mockResolvedValue(saved);

 await act(async () => root.render(React.cloneElement(view, {savedCatalog:{runs:[], loading:true}})));
 expect(host.querySelector('[data-testid="result"]')).toBeNull();
 await act(async () => root.render(React.cloneElement(view, {savedCatalog:{runs:[saved]}})));
 expect(host.textContent).toContain('source-run read-only');
 expect(host.querySelector('[data-testid="result"]').dataset).toMatchObject({row:'280', focus:'finding-link'});
 act(() => [...host.querySelectorAll('button')].find(button => button.textContent === 'Back to selected scope').click());
 expect(host.textContent).toContain('scoped-run editable');
 expect(host.querySelector('[data-testid="result"]').hasAttribute('data-row')).toBe(false);
});
