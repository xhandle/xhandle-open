import {runFingerprint} from '../code-architecture-context/codeAnalysisRun';

// Recompute the old publication fingerprint from today's pinned inputs. Only
// the revision identifier may differ. A cross-file result needs dependency
// evidence that legacy manifests do not contain, so it is never transplanted.
export async function reusableExtraction(saved,prior,inputs) {
  const {metadata,run,rows}=saved;
  if(!run || run.scope!==prior.key || metadata?.commitSha!==prior.sha ||
     metadata.failedFileCount || metadata.skippedForScale || metadata.functionalProcessingError ||
     run.status!=='selected-files-analyzed' || run.inputManifest?.length!==1 ||
     run.inputManifest[0].path!==prior.path || !inputs.settings.provider || !inputs.settings.model ||
     run.effectiveSettings?.provider!==inputs.settings.provider || run.effectiveSettings?.model!==inputs.settings.model ||
     !rows?.length || rows.some(row=>row.fromFile!==prior.path || row.toFile!==prior.path ||
       row.lineage?.status!=='current'||row.lineage.runFingerprint!==run.fingerprint))return null;
  const requestFingerprint=await runFingerprint({...inputs,snapshot:prior.sha});
  const fingerprint=await runFingerprint({requestFingerprint,effectiveSettings:run.effectiveSettings});
  if(fingerprint!==run.fingerprint || metadata.sourceAnalysis?.manifestKey!==prior.key+':run:'+fingerprint)return null;
  return {rows,metadata,reusedFrom:prior.sha};
}
