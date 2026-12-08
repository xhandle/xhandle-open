const fs=require('node:fs'),path=require('node:path'),webpack=require('webpack');
async function build(output){
 fs.mkdirSync(output,{recursive:true});const root=path.resolve(__dirname,'../..');
 const compiler=webpack({mode:'production',entry:path.join(__dirname,'fixtures/csci-capacity.js'),output:{path:output,filename:'csci.seed.js',publicPath:'xhandle://app/',chunkFilename:'[contenthash].worker.js'},optimization:{minimize:false},devtool:false,
  plugins:[new webpack.NormalModuleReplacementPlugin(/aiAnalysisSTPA(?:\.js)?$/,path.join(__dirname,'fixtures/csci-synthetic-provider.js')),new webpack.DefinePlugin({'process.env':JSON.stringify({NODE_ENV:'production',PUBLIC_URL:''})})],resolve:{modules:[path.join(root,'node_modules'),'node_modules'],extensions:['.js','.jsx']}});
 await new Promise((resolve,reject)=>compiler.run((error,stats)=>compiler.close(()=>error||stats.hasErrors()?reject(error||Error(stats.toString({all:false,errors:true}))):resolve())));
 return path.join(output,'csci.seed.js');
}
module.exports={build};
