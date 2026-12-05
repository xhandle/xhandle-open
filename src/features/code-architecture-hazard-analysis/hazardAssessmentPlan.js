// The product is ordinal-addressed in the legacy relationship/phrase/context
// order. Evidence is shared with the source, never copied or abbreviated.
export const MAX_HAZARD_BATCH_ROWS = 256;
export const MAX_EAGER_HAZARD_ASSESSMENTS = 100000;
const check = signal => {
  if (signal?.aborted) throw new DOMException('Hazard preparation cancelled.', 'AbortError');
};
export function assertEagerHazardCapacity(total) {
  if (total > MAX_EAGER_HAZARD_ASSESSMENTS) {
    throw Object.assign(new Error(`This analysis requires ${total.toLocaleString('en-US')} assessments. The current generation and result-storage path cannot safely materialize this workload. No assessments were omitted and previous saved results were not changed.`), {
      code: 'HAZARD_CAPACITY_UNSUPPORTED', totalAssessments: total,
      stage: 'preparation', capacityAcceptance: false,
    });
  }
}
export function createHazardAssessmentPlan(sourceRows, phrases, contexts) {
  const perSource = phrases.length * contexts.length;
  const total = sourceRows.length * perSource;
  if (!Number.isSafeInteger(total)) throw new RangeError('Hazard assessment count exceeds safe integer capacity.');
  const rowAt = ordinal => {
    if (!Number.isSafeInteger(ordinal) || ordinal < 0 || ordinal >= total) throw new RangeError('Invalid hazard assessment ordinal.');
    const context = contexts[ordinal % contexts.length];
    return {
      ...sourceRows[Math.floor(ordinal / perSource)],
      guidePhrase: phrases[Math.floor(ordinal / contexts.length) % phrases.length],
      guidePhraseApplicable: '', guidePhraseApplicabilityRationale: '',
      operationalContextId: context.id, operationalScenario: context.scenario,
      operationalMode: context.mode, operatingConditions: context.conditions,
      contextAssumptions: context.assumptions,
    };
  };
  return Object.freeze({
    total, sourceCount: sourceRows.length, variantsPerSource: perSource,
    read(offset, limit = MAX_HAZARD_BATCH_ROWS) {
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > total || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_HAZARD_BATCH_ROWS) throw new RangeError('Invalid hazard batch range.');
      return Array.from({length: Math.min(limit, total - offset)}, (_, index) => rowAt(offset + index));
    },
    async *batches({signal, batchSize = MAX_HAZARD_BATCH_ROWS, offset = 0} = {}) {
      // Validate even an empty plan or a resume positioned at its end.
      this.read(offset, batchSize);
      for (let start = offset; start < total; start += batchSize) {
        check(signal);
        await new Promise(resolve => setTimeout(resolve, 0));
        check(signal);
        yield {offset: start, rows: this.read(start, batchSize), total};
      }
      check(signal);
    },
  });
}
