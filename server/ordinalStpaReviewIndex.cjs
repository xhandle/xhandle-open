// Durable adapters for the ordinary whole-dataset review tables. Derived
// indexes can be rebuilt after a crash without hydrating the saved dataset.
const {openOrdinalReview,get,put,unpack,hash}=require('./ordinalStpaReviewStore.cjs');
const {createEvidenceIndexer}=require('./stpaEvidenceIndex.cjs');
const endpoint=c=>hash(['Function (From)','Control Action','Function (To)'].map(name=>String(c[name]||'').toLowerCase().replace(/\s+/g,' ').trim()));
const {semanticIndex}=require('./stpaReviewSemantics.cjs');
function rowWindow(db,interfaceId,after=-1){
 const rows=[];let bytes=0;
 for(const item of db.prepare('SELECT r.ordinal,r.id,r.cells FROM review_rows r JOIN assessment_interfaces a ON a.assessment_id=r.id WHERE a.interface_id=? AND r.ordinal>? ORDER BY r.ordinal LIMIT 64').iterate(interfaceId,after)){
  const row={id:item.id,cells:unpack(item.cells)},size=Buffer.byteLength(JSON.stringify(row));if(rows.length&&bytes+size>4*1024*1024)break;rows.push({...row,ordinal:item.ordinal});bytes+=size;
 }return rows;
}
async function ensureOrdinalReviewIndex(directory){
 const contract=await import('../src/lib/claudeCodeStpaReviewContract.mjs'),db=openOrdinalReview(directory);
 try{
  const progress=get(db,'progress');if(progress.indexRevision===progress.revision)return;
  if(!progress.sourceIndexComplete){
   db.exec('DROP TABLE IF EXISTS evidence_fields;DROP TABLE IF EXISTS source_parts;DROP TABLE IF EXISTS source_endpoints;CREATE TABLE source_endpoints(ordinal INTEGER PRIMARY KEY,endpoint TEXT);CREATE INDEX source_endpoints_key ON source_endpoints(endpoint);CREATE TABLE IF NOT EXISTS context(name TEXT PRIMARY KEY,value TEXT);CREATE VIEW IF NOT EXISTS architecture AS SELECT ordinal,hazard_json(value) AS value FROM review_sources;');
   const index=createEvidenceIndexer(db),link=db.prepare('INSERT INTO source_endpoints VALUES(?,?)');
   db.exec('BEGIN IMMEDIATE');let sourceBatch=0;
   for(const source of db.prepare('SELECT ordinal,value FROM review_sources ORDER BY ordinal').iterate()){
    const value=unpack(source.value),pick=keys=>keys.map(key=>value[key]).find(item=>typeof item==='string'&&item.trim())||'';
    index.add('evidence',source.ordinal,value);index.add('architecture',source.ordinal,value);
    const names=[pick(['fromFunction','from_function','from','Function (From)']),pick(['controlAction','control_action','action','Control Action']),pick(['toFunction','to_function','to','Function (To)'])];
    if(names.every(Boolean))link.run(source.ordinal,endpoint(Object.fromEntries(['Function (From)','Control Action','Function (To)'].map((key,i)=>[key,names[i]]))));
    if(++sourceBatch%256===0)db.exec('COMMIT;BEGIN IMMEDIATE');
   }
   db.exec('COMMIT');
   for(const [name,value] of Object.entries(get(db,'header').context||{}))db.prepare('INSERT OR REPLACE INTO context VALUES(?,?)').run(name,JSON.stringify(value));
   put(db,'progress',{...get(db,'progress'),sourceIndexComplete:true,sourceAccess:index.stats()});
  }
  db.exec(`DROP TABLE IF EXISTS review_findings; DROP TABLE IF EXISTS interfaces; DROP TABLE IF EXISTS assessment_interfaces; DROP TABLE IF EXISTS interface_nodes; DROP TABLE IF EXISTS ordering_dependencies;DROP TABLE IF EXISTS interface_evidence;DROP TABLE IF EXISTS interface_endpoints;
   CREATE TABLE review_findings(assessment_id TEXT,kind TEXT,field TEXT,issue TEXT,related_ids TEXT,PRIMARY KEY(assessment_id,kind,field,issue));
   CREATE TABLE interface_evidence(interface_id TEXT,source_table TEXT,ordinal INTEGER);CREATE INDEX interface_evidence_key ON interface_evidence(interface_id);CREATE TABLE interface_endpoints(interface_id TEXT PRIMARY KEY,endpoint TEXT);
   CREATE TABLE interfaces(interface_id TEXT PRIMARY KEY,from_function TEXT,control_action TEXT,to_function TEXT,operating_context TEXT,source_symbols TEXT,source_files TEXT,assessment_count INTEGER,applicable_count INTEGER);
   CREATE TABLE assessment_interfaces(assessment_id TEXT PRIMARY KEY,interface_id TEXT);CREATE INDEX assessments_by_interface ON assessment_interfaces(interface_id);
   CREATE TABLE interface_nodes(interface_id TEXT,node_id TEXT,PRIMARY KEY(interface_id,node_id));CREATE INDEX interface_nodes_by_node ON interface_nodes(node_id);
   CREATE TABLE ordering_dependencies(assessment_id TEXT,interface_id TEXT,field TEXT,before_operation TEXT,after_operation TEXT,statement TEXT);CREATE INDEX ordering_dependencies_interface ON ordering_dependencies(interface_id);
   CREATE VIEW IF NOT EXISTS related_interfaces AS SELECT DISTINCT a.interface_id,b.interface_id AS related_interface_id FROM interface_nodes a JOIN interface_nodes b ON a.node_id=b.node_id WHERE a.interface_id<>b.interface_id;`);
  const insertInterface=db.prepare('INSERT INTO interfaces VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(interface_id) DO UPDATE SET assessment_count=assessment_count+1,applicable_count=applicable_count+excluded.applicable_count'),insertRow=db.prepare('INSERT INTO assessment_interfaces VALUES(?,?)'),insertNode=db.prepare('INSERT OR IGNORE INTO interface_nodes VALUES(?,?)'),finding=db.prepare('INSERT OR IGNORE INTO review_findings VALUES(?,?,?,?,?)'),ordering=db.prepare('INSERT INTO ordering_dependencies VALUES(?,?,?,?,?,?)');
  db.exec('BEGIN IMMEDIATE');let rowBatch=0;
  for(const item of db.prepare('SELECT id,cells FROM review_rows ORDER BY ordinal').iterate()){
   const row={id:item.id,cells:unpack(item.cells)},index=semanticIndex({rows:[row]}),group=index.interfaces.values().next().value,c=row.cells;
   insertInterface.run(group.id,c['Function (From)']||'',c['Control Action']||'',c['Function (To)']||'',c['Operational Context']||'',c['Source Symbols']||'',c['Related Source File(s)']||'',1,c['Guide Phrase Applicable']==='Yes'?1:0);insertRow.run(row.id,group.id);db.prepare('INSERT OR IGNORE INTO interface_endpoints VALUES(?,?)').run(group.id,endpoint(c));for(const node of group.nodeIds)insertNode.run(group.id,node);
   for(const clause of index.orderingDependencies)ordering.run(clause.assessmentId,clause.interfaceId,clause.field,clause.before,clause.after,clause.statement);
   for(const fallback of contract.genericStpaFallbacks({rows:[row]}))for(const field of fallback.columns)finding.run(row.id,'generic_fallback',field,'Replace generic recovery text with an action-specific assessment.','[]');
   if(++rowBatch%256===0)db.exec('COMMIT;BEGIN IMMEDIATE');
  }
  db.exec('COMMIT');
  db.exec("INSERT INTO interface_evidence SELECT i.interface_id,'evidence',s.ordinal FROM interface_endpoints i JOIN source_endpoints s ON i.endpoint=s.endpoint;INSERT INTO interface_evidence SELECT i.interface_id,'architecture',s.ordinal FROM interface_endpoints i JOIN source_endpoints s ON i.endpoint=s.endpoint;");
  for(const group of db.prepare('SELECT interface_id,applicable_count FROM interfaces ORDER BY interface_id').iterate()){
   let targetAfter=-1;
   for(;;){const targets=rowWindow(db,group.interface_id,targetAfter);if(!targets.length)break;targetAfter=targets.at(-1).ordinal;let peerAfter=-1;
    for(;;){const peers=rowWindow(db,group.interface_id,peerAfter);if(!peers.length)break;peerAfter=peers.at(-1).ordinal;
     const rows=[...new Map([...targets,...peers].map(row=>[row.id,row])).values()],targetIds=new Set(targets.map(row=>row.id));
     db.exec('BEGIN IMMEDIATE');for(const issue of semanticIndex({rows}).findings){if(!targetIds.has(issue.id)||issue.kind==='exclusion_coverage'&&group.applicable_count>0)continue;finding.run(issue.id,issue.kind,issue.field,issue.issue,JSON.stringify(issue.related.slice(0,8)));}db.exec('COMMIT');
    }
   }
  }
  put(db,'progress',{...get(db,'progress'),indexRevision:progress.revision});
 }finally{if(db.isTransaction)db.exec('ROLLBACK');db.close();}
}
module.exports={ensureOrdinalReviewIndex};
