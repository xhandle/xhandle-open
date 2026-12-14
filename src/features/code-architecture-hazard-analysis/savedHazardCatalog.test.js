import 'fake-indexeddb/auto';
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {serialize,deserialize} from 'v8';
import {openHazardSchema,hazardMetadata} from './hazardSchema';
import {openBoundedHazardStore} from './boundedHazardStore';
import {getCodeArchitectureHazardRunCatalog} from './codeArchitectureHazardStore';
beforeAll(()=>{global.TextEncoder=TextEncoder;global.structuredClone=value=>deserialize(serialize(value));Object.defineProperty(global,'crypto',{value:webcrypto,configurable:true});});
test('catalog reads legacy metadata and ordinal manifests without requiring result payloads',async()=>{
 const db=await openHazardSchema();
 const legacy={id:'catalog-legacy',projectId:'catalog-project',repoId:'scope',hazardMethod:'HARA',analysisScope:{mode:'selected',csciKeys:['c1']},updatedAt:'2026-01-01'};
 // Deliberately store no body: discovery must not attempt result hydration.
 await db.put('runMetadata',hazardMetadata(legacy));
 await db.put('runMetadata',hazardMetadata({...legacy,id:'unrelated',projectId:'other'}));db.close();
 const store=await openBoundedHazardStore();
 await store.begin({id:'hazard-ordinal-catalog',scope:'catalog-scope',identity:'catalog-input',total:1,sourceCount:1,metadata:{projectId:'catalog-project',repoId:'scope2',hazardMethod:'STPA-Textbook',analysisScope:{mode:'selected',csciKeys:['c2']}}});store.close();
 const catalog=await getCodeArchitectureHazardRunCatalog('catalog-project');
 expect(catalog.map(run=>run.id).sort()).toEqual(['catalog-legacy','hazard-ordinal-catalog']);
 expect(catalog.every(run=>!run.generatedSheets)).toBe(true);
 expect(catalog.find(run=>run.id==='catalog-legacy').analysisScope.csciKeys).toEqual(['c1']);
});
