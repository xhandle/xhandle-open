// Internal build-time rollback only. Never retry a failed run on a different engine.
// Scoped change assessments require the range-aware extraction contract.
export function semanticGenerationEnabled(options,filterFiles) {
  return process.env.REACT_APP_ARCHITECTURE_ENGINE !== 'legacy' &&
    !options.functionScope && !options.priorExtraction && !options.experimentGuard &&
    !(filterFiles && options.repositoryContextCache);
}
