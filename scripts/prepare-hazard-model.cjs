// Stage only public model assets at build time. The renderer never contacts a model host.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const target = path.resolve(__dirname, '../public/hazard-model');
const model = 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9/';
const runtime = 'https://raw.githubusercontent.com/microsoft/onnxruntime/v1.20.1/';
const files = [
  [model+'onnx/model_quantized.onnx','afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1'],
  [model+'tokenizer.json','da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0'],
  [runtime+'LICENSE','2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c'],
  [runtime+'ThirdPartyNotices.txt','cf7342f7ba482ef715ae58f5f497a8d3564fa255164175aea324cd293c5701a0'],
  ['https://www.apache.org/licenses/LICENSE-2.0.txt','cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'],
];
async function prepare() {
  fs.mkdirSync(target,{recursive:true});
  for (const name of ['ort.wasm.min.js','ort-wasm-simd-threaded.wasm','ort-wasm-simd-threaded.mjs']) {
    fs.copyFileSync(path.resolve(__dirname,'../node_modules/onnxruntime-web/dist',name),path.join(target,name));
  }
  await Promise.all(files.map(async ([url,digest])=>{
    const name=path.join(target,path.basename(url));
    const valid=bytes=>createHash('sha256').update(bytes).digest('hex')===digest;
    if(fs.existsSync(name)&&valid(fs.readFileSync(name)))return;
    const response=await fetch(url,{signal:AbortSignal.timeout(90000)});
    if(!response.ok)throw Error('Could not stage '+url);
    const bytes=Buffer.from(await response.arrayBuffer());
    if(!valid(bytes))throw Error('Unexpected model asset digest for '+url);
    fs.writeFileSync(name,bytes);
  }));
  fs.writeFileSync(path.join(target,'NOTICE.txt'),'Xenova/all-MiniLM-L6-v2 (Apache 2.0, LICENSE-2.0.txt)\n'+model+'\nONNX Runtime Web 1.20.1 (MIT, LICENSE and ThirdPartyNotices.txt)\n');
}
prepare().catch(error=>{console.error(error);process.exitCode=1;});
