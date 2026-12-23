// This is a structural check for a documented pass criterion, never a test result.
// Require an observable outcome and a condition or stimulus. A method alone
// ("Test", "Inspect the output") does not establish either.
export function hasVerificationCriterion(value) {
  if (typeof value !== 'string' || value.length > 1200 ||
      /\b(?:TBD|TBC|unknown|unspecified|undetermined|unresolved|not defined|characterization only)\b/i.test(value)) return false;
  const label = /\b(?:pass(?:es)? (?:if|when|condition|criterion)|acceptance criterion|expected (?:output|result|response))\b\s*[:—-]?\s*/i.exec(value);
  if (!label) return false;
  const result = value.slice(label.index + label[0].length).trim();
  if (result.split(/\s+/).length < 3 || /^(?:as expected|test (?:passes|succeeds)|all tests pass|requirements? (?:are |is )?met)\b/i.test(result)) return false;
  return /\b(?:when|whenever|if|given|during|upon|before|after|trigger|setup|stimulus|input|request|send|supply|apply|inject|submit|provide)\b/i.test(value);
}
