import {sha256} from 'hash.js';
import {createHazardTaskYield} from './hazardTaskYield';

// JSON-compatible fragments, bounded even for a single long source string.
// Checkpoint keys must remain SHA-256(JSON.stringify(value)); do not replace
// them with hashes of a compact representation or invalidate saved work.
export function createHazardJsonEncoder() {
  const values=new WeakMap();let bytes=0;
  return {cooperate:createHazardTaskYield(),get:value=>values.get(value),set(value,text){
    if(text.length<=65536 && bytes+text.length*2<=4*1024*1024){values.set(value,text);bytes+=text.length*2;}
  }};
}
export function* hazardJsonParts(value,{encoder}={}) {
  const ancestors=new Set();
  function* string(text) {
    yield '"';
    for(let start=0;start<text.length;){
      let end=Math.min(text.length,start+4096);
      if(end<text.length && /[\uD800-\uDBFF]/.test(text[end-1]))end--;
      yield JSON.stringify(text.slice(start,end)).slice(1,-1);start=end;
    }
    yield '"';
  }
  const normalize=(item,key)=>{
    if(item && typeof item.toJSON==='function')item=item.toJSON(key);
    if(item instanceof Number || item instanceof String || item instanceof Boolean)item=item.valueOf();
    return item;
  };
  function* visit(input,key='',array=false,normalized=false) {
    const cacheable=input && typeof input==='object' && !input.toJSON && encoder;
    const cached=cacheable?encoder.get(input):undefined;
    if(cached!==undefined){
      for(let start=0;start<cached.length;){
        let end=Math.min(cached.length,start+4096);
        if(end<cached.length && /[\uD800-\uDBFF]/.test(cached[end-1]))end--;
        yield cached.slice(start,end);start=end;
      }
      return;
    }
    let size=0,parts=[];
    for(const part of serialize(input,key,array,normalized)){
      if(cacheable){size+=part.length;if(size<=65536)parts.push(part);else parts=[];}
      yield part;
    }
    if(cacheable && size<=65536)encoder.set(input,parts.join(''));
  }
  function* serialize(input,key='',array=false,normalized=false) {
    const item=normalized?input:normalize(input,key);
    if(item===null){yield 'null';return;}
    if(typeof item==='string'){yield* string(item);return;}
    if(typeof item!=='object'){
      const encoded=JSON.stringify(item);
      if(encoded!==undefined)yield encoded;else if(array)yield 'null';
      return;
    }
    if(ancestors.has(item))throw new TypeError('Converting circular structure to JSON');
    ancestors.add(item);
    if(Array.isArray(item)){
      yield '[';
      for(let i=0;i<item.length;i++){if(i)yield ',';yield* visit(item[i],String(i),true);}
      yield ']';
    }else{
      yield '{';let first=true;
      for(const name of Object.keys(item)){
        const child=normalize(item[name],name);
        // Application checkpoint records are plain data. Preserve ordinary
        // JSON omissions, including undefined object properties.
        if(child===undefined || typeof child==='function' || typeof child==='symbol')continue;
        if(!first)yield ',';first=false;yield* string(name);yield ':';yield* visit(child,name,false,true);
      }
      yield '}';
    }
    ancestors.delete(item);
  }
  yield* visit(value);
}

export function hazardJsonSize(value,limit=Infinity) {
  let chars=0;
  for(const part of hazardJsonParts(value)){chars+=part.length;if(chars>limit)return chars;}
  return chars;
}
export function hazardJsonKey(value) {
  const hash=sha256();
  // Keep hash.js byte-array conversions bounded without hashing each
  // punctuation token separately. Fragments never split a surrogate pair.
  let buffer='';
  for(const part of hazardJsonParts(value)){
    buffer+=part;
    if(buffer.length>=16384){hash.update(buffer);buffer='';}
  }
  if(buffer)hash.update(buffer);
  return hash.digest('hex');
}
export async function hazardJsonDigest(value,{signal,onSize=()=>{},encoder}={}) {
  const yieldTask=encoder?.cooperate || createHazardTaskYield(signal),hash=sha256();
  const cooperate=async()=>{
    if(signal?.aborted)throw new DOMException('Hazard analysis cancelled.','AbortError');
    await yieldTask();
    if(signal?.aborted)throw new DOMException('Hazard analysis cancelled.','AbortError');
  };
  // Native hashing is substantially faster for normal records. Admission is
  // bounded before joining/encoding (at most 4 Mi UTF-16 units, 16 MiB UTF-8).
  // Larger records stream through the incremental fallback without a full
  // string or full byte buffer. Hash only one record at a time in callers.
  const nativeLimit=4*1024*1024;
  const native=typeof crypto!=='undefined' && crypto.subtle && typeof TextEncoder!=='undefined';
  let parts=native?[]:null,buffer='',chars=0;
  for(const part of hazardJsonParts(value,{encoder})){
    chars+=part.length;buffer+=part;
    if(buffer.length>=16384){
      if(parts && chars<=nativeLimit)parts.push(buffer);
      else{
        if(parts){for(const saved of parts){hash.update(saved);await cooperate();}parts=null;}
        hash.update(buffer);
      }
      buffer='';await cooperate();
    }
  }
  if(parts && chars<=nativeLimit){
    if(buffer)parts.push(buffer);
    await cooperate();
    const bytes=new TextEncoder().encode(parts.join(''));
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    await cooperate();onSize(chars*2);
    return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  }
  if(parts)for(const saved of parts){hash.update(saved);await cooperate();}
  if(buffer)hash.update(buffer);
  await cooperate();onSize(chars*2);
  return hash.digest('hex');
}
