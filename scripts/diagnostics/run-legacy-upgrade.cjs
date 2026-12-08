// Three fresh processes: old durable records -> interrupted continuation -> completion.
// Synthetic provider only. This is not a native installer/updater test.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..');
const output=fs.mkdtempSync(path.join(os.tmpdir(),'xhandle-legacy-upgrade-'));
for(const phase of ['baseline','resume','finish']){
 const log=fs.openSync(path.join(output,phase+'.log'),'w');
 const run=spawnSync(process.execPath,[path.join(root,'node_modules/react-scripts/bin/react-scripts.js'),'test','--watch=false','--runInBand','--runTestsByPath','src/features/code-architecture-hazard-analysis/legacyUpgradeRestart.test.js'],{cwd:root,env:{...process.env,CI:'true',STPA_UPGRADE_PHASE:phase,STPA_UPGRADE_OUTPUT:output},stdio:['ignore',log,log],timeout:120000});
 fs.closeSync(log);
 if(run.status!==0){console.error('FAILED',phase,output,run.error?.message||'');process.exit(1);}
}
const result=JSON.parse(fs.readFileSync(path.join(output,'finish.json')));
console.log(JSON.stringify({output,originalRecordsUnchanged:result.originalRecordsUnchanged,completed:result.completed,total:result.total,previouslyCompletedReassessed:result.previouslyCompletedReassessed,stableRunIdAcrossSecondRestart:result.stableRunIdAcrossSecondRestart,nativeUpdaterTested:false}));
