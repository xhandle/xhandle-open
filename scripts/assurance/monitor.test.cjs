const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const {monitor}=require('./monitor.cjs');
test('one runner claims a due check, persists a pinned diff and skips duplicate work after restart',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'assurance-job-'));
  const output=path.join(root,'reports');
  const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
  try{
    git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');
    git('remote','add','origin','https://github.com/example/source.git');
    await fs.writeFile(path.join(root,'original.py'),'pass\n');git('add','original.py');git('commit','-qm','base');
    const baselineSha=git('rev-parse','HEAD');
    git('mv','original.py','renamed.py');git('commit','-qm','rename');
    git('update-ref','refs/remotes/origin/main','HEAD');
    const config={format:1,owner:'example',repo:'source',branch:'main',baselineSha,frequency:'1',source:'synthetic',generation:0};
    const checks=await Promise.all([1,2].map(()=>monitor(config,root,output,{fetch:false})));
    const reports=checks.filter(Boolean);assert.equal(reports.length,1);
    const report=JSON.parse(await fs.readFile(path.join(output,reports[0]),'utf8'));
    assert.equal(report.targetSha,git('rev-parse','HEAD'));
    assert.deepEqual(report.changes,[{kind:'renamed',previousPath:'original.py',path:'renamed.py'}]);
    assert.equal(await monitor(config,root,output,{fetch:false}),undefined);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
