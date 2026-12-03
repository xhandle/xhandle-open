// Stage-weighted estimate of overall work, not a prediction of time remaining.
// Function/file counts remain in the stage message rather than acting as an
// overall denominator after source extraction has finished.
export function codeArchitectureProgress(progress = {}, previous = 0) {
  const { phase, completed, total, completedFiles, totalFiles } = progress;
  const fraction = (done, count) => Number(count) > 0
    ? Math.max(0, Math.min(1, (Number(done) || 0) / Number(count))) : 0;
  let value = previous;
  if (phase === 'hierarchy') value = 50 + 45 * fraction(completed, total);
  else if (phase === 'functional') value = 40 + 9 * fraction(completed, total);
  else if (phase === 'classification') value = 35;
  else if (phase === 'integration') value = 30;
  else if (phase === 'publication') value = 95;
  else if (Number(totalFiles) > 0) value = 5 + 25 * fraction(completedFiles, totalFiles);
  return Math.max(0, Math.min(99, Math.max(Number(previous) || 0, Math.floor(value))));
}
