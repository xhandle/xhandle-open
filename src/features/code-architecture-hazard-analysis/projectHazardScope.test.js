import {prepareProjectHazardSources, selectProjectHazardRows, projectHazardScopeId} from './projectHazardScope';
import {buildCodeArchitectureHazardInput, normalizeCodeArchitectureHazardRun} from './codeArchitectureHazardUtils';
import {restoreFunctionalCsvSnapshot, buildFunctionalModelRows, functionalModelIsReady} from '../code-architecture-context/functionalModel';
const allocation = csci => ({subsystem:'Control',csci,csc:'Functions'});
const row = {traceId:'same',rowRef:1,from:'Estimate pose',action:'Publish estimate',to:'Plan path',fromFile:'src/control.js',toFile:'src/control.js',fromArchitecture:allocation('Estimator'),toArchitecture:allocation('Planner'),architecture:allocation('Estimator'),hazardAnalysisEligibility:'Include'};
const source = (id, rows = [row]) => ({id,label:id,repoMeta:{repoId:`example/${id}`,branch:'main'},rows});
it('loads every saved source without merging identical source identities or CSCI labels',async()=>{
 const model=await prepareProjectHazardSources([source('one'),source('two')]);
 expect(model.rows).toHaveLength(2);expect(model.groups).toHaveLength(4);
 expect(new Set(model.rows.map(item=>item.traceId)).size).toBe(2);
 const input=buildCodeArchitectureHazardInput({cbaRows:model.rows,repoMeta:{repoId:projectHazardScopeId('entire')}});
 expect(input.sourceTableRows.map(item=>item.traceability.repoId)).toEqual(['example/one','example/two']);
 expect(input.sourceTableRows.map(item=>item.repoId)).toEqual(['example/one','example/two']);
 expect(new Set(input.sourceTableRows.map(item=>item.fromNodeId)).size).toBe(2);
});
it('includes boundary endpoints once for one or multiple selected CSCIs',async()=>{
 const model=await prepareProjectHazardSources([source('one'),source('two')]);
 const keys=model.groups.filter(group=>group.sourceId==='one').map(group=>group.key);
 expect(selectProjectHazardRows(model,'single',[keys[0]])).toHaveLength(1);
 expect(selectProjectHazardRows(model,'selected',keys)).toHaveLength(1);
 expect(selectProjectHazardRows(model,'selected',keys)[0].toArchitecture.csci).toBe('Planner');
 expect(selectProjectHazardRows(model,'selected',[])).toEqual([]);
 expect(selectProjectHazardRows(model,'entire',keys)).toHaveLength(2);
});
it('keeps independently validated Functional models ready after combining and selecting',async()=>{
 const rows=restoreFunctionalCsvSnapshot([{...row,functionalCsvSnapshot:{version:1,kind:'interaction'}}]);
 expect(functionalModelIsReady(rows)).toBe(true);
 const model=await prepareProjectHazardSources([source('one',rows),source('two',rows)]);
 expect(buildFunctionalModelRows(model.rows)).toHaveLength(2);
 const selected=selectProjectHazardRows(model,'single',[model.groups[0].key]);
 expect(functionalModelIsReady(selected)).toBe(true);
 expect(buildCodeArchitectureHazardInput({cbaRows:selected}).analysisAbstraction).toBe('functional');
});
it('uses stable, distinct run identities and retains scope on normalized saved runs',()=>{
 expect(projectHazardScopeId('selected',['b','a','a'])).toBe(projectHazardScopeId('single',['a','b']));
 expect(projectHazardScopeId('selected',['a'])).not.toBe(projectHazardScopeId('entire'));
 const analysisScope={version:1,mode:'selected',csciKeys:['a'],sources:[{id:'one'}]};
 expect(normalizeCodeArchitectureHazardRun({analysisScope}).analysisScope).toEqual(analysisScope);
});
it('cancels source preparation without publishing a partial project',async()=>{
 const controller=new AbortController();controller.abort();
 await expect(prepareProjectHazardSources([source('one')],{signal:controller.signal})).rejects.toMatchObject({name:'AbortError'});
});

it('projects selected boundary rows while consuming sources lazily',async()=>{
 const catalog=await prepareProjectHazardSources([source('one'),source('two')]);
 const key=catalog.groups.find(group=>group.sourceId==='one').key;
 let loaded=0;
 async function* sources(){loaded++;yield source('one');loaded++;yield source('two');}
 const model=await prepareProjectHazardSources(sources(),{selectedKeys:new Set([key])});
 expect(loaded).toBe(2);expect(model.rows).toHaveLength(1);expect(model.rows[0].toArchitecture.csci).toBe('Planner');
 expect(model.groups).toHaveLength(4);expect(model.sources).toHaveLength(2);
});
