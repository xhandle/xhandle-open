import {assertHazardRecordBudget,hazardJsonBytes} from './hazardPageBudget';
import {encodeCompact,decodeCompact} from '../code-architecture-transfer/compactArchiveCodec';
const MAX_BYTES=16*1024*1024;
async function transform(bytes,stream,limit){
 const writer=stream.writable.getWriter(),reader=stream.readable.getReader();
 const writing=(async()=>{await writer.write(bytes);await writer.close();})();writing.catch(()=>{});
 const chunks=[];let length=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>limit)throw Error('Hazard page exceeds decoded byte limit.');chunks.push(value);}await writing;}
 catch(error){await reader.cancel(error).catch(()=>{});await writing.catch(()=>{});throw error;}
 const result=new Uint8Array(length);let offset=0;for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length;}return result;
}
export async function packHazardPage(values){
 // Reject oversized input before compact encoding creates another object graph.
 await assertHazardRecordBudget(values,{limit:MAX_BYTES});
 const encoded=await encodeCompact(values);
 if(hazardJsonBytes(encoded,MAX_BYTES)>MAX_BYTES)throw Error('Hazard page exceeds encoded byte limit.');
 const bytes=new TextEncoder().encode(JSON.stringify(encoded));
 if(bytes.length>MAX_BYTES)throw Error('Hazard page exceeds encoded byte limit.');
 return {encoding:'compact-gzip-v1',decodedBytes:bytes.length,data:await transform(bytes,new CompressionStream('gzip'),MAX_BYTES)};
}
export async function unpackHazardPage(packed){
 if(packed?.encoding!=='compact-gzip-v1' || !Number.isSafeInteger(packed.decodedBytes) || packed.decodedBytes<1 || packed.decodedBytes>MAX_BYTES)throw Error('Invalid compressed hazard page.');
 const bytes=await transform(packed.data,new DecompressionStream('gzip'),packed.decodedBytes);
 if(bytes.length!==packed.decodedBytes)throw Error('Hazard page decoded length mismatch.');
 return decodeCompact(JSON.parse(new TextDecoder().decode(bytes)));
}
