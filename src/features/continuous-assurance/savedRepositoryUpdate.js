import {relocateEvidence,repairAttribution} from './functionalCoverage';
import {preparePatch,generatePatch} from './repositoryPatch';
import {readGitHubSnapshotFile,digestText,listGitHubSnapshot} from '../code-architecture-context/codeSourceAcquisition';
import {ensureCodeArchitectureTraceIds} from '../code-architecture-hazard-analysis/codeArchitectureHazardUtils';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {iterateRecordFields,hydrateRecordRows,stageRecord,putRawRecord,rawRecord} from '../code-architecture-storage/chunkedRecord';
import {synchronizeFunctionalRows} from './functionalSync';
import {mergeReviewedSource,completeAutomaticUpdate,activeSourceRevision,previewSourceVersion} from './sourceVersions';

const fields=['from','fromFile','fromDetails','action','controlActionDetails','to','toFile','toDetails',
  'subsystem','csci','csc','csu','lifecyclePhase','interfaceType','hazardAnalysisEligibility','hazardAnalysisEligibilityRationale'];
function project(row){
  return fields.map((key,i)=>String((i>=8&&i<=11?row.architecture?.[key]:row[key])??''));
}

function updateRow(edit,prior,scope,target){
  const row={...prior};
  for(const [index,value] of Object.entries(edit.cells)){
    const key=fields[index];
    if(+index>=8&&+index<=11)row.architecture={...row.architecture,[key]:value};
    else row[key]=value;
  }
  if(prior){
    for(const side of ['from','to']){
      if(row[side]!==prior[side]||row[side+'File']!==prior[side+'File']){
        delete row[side+'NodeId'];
        delete row[side+'Architecture'];
      }
    }
    delete row.canonicalRelationshipId;
    delete row.relationshipEvidence;
    delete row.grounding;
  }
  row.sourceEvidence={path:edit.path,commitSha:target,line:edit.line,quote:edit.quote,reason:edit.why,
    ...(edit.citations?{citations:edit.citations}:{})};
  row.lineage={version:1,...prior?.lineage,scope,status:'current',observedAtCommit:target,reviewRequiredAtCommit:target};
  return row;
}

export async function savedRepositoryUpdate({scope,repo,start,jobs,changedPaths,plan,signal,onProgress,read,request,repair=false,process}){
  const {baselineSha:base,targetSha:target}=plan;
  const db=await openCbaIndexedDB();
  const id=crypto.randomUUID(),key=scope+':assurance:proposal:'+id;
  const active=[],positions=[];
  const paths=[...jobs.keys()];
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  signal?.addEventListener('abort',cancel,{once:true});
  if(signal?.aborted)cancel();
  const progress=(phase,completed=0,total=paths.length)=>onProgress({status:'running',phase,completed,total,path:repo.repo});
  try{
    progress('Reading saved architecture');
    const saved=await hydrateRecordRows(db,STORE,start.current.rows,{signal,immutableEvidence:true,
      onRows:count=>progress('Reading saved architecture · '+count+' relationships')});
    saved.forEach((row,index)=>{
      if(row.lineage?.status!=='historical'){
        positions.push(index);
        active.push(project(row));
      }
    });
    progress('Matching saved callers to the pinned repository tree');
    const token=repo.token||localStorage.getItem('githubToken')||'';
    const inventory=read?null:new Map((await listGitHubSnapshot(repo.owner,repo.repo,token,target,signal))
      .map(entry=>[entry.path,entry]));
    const changes=[...jobs.values()].map(job=>{
      const dependencyOnly=!changedPaths.has(job.path);
      return {...job,dependencyOnly,boundaryOnly:dependencyOnly&&!!inventory&&inventory.get(job.path)?.entryKind!=='file'};
    });
    progress('Selecting relevant changes and matching saved relationships');
    const comparison=await preparePatch({rows:active,changes,base,target,signal,
      read:read|| (async(ref,path)=>{
        try{
          const sha=ref===target?inventory.get(path)?.sha:undefined;
          return (await readGitHubSnapshotFile({owner:repo.owner,repo:repo.repo,token,ref,path,sha,signal,maxBytes:4*1024*1024})).content;
        }catch(error){throw Error(path+' at '+ref.slice(0,8)+' — '+error.message);}
      })});
    comparison.inventory=inventory;
    comparison.repair=repair;

    const last=start.current.metadata?.architectureRepair;
    const latest=repair&&last&&await rawRecord(db,STORE,scope+':assurance:version:'+start.sequence,{signal});
    const repeat=repair&&last?.targetSha===target&&last?.baselineSha===base&&
      latest?.summary?.kind==='Architecture repair'&&latest.rows.root===start.current.rows.root&&
      latest.metadata.architectureRepair?.id===last.id;
    let guard;
    if(!repeat&&!request && comparison.files.length){
      const {createSemanticTransport}=await import('../../components/generateFunctionalDecompositionFromGitHub');
      const transport=createSemanticTransport();
      guard=transport.guard;
      request=(prompt,signal,options)=>transport.send(prompt,signal,{kind:'repository-update',...options});
    }
    // Bind validated file responses to this exact architecture and provider.
    // No prompts or source snapshots are stored in the checkpoint.
    const fingerprint=await digestText(JSON.stringify([repair,base,target,start.sequence,start.current.rows.root||active,guard?.settings]));
    const cacheKey=async input=>scope+':assurance:repository-review:'+fingerprint+':'+await digestText(input);
    const cache={
      read:async input=>rawRecord(db,STORE,await cacheKey(input),{signal}),
      write:async(input,value)=>putRawRecord(db,STORE,await cacheKey(input),value)
    };
    const screened=comparison.ledger.filter(item=>item.reason&&!item.reason.startsWith('review')&&!['deleted','renamed'].includes(item.kind)).length;
    const {report:analysis}=repeat?{report:{changes:[],files:last.decisions}}:await generatePatch(comparison,request,controller.signal,(done,total,calls,stats)=>
      onProgress({status:'running',path:repo.repo,completed:screened+stats.verified-stats.pendingReview,total:paths.length,
        phase:(stats.contextTotal?'Checking flagged files in context':'Analyzing '+comparison.files.length+' selected files')+' · '+done+'/'+total+' sections · '+calls+' requests',
        repositoryProgress:{...stats,screened}}),cache,true);
    guard?.check();
    const unresolved=analysis.files.filter(item=>item.review);
    if(unresolved.length)throw Object.assign(Error('Repository review needs attention. The saved architecture is unchanged. '+unresolved.length+' files flagged. '+unresolved.slice(0,3).map(item=>item.path+' — '+item.reason.slice(0,180)).join(' · ')),{
      code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED',deferredFiles:unresolved,total:paths.length,completed:paths.length-unresolved.length});
    progress('Verifying and staging repository edits',paths.length);
    relocateEvidence(saved,comparison);
    const touched=[],affected=[],counts={added:0,modified:0,retired:0};
    let maxRef=saved.reduce((max,row)=>Math.max(max,+row.rowRef||0),0);
    for(const edit of analysis.changes){
      const added=edit.operation==='ADD';
      const index=added?saved.length:positions[edit.row-2];
      const row=updateRow(edit,saved[index],scope,target);
      if(added)row.rowRef=++maxRef;
      else if(row.from!==saved[index].from||row.fromFile!==saved[index].fromFile)affected.push(saved[index]);
      saved[index]=row;
      const kind=added?'added':'modified';
      counts[kind]++;
      touched.push({index,kind});
    }
    if(repair){
      const previous=new Map();
      if(repeat){
        const prior=await rawRecord(db,STORE,scope+':assurance:version:'+(start.sequence-1),{signal});
        if(prior?.summary?.kind!=='Before architecture repair')throw Error('Missing pre-repair version.');
        const fields=['traceId','from','to','fromFile','toFile','fromDetails'];
        for await(const batch of iterateRecordFields(db,STORE,prior.rows,fields,{signal}))
          for(const row of batch)previous.set(row.traceId,row);
      }
      for(const {index,edit} of repairAttribution(saved,comparison,previous)){
        if(touched.some(entry=>entry.index===index))continue;
        affected.push(saved[index]);
        saved[index]=updateRow(edit,saved[index],scope,target);
        counts.modified++;
        touched.push({index,kind:'modified'});
      }
    }
    // Attribution corrections happen after proposal reconciliation. Verify the
    // final active identities too, without rejecting unrelated legacy duplicates.
    if(repair){
      const edited=new Set(touched.map(entry=>entry.index)),seen=new Map();
      for(const index of [...positions,...touched.filter(e=>e.kind==='added').map(e=>e.index)]){
        const row=saved[index];
        const identity=JSON.stringify([row.from,row.fromFile,row.action,row.to,row.toFile].map(value=>String(value??'').trim()));
        if(seen.has(identity)&&(edited.has(index)||edited.has(seen.get(identity))))
          throw Error('Repair would duplicate a saved relationship in '+row.fromFile+'. Review the caller before merging.');
        seen.set(identity,index);
      }
    }
    const assessed=new Set(comparison.files.map(file=>file.path));
    for(const row of saved){
      if(row.lineage?.impactedAtCommit===target && row.lineage.impactAssessedAtCommit!==target){
        if(!assessed.has(row.fromFile))throw Error('Outstanding caller review for '+row.fromFile);
        row.lineage={...row.lineage,impactAssessedAtCommit:target};
      }
    }
    const resolved=ensureCodeArchitectureTraceIds(saved);
    const pagesKey=scope+':assurance:operations:'+id+':',pageHashes=[];
    const operations=touched.map(({index,kind})=>{
      const row=resolved[index];
      saved[index]=row;
      return {kind,from:row.from,to:row.to,fromFile:row.fromFile,toFile:row.toFile,traceId:row.traceId,
      controlActionDetails:row.controlActionDetails,hazardAnalysisEligibility:row.hazardAnalysisEligibility,safetySignificant:row.safetySignificant,evidence:[row.sourceEvidence.line]};
    });
    for(let i=0;i<operations.length;i+=50){
      const page=operations.slice(i,i+50);
      await putRawRecord(db,STORE,pagesKey+pageHashes.length,page);
      pageHashes.push(await digestText(JSON.stringify(page)));
    }
    const synchronized=await synchronizeFunctionalRows(saved,{scope,signal,affected,initialize:repair,process,
      progress:phase=>progress(phase,paths.length)});
    guard?.check();
    progress('Saving verified architecture',paths.length);
    const rows=await stageRecord(db,STORE,scope,synchronized.rows,{signal});
    if(repair){
      const report={id,files:paths.length,counts:{new:counts.added,modified:counts.modified,removed:0,impacted:0,
        unchangedFiles:paths.length-new Set(touched.map(({index})=>saved[index].fromFile)).size},
        functional:synchronized.functional,baselineSha:base,targetSha:target};
      if(repeat&&rows.root===start.current.rows.root)return {...report,revision:await activeSourceRevision(scope)};
      const metadata={...start.current.metadata,rowCount:saved.length,updatedAt:new Date().toISOString(),
        functionalProcessingError:'',architectureRepair:{...report,decisions:analysis.files}};
      if(metadata.assuranceUpdate)metadata.assuranceUpdate={...metadata.assuranceUpdate,rowsRoot:rows.root};
      const result={...start.current,rows,metadata};
      await putRawRecord(db,STORE,key,{id,base:start.current,result,sequence:start.sequence,repair:true,
        targetSha:target,counts,pagesKey,pages:pageHashes.length,pageHashes});
      await mergeReviewedSource(scope,key,id,[],signal);
      return {...report,revision:await activeSourceRevision(scope)};
    }
    const reviewed=await stageRecord(db,STORE,scope+':assurance:reviewed-files',paths,{signal});
    const changed=new Set(analysis.changes.map(e=>e.path));
    const totals={new:counts.added,modified:counts.modified,removed:0,impacted:0,unchangedFiles:paths.length-changed.size};
    const callers=paths.filter(path=>!changedPaths.has(path));
    const impactTargets=await stageRecord(db,STORE,scope+':assurance:impact-targets',callers,{signal});
    const report={functional:synchronized.functional,plan:{...plan,selected:comparison.files.length,requests:analysis.requests,retries:analysis.retries,failures:analysis.failures},id,files:paths.length,impactedFiles:callers.length,
      detectedFiles:changedPaths.size+plan.excludedTests+plan.excludedNonProduction,counts:totals};
    const publication={report,paths,mergeSequence:start.sequence+2,changes:[...changedPaths].map(path=>[path,jobs.get(path).kind])};
    const update={impactTargets,impactTargetCount:callers.length,baselineSha:base,targetSha:target,rowsRoot:rows.root,reviewed,reviewedCount:paths.length,
      synchronized:false,pendingImpactCount:0,automaticTotals:totals,operations:pagesKey,operationPages:pageHashes.length,
      repositoryReview:{publication,failures:analysis.failures,retries:analysis.retries,timings:analysis.timings,files:analysis.files,requests:analysis.requests,restored:analysis.restored,analysisMs:analysis.analysisMs,prepareMs:analysis.prepareMs}};
    const result={...start.current,rows,metadata:{...start.current.metadata,rowCount:saved.length,updatedAt:new Date().toISOString(),
      ...(synchronized.functional?{functionalProcessingError:''}:{}),assuranceBaselineSha:base,assuranceUpdate:update}};
    await putRawRecord(db,STORE,key,{id,base:start.current,result,sequence:start.sequence,automatic:true,targetSha:target,
      counts,impact:totals,pagesKey,pages:pageHashes.length,pageHashes});
    await mergeReviewedSource(scope,key,id,[],signal);
    const revision=await completeAutomaticUpdate(scope,{sequence:start.sequence+2,expectedPaths:new Set(paths),baselineSha:base,targetSha:target,report,signal});
    return {...report,revision};
  }finally{cancel();signal?.removeEventListener('abort',cancel);db.close();}
}

// Revisit the latest two contiguous repository comparisons. Use the current
// saved rows as the only editable version. Never advance the source baseline.
export async function repairArchitecture(options){
  if(typeof navigator!=='undefined'&&navigator.locks?.request){
    return navigator.locks.request('xhandle:automatic-architecture:'+options.scope,{ifAvailable:true},lock=>{
      if(!lock)throw Error('An architecture update is already running for this source in another window.');
      return runRepair(options);
    });
  }
  return runRepair(options);
}

async function runRepair({scope,repo,signal,onProgress,request,read,process}){
  const start=await previewSourceVersion(scope,0);
  const metadata=start.current.metadata;
  if(metadata?.assuranceUpdate&&!metadata.assuranceUpdate.synchronized)
    throw Error('Finish the pending update before repairing the architecture.');
  const target=metadata?.assuranceBaselineSha||metadata?.commitSha;
  if(!/^[a-f0-9]{40}$/i.test(target))throw Error('A saved Git baseline is required.');
  const jobs=new Map();
  let base=target,depth=0;
  const db=await openCbaIndexedDB();
  try{
    for(let i=start.sequence;i>0&&depth<2;i--){
      const prefix=scope+':assurance:version:'+i;
      const summary=await rawRecord(db,STORE,prefix+':summary',{signal});
      if(!summary||summary.kind==='Restored')break;
      if(summary.kind!=='Automatic update')continue;
      const record=await rawRecord(db,STORE,prefix,{signal});
      const update=record?.metadata?.assuranceUpdate;
      if(!update?.synchronized||update.targetSha!==base||!update.repositoryReview?.publication)break;
      for(const [path,kind] of update.repositoryReview.publication.changes){
        if(!['added','modified'].includes(kind))continue;
        jobs.set(path,{path,kind});
      }
      base=update.baselineSha;
      depth++;
    }
  }finally{db.close();}
  return savedRepositoryUpdate({scope,repo,signal,onProgress,request,read,process,repair:true,start,
    jobs,changedPaths:new Set(jobs.keys()),plan:{baselineSha:base,targetSha:target}});
}
