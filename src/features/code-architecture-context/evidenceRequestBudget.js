import { getStoredActiveAIProvider, getStoredAIProviderModelPreference } from '../../lib/aiProviderConfig';

// Conservative application admission limits. Reserve output (including
// thinking) and wrapper space, and measure evidence in UTF-8 bytes.
export function evidenceRequestInputBudget(maxTokens = 16000, preferences) {
  const provider = preferences?.provider || getStoredActiveAIProvider();
  const model = preferences?.model || getStoredAIProviderModelPreference(provider, { includeDefault: true }) || '';
  const knownClaude = ['anthropic', 'claude'].includes(provider) && /^claude-(?:haiku|sonnet|opus|fable|mythos)-(?:4|5)(?:[.-]|$)/.test(model);
  const envelope = knownClaude ? 200000 : 120000 + 16000 + 8192;
  return Math.max(0, envelope - Math.max(0, Number(maxTokens) || 0) - 8192);
}

export function evidencePromptBytes(prompt) {
  let bytes = 0;
  for (const character of prompt) {
    const point = character.codePointAt(0);
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes;
}

// Output estimates guide partitioning. Every source still needs coverage.
export const evidenceRowsForOutput = (tokens, tokensPerRow) => Math.max(1, Math.floor(tokens / tokensPerRow));
export const evidenceSplitPoint = length => Math.ceil(length / 2);
