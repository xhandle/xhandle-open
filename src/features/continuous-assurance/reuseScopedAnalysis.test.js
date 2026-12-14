import {runFingerprint} from '../code-architecture-context/codeAnalysisRun';
import {reusableExtraction} from './reuseScopedAnalysis';

global.TextEncoder=require('util').TextEncoder;
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});

test('scoped reuse requires exact source, settings, context and self-contained evidence',async()=>{
  const prior={sha:'b'.repeat(40),key:'fixture',path:'unit.js'};
  const settings={provider:'fixture',model:'test'};
  const inputs={snapshot:'c'.repeat(40),settings,context:'boundary',inputManifest:[{path:prior.path,textDigest:'same'}]};
  const requestFingerprint=await runFingerprint({...inputs,snapshot:prior.sha});
  const fingerprint=await runFingerprint({requestFingerprint,effectiveSettings:settings});
  const saved={
    metadata:{commitSha:prior.sha,sourceAnalysis:{manifestKey:prior.key+':run:'+fingerprint}},
    run:{scope:prior.key,status:'selected-files-analyzed',inputManifest:inputs.inputManifest,effectiveSettings:settings,fingerprint},
    rows:[{fromFile:prior.path,toFile:prior.path,lineage:{status:'current',runFingerprint:fingerprint}}]
  };
  expect(await reusableExtraction(saved,prior,inputs)).toMatchObject({reusedFrom:prior.sha});
  for(const change of [{context:'different'},{settings:{...settings,model:'changed'}},{inputManifest:[{path:prior.path,textDigest:'changed'}]}]){
    expect(await reusableExtraction(saved,prior,{...inputs,...change})).toBeNull();
  }
  saved.rows[0].toFile='external.js';
  expect(await reusableExtraction(saved,prior,inputs)).toBeNull();
});
