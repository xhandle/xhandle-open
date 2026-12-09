import {openCbaIndexedDB, XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {rawRecord, requestValue, iterateRecordArray} from '../code-architecture-storage/chunkedRecord';

export function summarizeAssurance({sequence, metadata, reviews, changes, observationAvailable, pendingDependencies=[]}) {
  const update=metadata?.assuranceUpdate || {};
  const completion=metadata?.automaticAssurance;
  const complete=!!(update.synchronized && update.pendingImpactCount===0 && completion?.targetSha===update.targetSha &&
    completion?.baselineSha===update.baselineSha && metadata.assuranceBaselineSha===update.targetSha);
  const latest=new Map(), totals={added:0,modified:0,retired:0,impacted:0};
  for(const review of reviews){
    latest.set(review.file,review);
    for(const kind of Object.keys(totals))totals[kind]+=Number(review.operations?.[kind] || (kind==='impacted'?review.impact?.impacted:0) || 0);
  }
  const files=new Map((changes || []).map(change=>[change.path,{...change}]));
  for(const [path,review] of latest)files.set(path,{...(files.get(path)||{path,kind:observationAvailable?'dependency':'unavailable'}),review});
  for(const path of pendingDependencies)files.set(path,{...(files.get(path)||{path,kind:'dependency'}),pendingDependency:true});
  const decisions={retained:0,outsideScope:0,analyzed:0,other:0};
  const entries=[...files.values()].sort((a,b)=>a.path.localeCompare(b.path)).map(file=>{
    const review=file.review, assessment=review?.diffAssessment;
    let decision,reason;
    if(file.pendingDependency){decision='Pending dependency review';reason='A dependency change requires another review; an earlier merge does not satisfy this pending review.';}
    else if(!review){decision='Pending';reason='No merged review is recorded for this file.';}
    else if(assessment?.decision==='no-impact'){decision='Existing analysis retained';reason=assessment.reason;decisions.retained++;}
    else if(assessment?.decision==='outside-scope'){decision='Outside baseline file types';reason=assessment.reason;decisions.outsideScope++;}
    else if(assessment?.decision==='analyze'){decision='Reanalyzed after diff check';reason=assessment.reason;decisions.analyzed++;}
    else {decision=file.kind==='added'?'New file reviewed':file.kind==='deleted'?'Deletion reviewed':file.kind==='dependency'?'Dependent file reviewed':'File reviewed';
      reason=review.reviewReason || review.impactAssessment?.reason || 'No separate diff verdict was recorded; see the merged relationship evidence.';decisions.other++;}
    const operations=review?.operations || {};
    const narrative=review ? `The latest merged review added ${operations.added || 0} relationships, modified ${operations.modified || 0}, and retired ${operations.retired || 0}.`
      : 'Architecture changes for this file have not been merged.';
    return {...file,decision,reason,narrative};
  });
  const counts={added:0,modified:0,deleted:0,renamed:0};
  for(const file of changes || [])if(Object.hasOwn(counts,file.kind))counts[file.kind]++;
  const text=[complete?'The automatic assurance update completed and the architecture baseline advanced to the target revision.':'This is a partial report. The automatic update has not recorded completion, and the target baseline is not confirmed.',
    observationAvailable?`The repository comparison found ${counts.added} added, ${counts.modified} modified, ${counts.deleted} deleted, and ${counts.renamed} renamed files.`:'The original repository comparison is unavailable. File addition and deletion totals cannot be reconstructed reliably.',
    `${latest.size} distinct files have merged reviews across ${reviews.length} review events. ${update.pendingImpactCount || 0} dependent file reviews remain pending; earlier reviews of those files do not establish completion.`,
    `The latest saved decisions retained existing analysis for ${decisions.retained} files, excluded ${decisions.outsideScope} new files outside baseline types, and required reanalysis after diff checks for ${decisions.analyzed} files. ${decisions.other} reviewed files have no separate saved diff verdict.`,
    `Merged review events recorded ${totals.added} relationship additions, ${totals.modified} modifications, ${totals.retired} retirements, and ${totals.impacted} dependency-impact markings. These are cumulative review operations, not a net count of unique relationships.`];
  return {sequence,baselineSha:update.baselineSha,targetSha:update.targetSha,complete,completedAt:complete?completion.completedAt:null,counts,decisions,totals,entries,text,reviewEvents:reviews.length,reviewedFiles:latest.size};
}

export async function loadAssuranceSummary({scope,source,openObservations}) {
  const db=await openCbaIndexedDB();
  try {
    const store=db.transaction(STORE).objectStore(STORE);
    const [sequence,metadata]=await Promise.all([scope+':assurance:sequence',scope+':metadata'].map(key=>requestValue(store.get(key)).then(item=>item?.value)));
    const update=metadata?.assuranceUpdate;
    if(!update?.targetSha)return null;
    const reviews=[];
    // Read immutable version metadata and small operation examples, never hydrate architecture rows.
    for(let id=sequence || 0;id>0;id--){
      const summary=await rawRecord(db,STORE,`${scope}:assurance:version:${id}:summary`);
      if(!summary)throw Error('Saved review history is incomplete.');
      if(summary.kind==='Restored'){
        if(!Number.isSafeInteger(summary.restoredFrom) || summary.restoredFrom<0 || summary.restoredFrom>=id)throw Error('Saved restoration history is incomplete.');
        id=summary.restoredFrom+1;
        continue;
      }
      if(summary?.kind!=='Merged' || !summary.automatic || summary.targetSha!==update.targetSha)continue;
      const version=await rawRecord(db,STORE,`${scope}:assurance:version:${id}`),saved=version?.metadata?.assuranceUpdate;
      if(saved?.baselineSha!==update.baselineSha || saved?.targetSha!==update.targetSha)continue;
      const examples=summary.pages>0 && summary.pagesKey ? (await rawRecord(db,STORE,summary.pagesKey+'0') || []).slice(0,3) : [];
      reviews.push({...summary,diffAssessment:saved.diffAssessment,impactAssessment:saved.impactAssessment,reviewReason:saved.reviewReason,examples});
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
    return summarizeAssurance({sequence:sequence || 0,metadata,reviews,changes,observationAvailable,pendingDependencies});
  }finally{db.close();}
}

export function assuranceSummaryText(report) {
  return ['# Assurance summary',`Version ${report.sequence}`,`${report.baselineSha} → ${report.targetSha}`,...report.text,'## File decisions',
    ...report.entries.flatMap(file=>[`### ${file.path}`,`${file.kind}: ${file.decision}`,file.reason,file.narrative,
      ...(file.review?.examples || []).map(item=>`${item.kind}: ${item.from} → ${item.to} (${item.traceId || 'source relationship'})`)])].join('\n\n');
}
