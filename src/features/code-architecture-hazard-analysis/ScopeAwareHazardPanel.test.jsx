import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import Panel from './ScopeAwareHazardPanel';
import {getCodeArchitectureHazardRunById} from './codeArchitectureHazardStore';
jest.mock('./codeArchitectureHazardStore',()=>({getCodeArchitectureHazardRunById:jest.fn()}));
jest.mock('./SavedHazardPanelLoader',()=>props=><div data-testid="result">{props.latestRun?.id || 'current'} {props.reviewMode?'read-only':'editable'} {props.selectedOperationalContextId}</div>);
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
test('late saved read cannot leak results across projects',async()=>{
 let finish;getCodeArchitectureHazardRunById.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 await act(async()=>root.render(<Panel {...props}/>));
 await act(async()=>root.render(<Panel {...props} projectId="other" savedCatalog={{runs:[]}}/>));
 await act(async()=>finish(run));expect(host.textContent).not.toContain('saved-a read-only');
});
