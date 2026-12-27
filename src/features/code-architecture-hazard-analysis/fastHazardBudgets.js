import {getStoredActiveAIProvider,getStoredAIProviderModelPreference,supportsAIProviderEffort} from '../../lib/aiProviderConfig';
import {evidenceRequestInputBudget as hazardRequestInputBudget,evidencePromptBytes as hazardPromptBytes} from '../code-architecture-context/evidenceRequestBudget';

export {hazardRequestInputBudget,hazardPromptBytes};

// This is a batch scheduling target, not a hard limit for a single source.
// Request admission uses a separate conservative envelope below.
export const MAX_HAZARD_INPUT_CHARS=120000;
export const REVIEW_OUTPUT_TOKENS=8000;
export const REVIEW_RETRY_OUTPUT_TOKENS=16000;
export const hazardInputLimit=(fixedChars,variableChars)=>Math.min(MAX_HAZARD_INPUT_CHARS,fixedChars+variableChars);

export function createGenerationBudget() {
  const provider=getStoredActiveAIProvider();
  const model=getStoredAIProviderModelPreference(provider,{includeDefault:true}) || '';
  // Register the larger allowance only for these known app-supported models;
  // other providers/models retain the existing ceiling.
  const largeBatch=/claude-haiku-5-5(?:$|[-:])/.test(model);
  const maxTokens=largeBatch || /claude-sonnet-5-5(?:$|[-:])/.test(model)?24000:14000;
  let rowChars=6000,largestObserved=0;
  return {
    maxTokens,
    outputTokensFor(prompt){return maxTokens>14000 && hazardPromptBytes(prompt)>hazardRequestInputBudget(maxTokens) && hazardPromptBytes(prompt)<=hazardRequestInputBudget(14000)?14000:maxTokens;},
    get initialRows(){return largeBatch?16:supportsAIProviderEffort(provider,model)?5:8;},
    get rows(){return Math.max(1,Math.min(16,Math.floor((maxTokens-4000)*3/rowChars)));},
    observe(rows){
      // Exclusions are much shorter: do not let them inflate the capacity for
      // later Yes rows. Use the largest full answer with additional headroom.
      const sizes=rows.filter(row=>row?.applicable==='Yes').map(row=>JSON.stringify(row).length);
      if(sizes.length){
        largestObserved=Math.max(largestObserved,...sizes);
        rowChars=Math.max(1800,Math.ceil(largestObserved*1.2));
      }
    },
  };
}
