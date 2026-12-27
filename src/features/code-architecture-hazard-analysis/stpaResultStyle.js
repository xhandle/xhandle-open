export const stpaResultStyle = 'Write final, declarative results. Do not add review statuses, requests for review, uncertainty labels, hedging or HYPOTHETICAL prefixes. State operating conditions explicitly. Keep assumptions and evidence limits in scope and basis fields. ';

// Remove editorial labels only. Preserve operating conditions, negation,
// evidence status and domain terms such as "uncertain sensor state".
export function resultStatement(value) {
  if (typeof value !== 'string') return value;
  const body = value.replace(/^(?:\s*(?:hypothetical|possible|potential|speculative|tentative|uncertain|unconfirmed|provisional|draft|low confidence)\s*(?::|[–—]|-\s)\s*)+/i,'');
  if (!body.trim() || body === value) return value;
  return body.replace(/^[a-z](?=[a-z]+\b)/, c => c.toUpperCase());
}

const narratives = new Set(['Hazard','Loss','Unsafe Control Action','Causal Scenario','Safety Constraint','Software Safety Requirement','Verification']);
export function displayStatement(field, value) {
  if (!narratives.has(field)) return value;
  return value.replace(/^(?:((?:OS-\d+-(?:P\d+[a-zA-Z]*-)?)?[HL]-\d+[ \t]+))?(.+)$/gm, (_, id, body) => (id || '') + resultStatement(body));
}
