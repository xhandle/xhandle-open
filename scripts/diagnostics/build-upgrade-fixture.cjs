// Diagnostic bundle injected into disposable profiles; not included in the application.
const fs=require('node:fs'),path=require('node:path'),webpack=require('webpack');
const root=path.resolve(__dirname,'../..');
async function build(output){
 fs.mkdirSync(output,{recursive:true});const p=f=>JSON.stringify(path.join(root,'src',f));
 fs.writeFileSync(path.join(output,'entry.js'),`
import * as storage from ${p('features/code-architecture-assurance/codeArchitectureStorage.js')};
import * as chunks from ${p('features/code-architecture-storage/chunkedRecord.js')};
import {getLatestCodeArchitectureHazardRun,getCodeArchitectureHazardRunById} from ${p('features/code-architecture-hazard-analysis/codeArchitectureHazardStore.js')};
import {openBoundedHazardStore} from ${p('features/code-architecture-hazard-analysis/boundedHazardStore.js')};
import {answer} from ${p('features/code-architecture-hazard-analysis/fastHazardTestFixtures.js')};
window.upgradeAPI={...storage,...chunks,getLatestCodeArchitectureHazardRun,getCodeArchitectureHazardRunById,openBoundedHazardStore,answer};
`);
 const compiler=webpack({mode:'production',entry:path.join(output,'entry.js'),output:{path:output,filename:'upgrade-fixture.js',publicPath:'xhandle://app/',chunkFilename:'[contenthash].worker.js'},optimization:{minimize:false},devtool:false,plugins:[new webpack.DefinePlugin({'process.env':JSON.stringify({NODE_ENV:'production',PUBLIC_URL:''})})],resolve:{modules:[path.join(root,'node_modules'),'node_modules'],extensions:['.js','.jsx']}});
 await new Promise((resolve,reject)=>compiler.run((error,stats)=>compiler.close(()=>error||stats.hasErrors()?reject(error||Error(stats.toString({all:false,errors:true}))):resolve())));
 return path.join(output,'upgrade-fixture.js');
}
module.exports={build};if(require.main===module)build(path.resolve(process.argv[2])).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});
