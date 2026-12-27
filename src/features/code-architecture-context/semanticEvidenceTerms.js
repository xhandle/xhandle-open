export function semanticEvidenceTerms(value) {
  return String(value || '').replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
}
