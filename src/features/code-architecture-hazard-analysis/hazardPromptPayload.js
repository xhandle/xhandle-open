import {createHazardEvidenceGraph} from './hazardEvidenceGraph';
import {hazardRequestInputBudget,hazardPromptBytes} from './fastHazardBudgets';

// Lossless interning: repeated evidence retains every occurrence and location,
// but its content is sent once. No source excerpts or context are truncated.
export function compactHazardPromptPayload(context,interfaces) {
 return createHazardEvidenceGraph().compact(context,interfaces);
}
export function hazardPromptFits(prompt,{maxTokens=16000,preferences}={}) {
 return hazardPromptBytes(prompt)<=hazardRequestInputBudget(maxTokens,preferences);
}
export function assertHazardPromptFits(prompt,{stage,ids=[],maxTokens=16000,preferences}={}) {
 const bytes=hazardPromptBytes(prompt),limit=hazardRequestInputBudget(maxTokens,preferences);
 if(bytes<=limit)return;
 const error=new Error(`${stage || 'Hazard analysis'} input for ${ids.join(', ') || 'shared context'} is too large for the conservative request budget (${bytes.toLocaleString()} UTF-8 bytes; limit ${limit.toLocaleString()}, with ${maxTokens.toLocaleString()} output tokens reserved) after lossless evidence deduplication. No evidence was discarded; completed results are retained. This individual input needs a smaller evidence scope or a supported larger-context model.`);
 error.code='HAZARD_INPUT_TOO_LARGE';throw error;
}
export function isHazardInputLimitError(error) {
 return /prompt is too long|context[_ ]length[_ ]exceeded|maximum context length|input.*exceeds.*token.*limit/i.test(String(error?.message || ''));
}
