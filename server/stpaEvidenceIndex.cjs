// Lossless indexed access to wide, repeated source evidence without widening tool output limits.
const crypto=require('node:crypto');
function createEvidenceIndexer(db,{initialize=true}={}){
 if(initialize)db.exec('CREATE TABLE evidence_fields (source_table TEXT,ordinal INTEGER,path TEXT,value_type TEXT,value TEXT,content_id TEXT); CREATE TABLE source_parts (content_id TEXT,part INTEGER,value TEXT,PRIMARY KEY(content_id,part)); CREATE INDEX evidence_fields_record ON evidence_fields(source_table,ordinal,path);');
 const field=db.prepare('INSERT INTO evidence_fields VALUES (?,?,?,?,?,?)'),part=db.prepare('INSERT INTO source_parts VALUES (?,?,?)');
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
   if(!db.prepare('SELECT 1 FROM source_parts WHERE content_id=? LIMIT 1').get(contentId)){let offset=0,index=0;
    while(offset<text.length){let end=Math.min(offset+6000,text.length);if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]))end--;part.run(contentId,index++,text.slice(offset,end));offset=end;}
   }
  }
  field.run(table,ordinal,path,type,inline??null,contentId);fields++;
 }
 return {add(table,ordinal,item){records++;if(Buffer.byteLength(JSON.stringify(item))>40000)wideRecords++;visit(table,ordinal,'',item);},stats(){return {records,wideRecords,fields,uniqueLongValues:db.prepare('SELECT count(DISTINCT content_id) AS count FROM source_parts').get().count};}};
}
function indexEvidence(db,sources){
 const index=createEvidenceIndexer(db);
 for(const [table,items] of Object.entries(sources))if(Array.isArray(items))for(const [ordinal,item] of items.entries())index.add(table,ordinal,item);
 return index.stats();
}
module.exports={indexEvidence,createEvidenceIndexer};
