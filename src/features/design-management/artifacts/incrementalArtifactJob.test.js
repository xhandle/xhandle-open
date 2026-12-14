import {reconcileArtifactJob, priorArtifactJob} from './incrementalArtifactJob';
const entry = (id,text=id) => ({id,text});
const object = id => ({id:`doc:${id}`,sectionId:id,kind:'narrative',sourceIds:[id],text:id});
const old = {id:'doc',token:'old',version:8,baseRevision:0,state:'ready',sources:{hash:'old',entries:[entry('a'),entry('b')]},sections:{a:[object('a')],b:[object('b')]}};
const fresh = entries => ({id:'doc',token:'new',version:0,baseRevision:0,state:'paused',sections:{},sources:{hash:'new',entries}});
test('unchanged jobs reuse completed sections and partial checkpoints with a new run identity',()=>{
 const previous={...old,state:'paused',sectionParts:{c:{completed:{one:[]}}}};
 const result=reconcileArtifactJob({...fresh(old.sources.entries),sources:old.sources},previous);
 expect(result.sections).toBe(previous.sections);expect(result.sectionParts).toBe(previous.sectionParts);expect(result.token).toBe('new');
});
test('modified and removed sources invalidate cited sections while retaining the prior draft',()=>{
 for(const entries of [[entry('a','changed'),entry('b')],[entry('b')]]) {
  const result=reconcileArtifactJob(fresh(entries),old);
  expect(Object.keys(result.sections)).toEqual(['b']);expect(result.previousSections).toEqual(old.sections);
  expect(result.sourceChanges.impactedSections).toEqual(['a']);expect(result.state).toBe('paused');
 }
 expect(old.token).toBe('old');expect(Object.keys(old.sections)).toHaveLength(2);
});
test('new evidence and uncertain configuration changes conservatively review all sections',()=>{
 expect(reconcileArtifactJob(fresh([...old.sources.entries,entry('c')]),old).sections).toEqual({});
 expect(reconcileArtifactJob({...fresh(old.sources.entries),sources:old.sources},old,{force:true}).sections).toEqual({});
 expect(reconcileArtifactJob(fresh(old.sources.entries),old).sections).toEqual({});
});
test('restart retains already reconciled sections without redoing work',()=>{
 const first=reconcileArtifactJob(fresh([entry('a','changed'),entry('b')]),old);
 const resumed=reconcileArtifactJob({...fresh(first.sources.entries),sources:first.sources},first);
 expect(resumed.previousSections).toEqual(old.sections);expect(resumed.sections).toEqual(first.sections);
});
test('accepted revisions are a reusable baseline when there is no draft',()=>{
 const baseline=priorArtifactJob({meta:{revision:2},revision:{sources:old.sources,objects:Object.values(old.sections).flat()}});
 const result=reconcileArtifactJob({...fresh(old.sources.entries),baseRevision:2,sources:old.sources},baseline);
 expect(result.id).toBe('doc');expect(result.state).toBe('ready');expect(result.sections).toEqual(old.sections);
});
