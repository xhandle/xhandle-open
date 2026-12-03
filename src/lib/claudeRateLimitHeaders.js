// Only capacity metadata is forwarded. Never forward credentials or account IDs.
const CLAUDE_RATE_LIMIT_HEADERS = ['retry-after', ...['requests', 'input-tokens', 'output-tokens', 'tokens'].flatMap(kind =>
  ['limit', 'remaining', 'reset'].map(field => `anthropic-ratelimit-${kind}-${field}`))];
function forwardClaudeRateLimitHeaders(res, headers) {
  if (res.headersSent || !headers) return;
  for (const name of CLAUDE_RATE_LIMIT_HEADERS) {
    const value = typeof headers.get === 'function' ? headers.get(name) : headers[name];
    if (typeof value === 'string' || typeof value === 'number') res.setHeader(name, String(value));
  }
}
module.exports = { CLAUDE_RATE_LIMIT_HEADERS, forwardClaudeRateLimitHeaders };
