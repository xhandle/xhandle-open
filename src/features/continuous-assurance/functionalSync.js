import {refreshFunctionalModel} from '../code-architecture-context/functionalModel';

export async function synchronizeFunctionalRows(rows,{scope,signal,progress,initialize=false,process,affected}){
  // Respect detailed-only projects until the user enables a functional model.
  if(!initialize&&!rows.some(row=>row.functionalAbstraction))return {rows};
  const processBatch=process|| (async (batch,options)=>{
    const {processAssuranceFunctionalModel}=await import('../../components/generateFunctionalDecompositionFromGitHub');
    return processAssuranceFunctionalModel(batch,{...options,scope});
  });
  progress('Validating functional architecture');
  const {rows:result,processed,active}=await refreshFunctionalModel(rows,{
    signal,affected,process:processBatch,onProgress:event=>progress(event.message)
  });
  progress('Verified functional architecture · '+active+' active relationships');
  return {rows:result,functional:{processed,active}};
}
