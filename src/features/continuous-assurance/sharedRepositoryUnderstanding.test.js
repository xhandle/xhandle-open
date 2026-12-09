import 'fake-indexeddb/auto';
import {sharedRepositoryUnderstanding} from './sharedRepositoryUnderstanding';
global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
global.TextEncoder=require('util').TextEncoder;
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
test('shares exact repository context but invalidates revisions, settings and user evidence',async()=>{
 const derive=jest.fn(async()=>'Repository responsibilities from supplied evidence');
 const args={scope:'context-cache-test',snapshot:['example','source','a'.repeat(40)],repoContext:{readmeText:'A service'},userContext:{text:'Base scope'},settings:{provider:'example',model:'model'},derive};
 expect(await sharedRepositoryUnderstanding(args)).toContain('responsibilities');
 await sharedRepositoryUnderstanding(args);expect(derive).toHaveBeenCalledTimes(1);
 for(const change of [{snapshot:['example','source','b'.repeat(40)]},{userContext:{text:'Different scope'}},{settings:{provider:'example',model:'new-model'}},{repoContext:{readmeText:'Changed source'}}])await sharedRepositoryUnderstanding({...args,...change});
 expect(derive).toHaveBeenCalledTimes(5);
});
test('does not publish a cancelled repository context',async()=>{
 const controller=new AbortController(),derive=jest.fn(async()=>{controller.abort();return 'text';});
 await expect(sharedRepositoryUnderstanding({scope:'cancelled-context',snapshot:'a',repoContext:{},userContext:{},settings:{},signal:controller.signal,derive})).rejects.toThrow(/cancelled/);
});
