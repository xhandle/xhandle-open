// Architecture AI dispatch only. Source acquisition has independent limits.
function claudeAnalysisRatePolicy(provider) {
  const claude = /^(claude|anthropic)$/i.test(String(provider || ''));
  return Object.freeze({
    networkConcurrency: claude ? 6 : 4,
    logicalConcurrency: claude ? 12 : 8,
    requestStartIntervalMs: claude ? 0 : 1100,
    backendRequestsPerMinute: claude ? null : 60,
    hierarchyBatchSize: claude ? 96 : 24,
  });
}

module.exports = { claudeAnalysisRatePolicy };
