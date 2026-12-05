// Durable whole-dataset review storage. The renderer uploads bounded pages;
// SQLite owns indexes and aggregates, with no all-assessment JavaScript array.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const quote=value=>'"'+value.replace(/"/g,'""')+'"';
const pack=value=>zlib.gzipSync(Buffer.from(JSON.stringify(value)));
const unpack=value=>JSON.parse(zlib.gunzipSync(value,{maxOutputLength:16*1024*1024}).toString());
const failure=message=>Object.assign(Error(message),{code:'CLAUDE_CODE_REVIEW_INVALID'});
const refs=[['Hazard → Loss ID','Loss ID'],['UCA → Hazard ID','Hazard ID'],['Causal Scenario → UCA ID','UCA ID'],['Safety Constraint → UCA ID','UCA ID']];
function openOrdinalReview(directory,{readOnly=false}={}){
 const {DatabaseSync}=require('node:sqlite'),file=path.join(directory,'ordinal.sqlite');
 const db=new DatabaseSync(file,{readOnly,allowExtension:false});if(!readOnly){fs.chmodSync(file,0o600);db.exec('PRAGMA journal_mode=WAL; PRAGMA cache_size=-8192; PRAGMA temp_store=FILE;');}
 db.function('hazard_json',{deterministic:true},value=>JSON.stringify(unpack(value)));
 return db;
}
async function createOrdinalReview(directory,header){
 const contract=await import('../src/lib/claudeCodeStpaReviewContract.mjs');
 if(header.version!==contract.VERSION || !Number.isSafeInteger(header.total) || header.total<1 || !Number.isSafeInteger(header.sourceCount) || header.sourceCount<1 || !Array.isArray(header.columns) || header.columns.length>256 || Buffer.byteLength(JSON.stringify(header))>65536)throw failure('Invalid bounded review manifest.');
 const names=header.columns.map(column=>column.name);if(names.some(name=>typeof name!=='string'||!name)||new Set(names).size!==names.length)throw failure('Invalid review columns.');
 fs.mkdirSync(directory,{recursive:true,mode:0o700});const db=openOrdinalReview(directory);
 try{
  db.exec('CREATE TABLE IF NOT EXISTS manifest (key TEXT PRIMARY KEY,value TEXT); CREATE TABLE IF NOT EXISTS review_rows (ordinal INTEGER PRIMARY KEY,id TEXT UNIQUE,case_key TEXT,original_case TEXT,cells BLOB,locked BLOB,active INTEGER DEFAULT 1); CREATE INDEX IF NOT EXISTS rows_by_case ON review_rows(case_key,active); CREATE TABLE IF NOT EXISTS review_pages (kind TEXT,offset INTEGER,count INTEGER,digest TEXT,PRIMARY KEY(kind,offset)); CREATE TABLE IF NOT EXISTS review_sources (ordinal INTEGER PRIMARY KEY,value BLOB); CREATE TABLE IF NOT EXISTS entity_ids (kind TEXT,value TEXT,row_id TEXT,PRIMARY KEY(kind,value,row_id)); CREATE TABLE IF NOT EXISTS entity_refs (kind TEXT,value TEXT,row_id TEXT); CREATE INDEX IF NOT EXISTS refs_by_entity ON entity_refs(kind,value);');
  const prior=db.prepare("SELECT value FROM manifest WHERE key='header'").get();if(prior){if(prior.value!==JSON.stringify(header))throw failure('The review input changed.');return;}
  db.exec('BEGIN IMMEDIATE');try{
  db.prepare('INSERT INTO manifest VALUES (?,?)').run('header',JSON.stringify(header));db.prepare('INSERT INTO manifest VALUES (?,?)').run('progress',JSON.stringify({rows:0,sources:0,revision:0,status:'uploading'}));
  db.exec('CREATE VIEW assessments AS SELECT id AS _assessment_id,'+names.map(name=>`json_extract(hazard_json(cells),${"'$.\""+name.replace(/'/g,"''").replace(/"/g,'\\"')+"\"'"}) AS ${quote(name)}`).join(',')+' FROM review_rows WHERE active=1; CREATE VIEW evidence AS SELECT ordinal,hazard_json(value) AS value FROM review_sources;');
  db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
 }finally{db.close();}
}
const get=(db,key)=>JSON.parse(db.prepare('SELECT value FROM manifest WHERE key=?').get(key).value);
const put=(db,key,value)=>db.prepare('INSERT OR REPLACE INTO manifest VALUES (?,?)').run(key,JSON.stringify(value));
function indexReferences(db,row){
 db.prepare('DELETE FROM entity_ids WHERE row_id=?').run(row.id);db.prepare('DELETE FROM entity_refs WHERE row_id=?').run(row.id);
 if(row.cells['Guide Phrase Applicable']!=='Yes')return;
 const split=value=>String(value||'').split(/[;,\n]+/).map(v=>v.trim()).filter(Boolean);
 for(const kind of new Set(refs.map(([,kind])=>kind)))for(const value of split(row.cells[kind]))db.prepare('INSERT OR IGNORE INTO entity_ids VALUES (?,?,?)').run(kind,value,row.id);
 for(const [field,kind] of refs)if(Object.hasOwn(row.cells,field))for(const value of split(row.cells[field]))db.prepare('INSERT INTO entity_refs VALUES (?,?,?)').run(kind,value,row.id);
}
async function ingestOrdinalPage(directory,kind,offset,values){
 if(!['rows','sources'].includes(kind)||!Number.isSafeInteger(offset)||offset<0||!Array.isArray(values)||!values.length||values.length>256||Buffer.byteLength(JSON.stringify(values))>8*1024*1024)throw failure('Invalid review upload page.');
 const contract=await import('../src/lib/claudeCodeStpaReviewContract.mjs'),db=openOrdinalReview(directory);
 try{
  const header=get(db,'header'),progress=get(db,'progress'),digest=hash(values),prior=db.prepare('SELECT * FROM review_pages WHERE kind=? AND offset=?').get(kind,offset);
  if(prior){if(prior.digest!==digest || prior.count!==values.length)throw failure('Review page retry differs from committed content.');return progress;}
  if(progress.status!=='uploading'||progress[kind]!==offset||offset+values.length>(kind==='rows'?header.total:header.sourceCount))throw failure('Review upload has a gap or changed scope.');
  if(kind==='rows')contract.assertPackage({...header,rows:values.map(row=>({id:row.id,cells:row.cells}))});
  db.exec('BEGIN IMMEDIATE');try{
   values.forEach((value,i)=>{if(kind==='sources'){db.prepare('INSERT INTO review_sources VALUES (?,?)').run(offset+i,pack(value));return;}if(value.id!==`HA-${offset+i+1}`)throw failure('Review assessment ordinal changed.');
    const key=hash(contract.caseKey(value));db.prepare('INSERT INTO review_rows (ordinal,id,case_key,original_case,cells,locked) VALUES (?,?,?,?,?,?)').run(offset+i,value.id,key,key,pack(value.cells),pack(value.analystValues||{}));indexReferences(db,value);
   });db.prepare('INSERT INTO review_pages VALUES (?,?,?,?)').run(kind,offset,values.length,digest);const next={...progress,[kind]:offset+values.length};put(db,'progress',next);db.exec('COMMIT');return next;
  }catch(error){db.exec('ROLLBACK');throw error;}
 }finally{db.close();}
}
function ordinalReviewPage(directory,offset=0,limit=128){
 if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>256)throw failure('Invalid review read range.');
 const db=openOrdinalReview(directory,{readOnly:true});try{const rows=[];let bytes=0;for(const row of db.prepare('SELECT ordinal,id,cells,locked FROM review_rows WHERE ordinal>=? ORDER BY ordinal LIMIT ?').iterate(offset,limit)){const value={ordinal:row.ordinal,id:row.id,cells:unpack(row.cells),analystValues:unpack(row.locked)},size=Buffer.byteLength(JSON.stringify(value));if(rows.length && bytes+size>8*1024*1024)break;rows.push(value);bytes+=size;}return {rows,nextOffset:rows.length?rows.at(-1).ordinal+1:offset,progress:get(db,'progress')};}finally{db.close();}
}
module.exports={openOrdinalReview,createOrdinalReview,ingestOrdinalPage,ordinalReviewPage,get,put,pack,unpack,indexReferences,hash,quote,failure};
