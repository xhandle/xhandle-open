import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import DriftOverview,{ReviewProgressTrend} from './DriftOverview';
global.IS_REACT_ACT_ENVIRONMENT=true;
test('overview summaries open their detail areas and baseline editing stays independent',()=>{
 const host=document.createElement('div'),root=createRoot(host),openTab=jest.fn(),check=jest.fn();
 const latest={id:1,total:7,newCount:2,counts:{added:2,modified:5,deleted:0,renamed:0},baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40),at:1};
 try {
  act(()=>root.render(<DriftOverview latest={latest} history={[latest]} checkpoint={{rowCount:100}} generation={4} sha={'a'.repeat(40)} setSha={()=>{}} busy={false} check={check} openTab={openTab}/>));
  const metrics=host.querySelectorAll('.as-metric');
  for(const [index,target] of ['History','Changes','Changes'].entries()){
   act(()=>metrics[index].click());expect(openTab).toHaveBeenLastCalledWith(target);
  }
  for(const [index,target] of ['Changes','History'].entries()){
   act(()=>host.querySelectorAll('.as-card-target')[index].click());expect(openTab).toHaveBeenLastCalledWith(target);
  }
  openTab.mockClear();act(()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Edit baseline').click());
  expect(openTab).not.toHaveBeenCalled();expect(host.querySelector('input').value).toBe('a'.repeat(40));
 } finally {act(()=>root.unmount());}
});

test('review graph shows actual completed review events rather than repository totals',()=>{
 const host=document.createElement('div'),root=createRoot(host),now=Date.now();
 try{
  act(()=>root.render(<ReviewProgressTrend points={[{at:now-60000,reviews:0},{at:now-30000,reviews:1},{at:now,reviews:2}]}/>));
  expect(host.textContent).toContain('File reviews this run');
  expect(host.textContent).toContain('2 finished');
  expect(host.querySelector('svg').getAttribute('aria-label')).toContain('Rechecks count as reviews');
  expect(host.querySelector('path').getAttribute('d')).toMatch(/H .* V .* H .* V/);
  expect(host.textContent).not.toContain('Outstanding files over time');
 }finally{act(()=>root.unmount());}
});

 test('drift headline uses the matching update scope, not the repository comparison',()=>{
 const host=document.createElement('div'),root=createRoot(host);
 const latest={total:247,counts:{added:100,modified:147},baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40)};
 const props={latest,history:[],sha:latest.baselineSha,setSha:()=>{},openTab:()=>{}};
 try {
  act(()=>root.render(<DriftOverview {...props} updateProgress={{total:160,completed:30,plan:latest}}/>));
  expect(host.querySelectorAll('.as-metric')[1].textContent).toContain('Files to account for160');
  expect(host.querySelector('.as-ring b').textContent).toBe('160');
  expect(host.textContent).toContain('30 accounted for · 130 remaining');
  expect(host.textContent).toContain('Repository comparison · 247 changed files');
  act(()=>root.render(<DriftOverview {...props} updateProgress={{total:160,plan:{...latest,targetSha:'c'.repeat(40)}}}/>));
  expect(host.querySelectorAll('.as-metric')[1].textContent).toContain('Scope not yet determined');
  act(()=>root.render(<DriftOverview {...props} latest={{...latest,total:0}}/>));
  expect(host.querySelectorAll('.as-metric')[1].textContent).toContain('Files to account for0');
 } finally {act(()=>root.unmount());}
});
