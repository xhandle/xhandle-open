import {legacyPartialRecoveryReference,prepareLegacyPartialRecovery} from './legacyPartialHazardRecovery';
import {hazardBytePages,HAZARD_PAGE_BYTES} from './hazardPageBudget';
import {reviewBoundedHazardsWithCli} from './boundedHazardCliReview';
import {organizationProfileContextIdentity} from '../organization-profile/organizationProfile';
import {migrateLegacyHazardOwnership} from './legacyHazardOwnership';
import {getCodeArchitectureHazardRunById,getLatestCodeArchitectureHazardRun} from './codeArchitectureHazardStore';
import {familyKey} from './generatedSiblingContext';
import {reconcileBoundedHazards} from './boundedHazardReconciliation';
import {beginBoundedHazardActivity} from './boundedHazardActivity';
import {sourceOwnershipCells} from './hazardAnalystOwnership';
import {ordinalRunDescriptor,notifyOrdinalRun} from './boundedHazardRunAdapter';
import {prepareCompactCodeArchitectureHazardInput, makeCodeArchitectureHazardId} from './codeArchitectureHazardUtils';
import {compactHazardSources, sharedHazardCodeEvidence, generateFastHazards} from './fastHazardPipeline';
import {fastHazardSheets} from './fastHazardRunner';
import {fastMethod, FAST_HAZARD_VERSION} from './fastHazardSchema';
import {stpaMinimumAssessmentIssues} from './stpaCompletionPolicy';
import {createBoundedHazardCheckpoint} from './boundedHazardCheckpoint';
import {hazardJsonDigest} from './hazardJson';
import {hazardValueBytes} from './hazardMemory';
import {openBoundedHazardStore, RESULT_PAGE_ROWS} from './boundedHazardStore';
import {getStoredActiveAIProvider,getStoredAIProviderModelPreference,getStoredAIProviderEffortPreference} from '../../lib/aiProviderConfig';
import {getOrganizationPromptContext} from '../organization-profile/organizationPromptContext';
import {safeHazardObserver} from './hazardCompletionSupport';

// Selected by the production dispatcher for large STPA plans and ordinal resumes.
// This calls the same scheduler, applicability, provider transport, validation,
// evidence preparation and checkpoint implementation as the ordinary runner.
export async function runBoundedCodeArchitectureHazardAnalysis(options = {}) {
  const {signal, cbaRows = [], repoMeta = {}, projectId = '', method = 'STPA-Textbook',
    operationalContexts = [], selectedOperationalContextId = 'all', organizationContext = '',
    regenerate = false, previousRun, boundedPipeline = {}} = options;
  if(fastMethod(method)!=='STPA')throw Error('Bounded HARA aggregation is not implemented; use the existing HARA runner.');
  const batchSize=boundedPipeline.batchSize || 112;
  if(!Number.isSafeInteger(batchSize) || batchSize<1 || batchSize>RESULT_PAGE_ROWS)throw Error('Invalid bounded hazard batch size.');
  const batchBytes=boundedPipeline.batchBytes || HAZARD_PAGE_BYTES;
  if(!Number.isSafeInteger(batchBytes) || batchBytes<1024 || batchBytes>HAZARD_PAGE_BYTES)throw Error('Invalid bounded hazard byte budget.');
  const progress=safeHazardObserver(options.setProgress || (()=>{}));
  const metrics=safeHazardObserver(value=>{boundedPipeline.onResidentState?.(value);if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('xhandle:hazard-bounded-resident',{detail:{...value,at:performance.now()}}));});
  const check=()=>{if(signal?.aborted)throw new DOMException('Hazard analysis cancelled.','AbortError');};
  const settings=()=>{const provider=getStoredActiveAIProvider();return {provider,model:getStoredAIProviderModelPreference(provider,{includeDefault:true}),effort:getStoredAIProviderEffortPreference(provider)};};
  const modelSettings=settings(),organizationIdentity=getOrganizationPromptContext({projectId}).identity;
  const checkSettings=()=>{check();if(JSON.stringify(settings())!==JSON.stringify(modelSettings) || getOrganizationPromptContext({projectId}).identity!==organizationIdentity)throw Object.assign(Error('AI settings changed; committed work retained.'),{code:'HAZARD_SETTINGS_CHANGED'});};
  const input=await prepareCompactCodeArchitectureHazardInput({cbaRows,repoMeta,projectId,method,operationalContexts,selectedOperationalContextId},{signal,onProgress:progress});
  const plan=input.assessmentPlan;
  if(!plan.total)throw Error('No architecture interfaces are included for hazard analysis.');
  const context={repository:repoMeta.repoName || input.repoId,organizationProfile:organizationContext || 'No organization profile enabled.',operationalContext:input.operationalContext,analysisContext:input.analysisContext,contextSources:input.contextSources,sharedSourceCorpus:sharedHazardCodeEvidence(input.sourceTableRows)};
  const scope=await hazardJsonDigest({projectId,repoId:input.repoId,method:'STPA',analysisScope:repoMeta.analysisScope || null,selectedOperationalContextId},{signal});
  const identity=await hazardJsonDigest({format:'hazard-ordinal-v1',pipeline:FAST_HAZARD_VERSION,scope,modelSettings,organizationPromptIdentity:getOrganizationPromptContext({projectId}).identity,architectureSnapshotHash:input.architectureSnapshotHash,functionalModelSnapshotHash:input.functionalModelSnapshotHash,contexts:input.analysisOperationalContexts,context},{signal});
  const store=await openBoundedHazardStore();
  const endActivity=beginBoundedHazardActivity(projectId);
  let run,partialRecovery;
  const priorComplete=previousRun?.runState==='complete'?previousRun:ordinalRunDescriptor(await store.authoritative(scope));
  try{
    let legacy=previousRun?.__xhandleHazardWorkingSet?await getCodeArchitectureHazardRunById(previousRun.id,{paged:true,signal}):previousRun;
    const previousAttempt=previousRun?.pendingAttempt || previousRun;
    if(!regenerate && previousAttempt?.__xhandleOrdinalHazard && previousAttempt.legacyPartialRecovery===undefined)
      legacy=await getLatestCodeArchitectureHazardRun({projectId,repoId:input.repoId},{paged:true,skipOrdinal:true,signal});
    // Persist the recovery source atomically with the new attempt. Cancellation
    // before this point must not leave a discoverable run that forgets it.
    const legacyReference=regenerate?null:await legacyPartialRecoveryReference(legacy,{signal});
    await migrateLegacyHazardOwnership(store,scope,legacy,{signal,resolveIdentity:cells=>{
      if(!/^(?:not applicable|n\/a)?$/i.test(String(cells['Trace ID']||'')))return cells;
      let matched;for(const source of input.sourceTableRows){if(source.fromFunction===cells['Function (From)']&&source.controlAction===cells['Control Action']&&source.toFunction===cells['Function (To)']){if(matched)throw Error('Legacy analyst identity is ambiguous across current source traces. Prior values remain saved.');matched=source;}}
      if(!matched)throw Error('Legacy analyst identity no longer matches the current source. Prior values remain saved.');return {...cells,'Trace ID':matched.traceId};
    }});
    run=await store.begin({id:makeCodeArchitectureHazardId('hazard-ordinal'),identity,scope,total:plan.total,sourceCount:plan.sourceCount,regenerate,
      metadata:{legacyPartialRecovery:legacyReference,reuseLegacyCheckpoints:!regenerate,requiresSemanticReview:true,requiresCliReview:Boolean(boundedPipeline.cliReview),projectId,repoId:input.repoId,hazardMethod:method,architectureSnapshotHash:input.architectureSnapshotHash,functionalModelSnapshotHash:input.functionalModelSnapshotHash,analysisAbstraction:input.analysisAbstraction,variantsPerSource:plan.variantsPerSource,modelSettings,organizationProfileProvenance:organizationContext?{...options.organizationProfileProvenance,effectiveContextIdentity:organizationProfileContextIdentity(organizationContext)}:null,analysisScope:repoMeta.analysisScope || null,repoName:repoMeta.repoName || input.repoId,operationalContexts:input.configuredOperationalContexts,analysisOperationalContexts:input.analysisOperationalContexts,selectedOperationalContextId:input.selectedOperationalContextId,operationalContext:input.operationalContext}});
    if(run.state==='complete' && boundedPipeline.cliReview && run.metadata.cliReview?.status!=='complete'){
      // Enabling whole-run review does not invalidate generated assessments.
      // Stage a resumable reviewed replacement while the old head remains live.
      run=await store.begin({id:makeCodeArchitectureHazardId('hazard-ordinal'),identity,scope,total:plan.total,sourceCount:plan.sourceCount,regenerate:true,
        metadata:{...run.metadata,requiresCliReview:true,cliReview:null,reviewSourceRunId:run.id}});
    }
    if(run.state==='complete')return options.boundedPipeline?.rawManifest?run:ordinalRunDescriptor(run);
    if(boundedPipeline.cliReview && !run.metadata.requiresCliReview)run=await store.updateMetadata(run.id,{requiresCliReview:true},{expectedRevision:run.revision||0});
    const applyOwnership=async row=>{
      const owner=await store.ownedValues(scope,sourceOwnershipCells(row));
      if(owner){row.userPreprocessing={values:owner.values};if(/^(Yes|No)$/.test(owner.values?.['Guide Phrase Applicable'])){row.guidePhraseApplicable=owner.values['Guide Phrase Applicable'];row.guidePhraseApplicabilityRationale=owner.values['Guide Phrase Applicability Rationale']||'';row.guidePhraseApplicabilityReviewStatus='Reviewed';}}
      return row;
    };
    if(run.committed<run.total && run.metadata.reuseLegacyCheckpoints && !run.metadata.reviewSourceRunId){
      if(!Object.prototype.hasOwnProperty.call(run.metadata,'legacyPartialRecovery')){
        run=await store.updateMetadata(run.id,{legacyPartialRecovery:legacyReference},{expectedRevision:run.revision||0});
      }
      partialRecovery=await prepareLegacyPartialRecovery({reference:run.metadata.legacyPartialRecovery,input,context,signal,onProgress:progress,
        sourceAt:async ordinal=>{const row=await applyOwnership(plan.read(ordinal,1)[0]);return {row,source:compactHazardSources([row],ordinal)[0]};}});
    }
    for await(const page of hazardBytePages(input.sourceTableRows,{offset:run.sourcesCommitted,maxRows:batchSize,signal})){
      checkSettings();
      await store.commitSources(run.id,page.offset,page.rows,{signal});
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    if(run.metadata.reviewSourceRunId){
      const source=await store.manifest(run.metadata.reviewSourceRunId);
      if(!source || source.clearedSnapshot || source.state!=='complete' || source.identity!==identity || source.total!==plan.total)throw Error('The saved source for whole-run review is unavailable. The previous results remain saved.');
      while(run.committed<run.total){
        checkSettings();
        const rows=await store.readPage(source.id,run.committed,Math.min(batchSize,run.total-run.committed),{signal});
        run=await store.commitPage(run.id,run.committed,rows,{signal});
        progress({completed:run.committed,assessmentTotal:run.total,message:`Reusing ${run.committed} of ${run.total} committed assessments for whole-run review…`});
      }
    }
    async function* generationBatches(){
      for await(const planned of plan.batches({offset:run.committed,batchSize,signal})){
        for await(const page of hazardBytePages(planned.rows,{maxRows:batchSize,maxBytes:batchBytes,signal}))
          yield {offset:planned.offset+page.offset,rows:page.rows};
      }
    }
    for await(const batch of generationBatches()){
      checkSettings();
      for(const row of batch.rows)await applyOwnership(row);
      const sources=compactHazardSources(batch.rows,batch.offset);
      const controller=new AbortController();
      const cancel=()=>controller.abort();
      signal?.addEventListener('abort',cancel,{once:true});
      let checkpoint;
      try{
        checkpoint=await createBoundedHazardCheckpoint({pipeline:FAST_HAZARD_VERSION,projectId,repoId:input.repoId,method:'STPA',boundedAttempt:run.id,boundedOffset:batch.offset,...modelSettings},{signal:controller.signal,trackUsed:false,reuseLegacy:run.metadata.reuseLegacyCheckpoints===true});
        const recoveredAssessments=await partialRecovery?.readBatch(batch.offset,batch.rows.length);
        const assessments=await generateFastHazards({recoveredAssessments,method:'STPA',completionPolicy:'practical',sources,context,checkpoint,signal,checkpointSignal:controller.signal,checkSettings,
          onProgress:patch=>progress({...patch,completed:batch.offset+(patch.completed || 0),assessmentTotal:plan.total}),
        });
        if(assessments.length!==sources.length)throw Error('Incomplete hazard batch.');
        for(let i=0;i<sources.length;i++){
          if(assessments[i]?.id!==sources[i].id || stpaMinimumAssessmentIssues(assessments[i],sources[i]).length)throw Error('Invalid hazard batch assessment.');
        }
        const sheets=fastHazardSheets('STPA',{...input,tableRows:batch.rows},assessments);
        const headers=sheets.Summary[0];
        const rows=assessments.map((assessment,index)=>({id:assessment.id,sourceOrdinal:Math.floor((batch.offset+index)/plan.variantsPerSource),assessment,
          cells:Object.fromEntries(headers.map((header,column)=>[header,sheets.Summary[index+1][column]]))}));
        for(let index=0;index<rows.length;index++)rows[index].family=await hazardJsonDigest(familyKey(sources[index]),{signal});
        metrics({retainedSources:plan.sourceCount,retainedVariants:batch.rows.length,retainedAssessments:assessments.length,retainedSummaryRows:rows.length,serializedResultBytes:hazardValueBytes(rows),committed:run.committed});
        checkSettings();
        run=await store.commitPage(run.id,batch.offset,rows,{signal});
        await checkpoint?.retireCommittedBatch?.();
        options.onPartialRunUpdate?.(priorComplete?{...priorComplete,pendingAttempt:ordinalRunDescriptor(run)}:ordinalRunDescriptor(run));
        progress({step:Math.floor(99*run.committed/run.total),total:100,completed:run.committed,assessmentTotal:run.total,message:`Saved ${run.committed} of ${run.total} hazard assessments`});
      }finally{
        controller.abort();signal?.removeEventListener('abort',cancel);checkpoint?.close();
      }
      metrics({retainedSources:plan.sourceCount,retainedVariants:0,retainedAssessments:0,retainedSummaryRows:0,serializedResultBytes:0,committed:run.committed});
    }
    checkSettings();
    if(await store.familyMemberCount(run.id)!==run.committed){
      // Version-one partial attempts are adapted in bounded pages; their
      // generated assessments and analyst overlays are never regenerated.
      for await(const page of store.pages(run.id,{signal})){
        const members=[];for(let i=0;i<page.rows.length;i++){const ordinal=page.offset+i,source=compactHazardSources(plan.read(ordinal,1),ordinal)[0];members.push({ordinal,family:await hazardJsonDigest(familyKey(source),{signal})});}
        await store.addFamilyMembers(run.id,members);
      }
    }
    run=await reconcileBoundedHazards({store,id:run.id,context,signal,checkSettings,onProgress:progress,onResidentState:metrics,
      sourceAt:async(ordinal,row)=>{const source=compactHazardSources(plan.read(ordinal,1),ordinal)[0];if(row.analystValues)source.reviewedValues=row.analystValues;return source;},
      makeRow:async(ordinal,assessment,previous)=>{const sheets=fastHazardSheets('STPA',{...input,tableRows:plan.read(ordinal,1)},[assessment]);return {...previous,assessment,cells:Object.fromEntries(sheets.Summary[0].map((header,column)=>[header,sheets.Summary[1][column]]))};},
    });
    if(run.metadata.requiresCliReview)run=await reviewBoundedHazardsWithCli({store,id:run.id,signal,checkSettings,onProgress:progress,organizationContext});
    run=await store.publish(run.id,{signal,onProgress:progress});
    progress({step:100,total:100,completed:run.total,message:'Bounded hazard results saved.'});
    notifyOrdinalRun(run);
    return options.boundedPipeline?.rawManifest?run:ordinalRunDescriptor(run);
  }catch(error){
    if(run){error.boundedRecovery={id:run.id,identity,scope};const partial=ordinalRunDescriptor(await store.manifest(run.id));error.recoveryRun=priorComplete?{...priorComplete,pendingAttempt:partial}:partial;notifyOrdinalRun(run);}
    throw error;
  }finally{try{await partialRecovery?.close();}finally{endActivity();store.close();}}
}
