// Recreate historical records using unmodified v26 production modules.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),baseline='1bcae85f2736aad1c74bff7e3f8be0dce509b6c0';
const output=process.argv[2];if(!output)throw Error('Usage: node scripts/diagnostics/run-csci-v26-producer.cjs /absolute/output.json.gz');
if(!path.isAbsolute(output)||fs.existsSync(output))throw Error('Choose a fresh absolute output path outside tracked source.');
const work=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-v26-source-')),archive=path.join(work,'source.tar');
function run(command,args,options={}){const result=spawnSync(command,args,{cwd:root,stdio:'inherit',...options});if(result.status!==0)throw Error(command+' failed: '+result.status);}
run('git',['archive','--output='+archive,baseline]);run('tar',['-xf',archive,'-C',work]);fs.unlinkSync(archive);
fs.symlinkSync(path.join(root,'node_modules'),path.join(work,'node_modules'),'dir');
const test='src/features/code-architecture-hazard-analysis/csci26Release.test.js';fs.copyFileSync(path.join(__dirname,'fixtures/csci-v26-producer.js'),path.join(work,test));
run(process.execPath,[path.join(root,'node_modules/react-app-rewired/bin/index.js'),'test','--watch=false','--runInBand','--runTestsByPath',test],{cwd:work,env:{...process.env,PATH:[path.dirname(process.execPath),process.env.PATH].filter(Boolean).join(path.delimiter),NODE_OPTIONS:[process.env.NODE_OPTIONS,'--max-old-space-size=8192'].filter(Boolean).join(' '),CI:'true',CSCI_V26_OUTPUT:output},timeout:2100000});
console.log('V26_FIXTURE '+output+' baseline '+baseline+' isolated source '+work);
