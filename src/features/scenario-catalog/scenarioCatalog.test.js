/* global global */
import {addCatalogScenarios,contextsForScenarioSelection,latestScenario,readScenarioCatalog,scenarioCatalogSnapshot,scenarioEvidenceEntries,scenarioReferencesForContexts,SCENARIO_CATALOG_KEY,updateCatalogScenario,validateScenarioSources} from './scenarioCatalog';
import {isScenarioCatalogShortcut} from './scenarioShortcut';
import {createScenarioGroup, removeScenarioGroup, updateScenarioGroupMembership} from './scenarioCatalog';
const scenario={id:'legacy-local-id',scenario:'Nominal operation',mode:'Automatic',conditions:'Clear conditions',assumptions:'Operator available'};
global.crypto = require('crypto').webcrypto;
beforeEach(()=>localStorage.clear());
test('adopts identical scenarios from different projects once without changing their local IDs',()=>{
 const catalog=addCatalogScenarios([scenario,{...scenario,id:'another-project-id'}]);
 expect(catalog.records).toHaveLength(1);
 const reference=scenarioReferencesForContexts([scenario],catalog)[0];
 expect(reference.contextId).toBe('legacy-local-id');
 expect(contextsForScenarioSelection([reference],[scenario],catalog)).toEqual([scenario]);
 expect(contextsForScenarioSelection([reference],[],catalog)[0].id).toBe(reference.scenarioId);
 expect(contextsForScenarioSelection([],[],catalog)).toEqual([]);
});
test('catalog edits preserve selected project versions until explicitly updated',()=>{
 const record=addCatalogScenarios([scenario]).records[0], reference={scenarioId:record.id,version:1};
 updateCatalogScenario(record.id,1,{...scenario,conditions:'Low visibility'});
 expect(contextsForScenarioSelection([reference],[scenario])[0].conditions).toBe('Clear conditions');
 expect(contextsForScenarioSelection([{...reference,version:2}],[scenario])[0]).toMatchObject({id:scenario.id,conditions:'Low visibility'});
 expect(scenarioEvidenceEntries([reference])[0].text).toContain('Clear conditions');
 expect(()=>updateCatalogScenario(record.id,1,scenario)).toThrow('another window');
 expect(readScenarioCatalog().records[0].versions).toHaveLength(2);
});
test('worker snapshots contain only explicitly selected scenario versions',()=>{
 const record=addCatalogScenarios([scenario,{...scenario,scenario:'Other project operation'}]).records[0];
 updateCatalogScenario(record.id,1,{...scenario,conditions:'Revised conditions'});
 const reference={scenarioId:record.id,version:1};
 const snapshot=scenarioCatalogSnapshot([reference]);
 expect(snapshot).not.toContain('Other project operation');expect(snapshot).not.toContain('Revised conditions');
 const storage={getItem:key=>key===SCENARIO_CATALOG_KEY?snapshot:null};
 expect(scenarioEvidenceEntries([reference],storage)).toEqual(scenarioEvidenceEntries([reference]));
 expect(()=>scenarioEvidenceEntries([{...reference,version:99}])).toThrow('unavailable');
});
test('rejects malformed references and corrupt catalogs without replacing saved data',()=>{
 expect(()=>validateScenarioSources([{scenarioId:'a',version:0}])).toThrow('versioned');
 expect(()=>validateScenarioSources([{scenarioId:'a',version:1},{scenarioId:'a',version:2}])).toThrow('distinct');
 localStorage.setItem(SCENARIO_CATALOG_KEY,'{"version":99}');
 expect(()=>addCatalogScenarios([scenario])).toThrow('could not be read');
 expect(localStorage.getItem(SCENARIO_CATALOG_KEY)).toBe('{"version":99}');
});
test.each(['metaKey','ctrlKey'])('%s+S opens the catalog outside editors and dialogs',modifier=>{
 const event={key:'s',[modifier]:true,target:document.body};
 expect(isScenarioCatalogShortcut(event)).toBe(true);
 for(const tag of ['input','textarea','select'])expect(isScenarioCatalogShortcut({...event,target:document.createElement(tag)})).toBe(false);
 const dialog=document.createElement('section');dialog.setAttribute('role','dialog');const button=document.createElement('button');dialog.appendChild(button);
 expect(isScenarioCatalogShortcut({...event,target:button})).toBe(false);
 expect(isScenarioCatalogShortcut({...event,shiftKey:true})).toBe(false);
 expect(isScenarioCatalogShortcut({...event,repeat:true})).toBe(false);
});
test('new versions do not rewrite previous version objects',()=>{
 const first=addCatalogScenarios([scenario]).records[0], original=latestScenario(first);
 updateCatalogScenario(first.id,1,{...scenario,mode:'Manual'});
 expect(readScenarioCatalog().records[0].versions[0]).toEqual(original);
});

test('selection never drops a scenario when an imported local ID collides with a catalog ID',()=>{
 const catalog=addCatalogScenarios([scenario,{...scenario,scenario:'Degraded operation'}]);
 const [first,second]=catalog.records;
 const previous=[{...scenario,id:first.id,scenario:'Degraded operation'}];
 const selected=contextsForScenarioSelection([{scenarioId:first.id,version:1},{scenarioId:second.id,version:1}],previous,catalog);
 expect(selected).toHaveLength(2);expect(new Set(selected.map(item=>item.id)).size).toBe(2);
 expect(selected[1].id).toBe(first.id);
});

test('adds groups to an existing catalog and preserves references through bulk membership changes',()=>{
 const original=addCatalogScenarios([scenario,{...scenario,scenario:'Degraded operation'}]);
 const {groups:ignored,...legacy}=original;
 localStorage.setItem(SCENARIO_CATALOG_KEY,JSON.stringify(legacy));
 expect(readScenarioCatalog().groups).toEqual([]);
 const ids=original.records.map(record=>record.id);
 const group=createScenarioGroup('  Field testing  ');
 const overlap=createScenarioGroup('Regression',[ids[0]]);
 expect(()=>createScenarioGroup('field testing')).toThrow('already uses');
 updateScenarioGroupMembership(group.id,[...ids,ids[0]],true);
 updateCatalogScenario(ids[0],1,{...scenario,mode:'Manual'});
 expect(readScenarioCatalog().groups).toEqual([
  {id:group.id,name:'Field testing',scenarioIds:ids},
  overlap,
 ]);
 expect(JSON.parse(scenarioCatalogSnapshot([{scenarioId:ids[0],version:1}]))).not.toHaveProperty('groups');
 updateScenarioGroupMembership(group.id,ids,false);
 removeScenarioGroup(overlap.id);
 expect(readScenarioCatalog().groups).toEqual([{id:group.id,name:group.name,scenarioIds:[]}]);
 expect(readScenarioCatalog().records).toHaveLength(2);
 expect(contextsForScenarioSelection([{scenarioId:ids[0],version:1}],[scenario])).toEqual([scenario]);
});
