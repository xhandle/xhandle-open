import {useEffect,useState} from 'react';
import {prepareCompactCodeArchitectureHazardInput} from './codeArchitectureHazardUtils';
import {organizationProfileContextIdentity} from '../organization-profile/organizationProfile';
export default function useOrdinalHazardFreshness(run,{cbaRows,operationalContexts,organizationContext,sourceFreshnessUnknown=false}){
 const [state,setState]=useState({checking:true,stale:false});
 const architecture=run.architectureSnapshotHash,functional=run.functionalModelSnapshotHash,contexts=JSON.stringify(run.operationalContexts||[]),organization=run.organizationProfileProvenance?.effectiveContextIdentity;
 useEffect(()=>{if(sourceFreshnessUnknown){setState({checking:false,stale:false,unknown:true});return;}const controller=new AbortController();setState({checking:true,stale:false});
  prepareCompactCodeArchitectureHazardInput({cbaRows,operationalContexts,selectedOperationalContextId:'all'},{signal:controller.signal}).then(input=>{
   if(!controller.signal.aborted)setState({checking:false,stale:input.architectureSnapshotHash!==architecture || input.functionalModelSnapshotHash!==functional || JSON.stringify(input.configuredOperationalContexts)!==contexts || Boolean(organizationContext || organization) && organizationProfileContextIdentity(organizationContext||'')!==organization});
  }).catch(error=>{if(!controller.signal.aborted)setState({checking:false,stale:true,error:error.message});});return()=>controller.abort();
 },[sourceFreshnessUnknown,cbaRows,operationalContexts,organizationContext,architecture,functional,contexts,organization]);
 return state;
}
