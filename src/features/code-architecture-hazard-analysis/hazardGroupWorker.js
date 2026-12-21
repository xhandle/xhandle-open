/* global globalThis,BigInt,BigInt64Array */
import {groupHazards} from './hazardGroupClustering';

// WordPiece over already normalized, lower-case descriptions.
function tokenize(text,vocab){
  const ids=[vocab['[CLS]']];
  for(const word of text.split(' ')){
    const pieces=[];
    let pos=0;
    while(pos<word.length && word.length<=100){
      let end=word.length;
      while(end>pos){
        const piece=(pos?'##':'')+word.slice(pos,end);
        if(Object.prototype.hasOwnProperty.call(vocab,piece)){pieces.push(vocab[piece]);break;}
        end--;
      }
      if(end===pos)break;
      pos=end;
    }
    if(pos===word.length)ids.push(...pieces);
    else ids.push(vocab['[UNK]']);
    if(ids.length>=127)break;
  }
  return [...ids.slice(0,127),vocab['[SEP]']];
}
async function embed(texts,progress){
  const base=new URL((process.env.PUBLIC_URL||'')+'/hazard-model/',globalThis.location.href).href;
  // Electron serves the app through a custom protocol. Load the binaries as
  // bytes and give the ES module a JavaScript MIME type on every platform.
  const read=async name=>{
    const response=await fetch(base+name);
    if(!response.ok)throw Error('Missing local asset '+name);
    return response;
  };
  const bytes=async name=>new Uint8Array(await (await read(name)).arrayBuffer());
  globalThis.importScripts(base+'ort.wasm.min.js');
  const ort=globalThis.ort;
  ort.env.wasm.numThreads=1;
  const {model:{vocab}}=await (await read('tokenizer.json')).json();
  const glue=await (await read('ort-wasm-simd-threaded.mjs')).text();
  const moduleUrl=URL.createObjectURL(new Blob([glue],{type:'text/javascript'}));
  // A blob module has no relative URL base. Give the WASM loader its own
  // absolute URL so it never resolves a sibling path against import.meta.url.
  const wasmUrl=URL.createObjectURL(new Blob([await bytes('ort-wasm-simd-threaded.wasm')],{type:'application/wasm'}));
  let session;
  try{
    ort.env.wasm.wasmPaths={mjs:moduleUrl,wasm:wasmUrl};
    session=await ort.InferenceSession.create(await bytes('model_quantized.onnx'),{executionProviders:['wasm']});
  }finally{URL.revokeObjectURL(moduleUrl);URL.revokeObjectURL(wasmUrl);}
  const out=[];
  try{
    for(let start=0;start<texts.length;start+=32){
      const batch=texts.slice(start,start+32).map(x=>tokenize(x,vocab));
      const width=Math.max(...batch.map(ids=>ids.length)),size=batch.length*width;
      const ids=new BigInt64Array(size),mask=new BigInt64Array(size);
      batch.forEach((tokens,i)=>tokens.forEach((v,j)=>{ids[i*width+j]=BigInt(v);mask[i*width+j]=BigInt(1);}));
      const tensor=data=>new ort.Tensor('int64',data,[batch.length,width]);
      const result=await session.run({input_ids:tensor(ids),attention_mask:tensor(mask),token_type_ids:tensor(new BigInt64Array(size))});
      const {data,dims}=result[session.outputNames[0]];
      const dim=dims[2];
      batch.forEach((tokens,i)=>{
        const v=new Float32Array(dim);
        for(let j=0;j<tokens.length;j++)for(let k=0;k<dim;k++)v[k]+=data[(i*width+j)*dim+k];
        const norm=Math.hypot(...v);
        if(!norm)throw Error('Invalid embedding');
        out.push(v.map(x=>x/norm));
      });
      progress(out.length,texts.length);
    }
    return out;
  }finally{await session.release();}
}
globalThis.onmessage=async({data})=>{
  try{
    const result=await groupHazards(data,embed,(done,total)=>globalThis.postMessage({done,total}));
    globalThis.postMessage({result});
  }catch(error){globalThis.postMessage({error:error.message});}
};
