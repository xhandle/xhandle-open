import {sha256} from 'hash.js';
import {hazardJsonParts,hazardJsonDigest,hazardJsonKey,hazardJsonSize} from './hazardJson';

const hash=value=>sha256().update(JSON.stringify(value)).digest('hex');
test.each([
 {a:undefined,b:null,c:[undefined,NaN,Infinity,true,false,0,-0]},
 {text:'"\\\n界😀\ud800\udc00',date:new Date('2020-01-01T00:00:00Z')},
 {text:'x'.repeat(4095)+'😀'+'y'.repeat(20000)+'\ud800'},
])('streamed checkpoint keys preserve legacy JSON/UTF-8 identity',async value=>{
 expect([...hazardJsonParts(value)].join('')).toBe(JSON.stringify(value));
 expect(hazardJsonKey(value)).toBe(hash(value));
 expect(await hazardJsonDigest(value)).toBe(hash(value));
 expect(hazardJsonSize(value)).toBe(JSON.stringify(value).length);
});
test('large checkpoint hashing services cancellation without a whole-value string',async()=>{
 const controller=new AbortController(),value={evidence:Array(200).fill('source '.repeat(10000))};
 const stringify=jest.spyOn(JSON,'stringify');
 const pending=hazardJsonDigest(value,{signal:controller.signal});
 setTimeout(()=>controller.abort(),0);
 await expect(pending).rejects.toHaveProperty('name','AbortError');
 expect(stringify.mock.calls.some(([input])=>input===value || input===value.evidence)).toBe(false);
 stringify.mockRestore();
});
test('cycles fail explicitly while shared evidence remains valid',()=>{
 const node={text:'shared'},value=[node,node];expect(hazardJsonKey(value)).toBe(hash(value));
 node.self=node;expect(()=>hazardJsonKey(node)).toThrow(TypeError);
});

test('toJSON omissions, key-sensitive values and sparse arrays match legacy keys',async()=>{
 const custom={toJSON(key){return key==='omit'?undefined:{key};}};
 const value={omit:custom,keep:custom,array:[,undefined,custom],numbers:[new Number(2),new String('text')]};
 expect([...hazardJsonParts(value)].join('')).toBe(JSON.stringify(value));
 expect(await hazardJsonDigest(value)).toBe(hash(value));
});

test('native digest admission falls back before allocating an oversized byte buffer',async()=>{
 const descriptor=Object.getOwnPropertyDescriptor(global,'crypto'),priorEncoder=global.TextEncoder;
 const digest=jest.fn(async()=>new Uint8Array(32).buffer);
 Object.defineProperty(global,'crypto',{configurable:true,value:{subtle:{digest}}});global.TextEncoder=require('util').TextEncoder;
 try{
  const value={evidence:'界😀'.repeat(1400000)};
  expect(await hazardJsonDigest(value)).toBe(require('crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex'));
  expect(digest).not.toHaveBeenCalled();
 }finally{if(descriptor)Object.defineProperty(global,'crypto',descriptor);else delete global.crypto;global.TextEncoder=priorEncoder;}
});
