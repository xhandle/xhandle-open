/* global global */
import {addCatalogScenarios,updateCatalogScenario,SCENARIO_CATALOG_KEY} from './scenarioCatalog';
import {captureSources} from '../design-management/artifacts/artifactSourceCapture';
import {artifactStorageSnapshot} from '../design-management/artifacts/artifactSources';
global.crypto = require('crypto').webcrypto;
beforeEach(()=>{
 localStorage.clear();localStorage.setItem('xhandle.projects',JSON.stringify([{id:'p',name:'Example'}]));
 localStorage.setItem('xhandle:req-projects',JSON.stringify([{id:'f',name:'Design',modules:[]}]));
});
test('CONOPS can use scenarios alone and cites the exact selected version',()=>{
 const scenario={id:'initial',scenario:'Operator requests service',mode:'Automatic',conditions:'Nominal'};
 const record=addCatalogScenarios([scenario]).records[0];
 const config={templateId:'conops',title:'Operations',system:'System',projectId:'p',workspaceType:'functional',folderId:'f',sources:[],scenarioSources:[{scenarioId:record.id,version:1}]};
 const sources=captureSources(config);
 expect(sources.entries).toHaveLength(1);expect(sources.entries[0]).toMatchObject({sourceType:'operational-scenario',scenarioId:record.id,scenarioVersion:1});
 updateCatalogScenario(record.id,1,{...scenario,conditions:'Changed operation'});
 expect(captureSources(config)).toEqual(sources);
 const changed=captureSources({...config,scenarioSources:[{scenarioId:record.id,version:2}]});
 expect(changed.hash).not.toBe(sources.hash);expect(changed.entries[0].text).toContain('Changed operation');
 const inputs=artifactStorageSnapshot(config,localStorage);
 expect(inputs[SCENARIO_CATALOG_KEY]).not.toContain('Changed operation');
});
