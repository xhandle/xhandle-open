const reviewLabel = /^(?:needs review|requires review|pending review|review required)\.?$/i;
const reviewPrefix = /^\s*(?:needs review|requires review|pending review|review required):\s*/i;
const retainedSourceNotice = /\b(?:The source obligation requires engineering review\.|Source retained separately for engineering review\.)\s*/g;

export function resultEvidenceText(value, unspecified = '') {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return reviewLabel.test(text) ? unspecified : value.replace(reviewPrefix, '').replace(retainedSourceNotice, '');
}

export function isResultReviewColumn(header) {
  return /^(?:review|profile review|needs review|review required)$|\breview status$/i.test(String(header ?? '').trim());
}
