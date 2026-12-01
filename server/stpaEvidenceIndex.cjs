// Lossless indexed access to wide, repeated source evidence without widening tool output limits.
const crypto=require('node:crypto');
function indexEvidence(db,sources){
 db.exec('CREATE TABLE evidence_fields (source_table TEXT,ordinal INTEGER,path TEXT,value_type TEXT,value TEXT,content_id TEXT); CREATE TABLE source_parts (content_id TEXT,part INTEGER,value TEXT,PRIMARY KEY(content_id,part)); CREATE INDEX evidence_fields_record ON evidence_fields(source_table,ordinal,path);');
 const field=db.prepare('INSERT INTO evidence_fields VALUES (?,?,?,?,?,?)'),part=db.prepare('INSERT INTO source_parts VALUES (?,?,?)'),seen=new Set();
 let records=0,wideRecords=0,fields=0;
 const escape=key=>String(key).replace(/~/g,'~0').replace(/\//g,'~1');
 function visit(table,ordinal,path,value){
  if(value!==null&&typeof value==='object'){
   const entries=Object.entries(value);if(entries.length){for(const [key,item] of entries)visit(table,ordinal,path+'/'+escape(key),item);return;}
  }
  const type=value===null?'null':Array.isArray(value)?'array':typeof value;
  const text=type==='string'?value:JSON.stringify(value);let contentId=null,inline=text;
  if(text?.length>1200){
   contentId=crypto.createHash('sha256').update(text).digest('hex');inline=null;
   if(!seen.has(contentId)){
    seen.add(contentId);let offset=0,index=0;
    while(offset<text.length){let end=Math.min(offset+6000,text.length);if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]))end--;part.run(contentId,index++,text.slice(offset,end));offset=end;}
   }
  }
  field.run(table,ordinal,path,type,inline??null,contentId);fields++;
 }
 for(const [table,items] of Object.entries(sources))if(Array.isArray(items))for(const [ordinal,item] of items.entries()){
  records++;if(Buffer.byteLength(JSON.stringify(item))>40000)wideRecords++;visit(table,ordinal,'',item);
 }
 return {records,wideRecords,fields,uniqueLongValues:seen.size};
}
module.exports={indexEvidence};
