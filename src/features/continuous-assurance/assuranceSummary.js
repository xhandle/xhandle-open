import {buildAssuranceDocument,safetyEvidence} from './assuranceDocument';
import {openCbaIndexedDB, XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {rawRecord, requestValue, iterateRecordArray, iterateRecordFields} from '../code-architecture-storage/chunkedRecord';

export function summarizeAssurance({sequence, metadata, reviews, changes, observationAvailable, pendingDependencies=[],safety,reviewEvents=reviews.length}) {
  const update=metadata?.assuranceUpdate || {};
  const completion=metadata?.automaticAssurance;
  const complete=!!(update.synchronized && update.pendingImpactCount===0 && completion?.targetSha===update.targetSha &&
    completion?.baselineSha===update.baselineSha && metadata.assuranceBaselineSha===update.targetSha);
  const history=new Map(),latest=new Map(), totals={added:0,modified:0,retired:0,impacted:0};
  for(const review of reviews){
    latest.set(review.file,review);
    if(!history.has(review.file))history.set(review.file,[]);
    for(const item of review.examples||[])history.get(review.file).push(item);
    for(const kind of Object.keys(totals))totals[kind]+=Number(review.operations?.[kind] || (kind==='impacted'?review.impact?.impacted:0) || 0);
  }
  const files=new Map((changes || []).map(change=>[change.path,{...change}]));
  for(const [path,review] of latest)files.set(path,{...(files.get(path)||{path,kind:observationAvailable?'dependency':'unavailable'}),review});
  for(const path of pendingDependencies)files.set(path,{...(files.get(path)||{path,kind:'dependency'}),pendingDependency:true});
  const exclusions=new Map((completion?.targetSha===update.targetSha?completion?.plan?.exclusions||[]:[]).map(item=>[item.path,item.reason]));
  const decisions={retained:0,outsideScope:0,analyzed:0,other:0};
  const entries=[...files.values()].sort((a,b)=>a.path.localeCompare(b.path)).map(file=>{
    const review=file.review, assessment=review?.diffAssessment;
    let decision,reason;
    const excluded=!file.pendingDependency&&(review?.excluded||(!review&&exclusions.has(file.path))||assessment?.decision==='outside-scope');
    if(excluded){decision=assessment?.decision==='outside-scope'?'Outside baseline file types':'Excluded from architecture review';reason=assessment?.reason||review?.reviewReason||exclusions.get(file.path)||'Outside architecture scope';decisions.outsideScope++;}
    else if(file.pendingDependency){decision='Pending dependency review';reason='A dependency change requires another review; an earlier merge does not satisfy this pending review.';}
    else if(!review){decision='Pending';reason='No merged review is recorded for this file.';}
    else if(assessment?.decision==='no-impact'){decision='Existing analysis retained';reason=assessment.reason;decisions.retained++;}
    else if(assessment?.decision==='analyze'){decision='Reanalyzed after diff check';reason=assessment.reason;decisions.analyzed++;}
    else {decision=file.kind==='added'?'New file reviewed':file.kind==='deleted'?'Deletion reviewed':file.kind==='dependency'?'Dependent file reviewed':'File reviewed';
      reason=review.reviewReason || review.impactAssessment?.reason || 'No separate diff verdict was recorded; see the merged relationship evidence.';decisions.other++;}
    const operations=review?.operations || {};
    const narrative=excluded?'No architecture changes were required for this excluded file.':review ? `The latest merged review added ${operations.added || 0} relationships, modified ${operations.modified || 0}, and retired ${operations.retired || 0}.`
      : 'Architecture changes for this file have not been merged.';
    return {...file,excluded,history:history.get(file.path)||[],decision,reason,narrative};
  });
  const counts={added:0,modified:0,deleted:0,renamed:0};
  for(const file of changes || [])if(Object.hasOwn(counts,file.kind))counts[file.kind]++;
  const text=[complete?'The automatic assurance update completed and the architecture baseline advanced to the target revision.':'This is a partial report. The automatic update has not recorded completion, and the target baseline is not confirmed.',
    observationAvailable?`The repository comparison found ${counts.added} added, ${counts.modified} modified, ${counts.deleted} deleted, and ${counts.renamed} renamed files.`:'The original repository comparison is unavailable. File addition and deletion totals cannot be reconstructed reliably.',
    `${latest.size} distinct files have merged reviews across ${reviewEvents} review events. ${update.pendingImpactCount || 0} dependent file reviews remain pending; earlier reviews of those files do not establish completion.`,
    `The latest saved decisions retained existing analysis for ${decisions.retained} files, excluded ${decisions.outsideScope} new files outside baseline types, and required reanalysis after diff checks for ${decisions.analyzed} files. ${decisions.other} reviewed files have no separate saved diff verdict.`,
    `Merged review events recorded ${totals.added} relationship additions, ${totals.modified} modifications, ${totals.retired} retirements, and ${totals.impacted} dependency-impact markings. These are cumulative review operations, not a net count of unique relationships.`];
  const report={sequence,observationAvailable,baselineSha:update.baselineSha,targetSha:update.targetSha,complete,completedAt:complete?completion.completedAt:null,counts,decisions,totals,entries,text,reviewEvents,reviewedFiles:latest.size};
  return {...report,sections:buildAssuranceDocument(report,safety)};
}

export async function loadAssuranceSummary({scope,source,openObservations,projectId,repoId,versionId,signal}) {
  const db=await openCbaIndexedDB();
  try {
    let sequence,metadata;
    if(versionId!==undefined){
      if(!Number.isSafeInteger(versionId)||versionId<1)throw Error('Invalid assurance version.');
      const version=await rawRecord(db,STORE,scope+':assurance:version:'+versionId,{signal});
      if(version?.summary?.kind!=='Automatic update'||version.summary.id!==versionId||!version.metadata?.automaticAssurance)
        throw Error('The selected assurance document is unavailable.');
      sequence=versionId;
      metadata=version.metadata;
    }else{
      const store=db.transaction(STORE).objectStore(STORE);
      [sequence,metadata]=await Promise.all([scope+':assurance:sequence',scope+':metadata'].map(key=>requestValue(store.get(key)).then(item=>item?.value)));
    }
    // A verified no-change update advances the baseline without a merge.
    const completion=metadata?.automaticAssurance;
    if(!metadata?.assuranceUpdate&&completion?.files===0&&completion.targetSha===metadata.assuranceBaselineSha){
      metadata={...metadata,assuranceUpdate:{baselineSha:completion.baselineSha,targetSha:completion.targetSha,synchronized:true,pendingImpactCount:0}};
    }
    const update=metadata?.assuranceUpdate;
    if(!update?.targetSha)return null;
    const reviews=[];
    let reviewEvents=0;
    // Group operations by their owning file across every saved page.
    for(let id=sequence || 0;id>0;id--){
      const summary=await rawRecord(db,STORE,`${scope}:assurance:version:${id}:summary`);
      if(!summary)throw Error('Saved review history is incomplete.');
      if(summary.kind==='Automatic update'&&id!==sequence&&summary.automatic?.targetSha===update.baselineSha)break;
      if(summary.kind==='Restored'){
        if(!Number.isSafeInteger(summary.restoredFrom) || summary.restoredFrom<0 || summary.restoredFrom>=id)throw Error('Saved restoration history is incomplete.');
        id=summary.restoredFrom+1;
        continue;
      }
      if(summary?.kind!=='Merged' || !summary.automatic || summary.targetSha!==update.targetSha)continue;
      const version=await rawRecord(db,STORE,`${scope}:assurance:version:${id}`),saved=version?.metadata?.assuranceUpdate;
      if(saved?.baselineSha!==update.baselineSha || saved?.targetSha!==update.targetSha)continue;
      reviewEvents++;
      const repository=saved.repositoryReview?.files;
      const byPath=new Map();
      if(repository)for(const file of repository)byPath.set(file.path,{...summary,file:file.path,reviewReason:file.reason,
        excluded:!!file.reason&&!file.review&&['documentation','dependency lock metadata','presentation only','identical source','unreferenced presentation','test setup','local or repository metadata'].includes(file.reason),
        operations:{},impact:{},examples:[]});
      else byPath.set(summary.file,{...summary,diffAssessment:saved.diffAssessment,impactAssessment:saved.impactAssessment,reviewReason:saved.reviewReason,examples:[]});
      for(let page=0;page<summary.pages;page++){
        const batch=await rawRecord(db,STORE,summary.pagesKey+page,{signal});
        if(!Array.isArray(batch))throw Error('A saved relationship change page is missing.');
        for(const item of batch){
          const review=byPath.get(repository?item.fromFile:summary.file);
          if(!review)throw Error('A saved change has no matching file review.');
          if(repository)review.operations[item.kind]=(review.operations[item.kind]||0)+1;
          review.examples.push(item);
        }
      }
      // Older repository updates saved trace IDs without descriptions.
      // Project just the relevant fields from that immutable version.
      if(repository&&version.rows){
        const missing=new Map();
        for(const review of byPath.values())for(const op of review.examples){
          if(op.traceId&&op.controlActionDetails===undefined)missing.set(op.traceId,op);
        }
        if(missing.size){
          const fields=['traceId','controlActionDetails','hazardAnalysisEligibility','safetySignificant'];
          for await(const batch of iterateRecordFields(db,STORE,version.rows,fields,{signal})){
            for(const row of batch){
              const op=missing.get(row.traceId);
              if(op){Object.assign(op,row);missing.delete(row.traceId);}
            }
            if(!missing.size)break;
          }
        }
      }
      for(const review of byPath.values())reviews.push(review);
    }
    reviews.reverse();
    let changes=[],observationAvailable=false;
    const observations=await openObservations();
    try {
      let cursor=await observations.transaction('observations').store.index('source').openCursor(source,'prev');
      while(cursor){
        const item=cursor.value;
        if(item.origin!=='runner' && item.baselineSha===update.baselineSha && item.targetSha===update.targetSha && Number.isSafeInteger(item.total)){
          observationAvailable=true;
          for(let page=0;page<Math.ceil(item.total/50);page++){
            const batch=await observations.get('changes',[item.id,page]);
            if(!Array.isArray(batch))throw Error('Saved repository comparison is incomplete.');
            changes.push(...batch);
          }
          if(changes.length!==item.total)throw Error('Saved repository comparison count does not match its file records.');
          break;
        }
        cursor=await cursor.continue();
      }
    }finally{observations.close();}
    const reviewed=new Set(),pendingDependencies=[];
    if(update.reviewed)for await(const batch of iterateRecordArray(db,STORE,update.reviewed))for(const path of batch)reviewed.add(path);
    if(update.impactTargets)for await(const batch of iterateRecordArray(db,STORE,update.impactTargets))for(const path of batch)if(!reviewed.has(path))pendingDependencies.push(path);
    const safety=await safetyEvidence(reviews,projectId,repoId,signal);
    return summarizeAssurance({sequence:sequence || 0,metadata,reviews,changes,observationAvailable,pendingDependencies,safety,reviewEvents});
  }finally{db.close();}
}

export function assuranceSummaryText(report) {
  const lines=['# Assurance summary','Version '+report.sequence,report.baselineSha+' → '+report.targetSha];
  for(const section of report.sections){
    lines.push('## '+section.title);
    for(const item of section.paragraphs){
      if(item.subject)lines.push('**'+item.subject+' · '+item.count+(item.count===1?' relationship':' relationships')+'**');
      lines.push((item.safety?'> **Safety significant** — ':item.attention?'> **Safety review** — ':'')+item.text.replace(/\s+/g,' ')+(item.path?' (`'+item.path+'`)':''));
      if(item.paths)lines.push(item.paths.map(path=>'- `'+path+'`').join('\n'));
    }
  }
  lines.push('---','Counts reflect cumulative review operations, not a net count of unique relationships.');
  const references=report.entries.flatMap(file=>file.history.map(item=>('- '+item.from+' → '+item.to+' ('+(item.traceId||file.path)+')').replace(/\s+/g,' ')));
  if(references.length)lines.push('**Relationship references**',references.join('\n'));
  return lines.join('\n\n');
}
