import { createAdaptiveClaudeDispatcher } from './claudeAdaptiveDispatch';
import { claudeAnalysisRatePolicy } from '../../lib/claudeAnalysisRatePolicy';

// All architecture workflows share one browser transport budget, including
// across models. No credentials or project data are retained by this registry.
let dispatcher;
export function getClaudeWorkflowDispatcher(provider) {
  if (!/^(claude|anthropic)$/i.test(String(provider || ''))) return null;
  if (!dispatcher) dispatcher = createAdaptiveClaudeDispatcher({
    maxConcurrency: claudeAnalysisRatePolicy('claude').networkConcurrency,
    scenarioCeiling:16,
  });
  return dispatcher;
}
