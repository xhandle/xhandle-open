import {assessNpmPair,dependencyPromotion} from './npmDependencyImpact';

global.TextEncoder=require('util').TextEncoder;
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
const observation={baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40)};
const paths=['package.json','package-lock.json'];
function snapshot(updated){
  const dependencies=updated?{'@example/unit':'1.0.0'}:{};
  const entry={version:'1.0.0',integrity:'synthetic',resolved:'https://example.invalid/unit',...(!updated?{dev:true}:{})};
  return [{dependencies},{lockfileVersion:3,packages:{
    '':{dependencies},
    'node_modules/@example/unit':{...entry,dependencies:{helper:'1.0.0'},...(updated?{license:'MIT'}:{})},
    'node_modules/helper':{...entry},
    'node_modules/other':{...entry,dev:true,description:'x'.repeat(70000)}
  }}];
}
function options(){
  const jobs=new Map(paths.map(path=>[path,{path,kind:'modified',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'}]));
  const readFile=jest.fn(async({path,ref})=>({content:JSON.stringify(snapshot(ref===observation.targetSha)[paths.indexOf(path)])}));
  return {repo:{owner:'example',repo:'fixture'},jobs,change:jobs.get(paths[1]),observation,readFile};
}
test('assesses both complete pinned manifests and records production promotions',async()=>{
  const args=options();
  const results=await assessNpmPair(args);
  expect(args.readFile).toHaveBeenCalledTimes(4);
  for(const path of paths){
    expect(results.get(path)).toMatchObject({decision:'no-impact',evidence:{path,...observation,
      delta:{direct:[{name:'@example/unit',version:'1.0.0'}],promoted:['node_modules/@example/unit','node_modules/helper']},
      beforeDigest:expect.stringMatching(/^[a-f0-9]{64}$/),afterDigest:expect.stringMatching(/^[a-f0-9]{64}$/)}});
  }
});
test.each(['integrity','resolved','version','hasInstallScript','dependencies','link'])('cannot waive changed %s',field=>{
  const next=snapshot(true);
  next[1].packages['node_modules/helper'][field]='changed';
  expect(dependencyPromotion(snapshot(false),next)).toBeNull();
});
test('unrelated promotions, script edits and inconsistent manifests require regular review',()=>{
  const next=snapshot(true);
  delete next[1].packages['node_modules/other'].dev;
  expect(dependencyPromotion(snapshot(false),next)).toBeNull();
  const scripts=snapshot(true);
  scripts[0].scripts={start:'node index.js'};
  expect(dependencyPromotion(snapshot(false),scripts)).toBeNull();
  const mismatch=snapshot(true);
  mismatch[1].packages[''].dependencies={};
  expect(dependencyPromotion(snapshot(false),mismatch)).toBeNull();
});
test.each([{referenced:true},{impacted:true},{afterMode:'100755'},{beforeEntryKind:'symlink'},{kind:'added'}])('keeps normal assessment for %p',override=>{
  const args=options();
  Object.assign(args.jobs.get(paths[0]),override);
  return expect(assessNpmPair(args)).resolves.toBeNull();
});
test('incomplete inputs and cancellation cannot produce a no-impact decision',async()=>{
  const args=options();
  args.readFile.mockResolvedValue({content:'{'});
  expect(await assessNpmPair(args)).toBeNull();
  args.readFile.mockRejectedValue(new DOMException('Canceled','AbortError'));
  await expect(assessNpmPair(args)).rejects.toMatchObject({name:'AbortError'});
});
