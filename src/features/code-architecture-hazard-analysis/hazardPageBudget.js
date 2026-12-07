import {streamValue} from '../code-architecture-transfer/archiveValueStream';
import {hazardJsonParts} from './hazardJson';
import {createHazardTaskYield} from './hazardTaskYield';

export const HAZARD_PAGE_BYTES = 8 * 1024 * 1024;
export const HAZARD_BATCH_BYTES = 32 * 1024 * 1024;
const oversized = () => Object.assign(new Error('An oversized hazard record exceeds the safe memory budget. Saved results and checkpoints are retained; reduce the selected evidence scope before continuing.'), {code:'HAZARD_RECORD_TOO_LARGE'});

function utf8Bytes(text) {
  let bytes=0;
  for(const char of text){const code=char.codePointAt(0);bytes+=code<128?1:code<2048?2:code<65536?3:4;}
  return bytes;
}

// Count bounded fragments, never stringify/encode the entire candidate to ask
// whether it fits. This is exact for JSON and stops as soon as the limit fails.
export function hazardJsonBytes(value, limit = Infinity) {
  let bytes=0;
  for(const part of hazardJsonParts(value)){bytes+=utf8Bytes(part);if(bytes>limit)break;}
  return bytes;
}

// A conservative wire/working-size estimate including structured values that
// JSON omits (Set, Map, binary, undefined). Token framing and the factor of two
// allow compact-envelope overhead and UTF-16 storage. It is not measured heap.
export async function hazardRecordBudget(value,{signal,limit=HAZARD_PAGE_BYTES}={}) {
  const cooperate=createHazardTaskYield(signal);let bytes=32;
  for await(const token of streamValue(value)){
    bytes+=2*utf8Bytes(JSON.stringify(token));
    if(bytes>limit)return bytes;
    await cooperate();
  }
  if(signal?.aborted)throw new DOMException('Hazard analysis cancelled.','AbortError');
  return bytes;
}

export async function* hazardBytePages(values,{offset=0,maxRows=256,maxBytes=HAZARD_PAGE_BYTES,signal}={}) {
  let rows=[],bytes=32,start=offset;
  for(let index=offset;index<values.length;index++){
    const size=await hazardRecordBudget(values[index],{signal,limit:maxBytes});
    if(size+32>maxBytes)throw oversized();
    if(rows.length && (rows.length===maxRows || bytes+size>maxBytes)){
      yield {offset:start,rows,bytes};start=index;rows=[];bytes=32;
    }
    rows.push(values[index]);bytes+=size;
  }
  if(rows.length)yield {offset:start,rows,bytes};
}

export async function assertHazardRecordBudget(value,{signal,limit=HAZARD_PAGE_BYTES}={}) {
  if(await hazardRecordBudget(value,{signal,limit})>limit)throw oversized();
}
