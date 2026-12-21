import { checkWorkAbort } from './functionalWorkScheduler';

const kinds = ['requests', 'input-tokens', 'output-tokens', 'tokens'];
const number = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
export function claudeRetryAfterMs(value, now = Date.now()) {
  if (!value) return 0;
  const seconds = number(value);
  const delay = seconds === null ? Date.parse(value) - now : seconds * 1000;
  return Number.isFinite(delay) ? Math.max(0, delay) : 0;
}

// A transport ceiling is independent of provider capacity. Waiting jobs have no
// network request/deadline yet. Token costs are estimates; provider headers and
// bounded 429 recovery remain authoritative. Start cautiously when no headers
// exist, then increase concurrency only after successful responses.
export function createAdaptiveClaudeDispatcher({ maxConcurrency = 6, initialConcurrency = 1, scenarioCeiling = maxConcurrency, now = () => Date.now(),
  setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const queue = [], active = new Set(), budgets = new Map();
  let capacity = Math.max(1,Math.min(maxConcurrency,Math.floor(initialConcurrency)||1)), successes = 0, failures = 0, pausedUntil = 0, timer = null, notice = '';
  const wake = () => { if (timer !== null) clearTimer(timer); timer = null; pump(); };
  const later = ms => { if (timer !== null) clearTimer(timer); timer = setTimer(wake, Math.min(60000, Math.max(1, ms))); };
  const notify = (job, message) => {
    if (notice === message) return;
    notice = message;
    try { job?.onStatus?.(message); } catch {} // Progress reporting cannot fail analysis.
  };
  const cost = job => ({ requests: 1, 'input-tokens': job.inputTokens,
    'output-tokens': job.outputTokens, tokens: job.inputTokens + job.outputTokens });
  function observe(job, result) {
    const { response, payload, detail = '' } = result, time = now();
    // Replace conservative reservations with actual usage when available.
    const usage = payload?.raw?.usage;
    const actualInput = number(usage?.input_tokens), actualOutput = number(usage?.output_tokens);
    const actual = { requests: 1,
      'input-tokens': actualInput === null ? null : actualInput + (number(usage?.cache_creation_input_tokens) || 0),
      'output-tokens': actualOutput,
      tokens: actualInput === null || actualOutput === null ? null : actualInput + actualOutput + (number(usage?.cache_creation_input_tokens) || 0) };
    for (const [kind, reservation] of job.reservations) {
      const budget = budgets.get(kind);
      if (budget && budget.resetAt > time && budget.epoch === reservation.epoch && actual[kind] !== null) budget.remaining = Math.max(0, Math.min(budget.limit, budget.remaining + reservation.amount - actual[kind]));
    }
    for (const kind of kinds) {
      const get = field => response.headers?.get?.(`anthropic-ratelimit-${kind}-${field}`);
      const limit = number(get('limit')), remaining = number(get('remaining')), resetAt = Date.parse(get('reset'));
      if (!(limit > 0) || remaining === null || !Number.isFinite(resetAt) || resetAt <= time) continue;
      // Concurrent response snapshots can arrive out of order. Never increase
      // an existing budget from a later-arriving header snapshot, and reserve
      // room for other requests whose provider accounting is not yet known.
      const outstanding = [...active].filter(other => other !== job).reduce((sum, other) => sum + Math.min(cost(other)[kind], limit), 0);
      const available = Math.max(0, Math.min(limit, remaining) - outstanding), previous = budgets.get(kind);
      budgets.set(kind, { limit, remaining: previous && previous.resetAt > time ? Math.min(previous.remaining, available) : available,
        resetAt: Math.max(resetAt, previous?.resetAt > time ? previous.resetAt : 0), epoch: (previous?.epoch || 0) + (previous && previous.resetAt <= time ? 1 : 0) });
    }
    const retryAfter = claudeRetryAfterMs(response.headers?.get?.('retry-after'), time);
    if (response.status === 429 || response.status >= 500) {
      capacity = Math.max(1, Math.floor(capacity / 2)); successes = 0;
      const spendCap = response.status === 429 && !retryAfter && /spend.*(?:cap|limit)|billing|credit/i.test(detail);
      if (!spendCap) pausedUntil = Math.max(pausedUntil, time + Math.max(retryAfter, Math.min(30000, 1000 * 2 ** Math.min(failures++, 5))));
    } else if (response.ok) {
      failures = 0;
      if (++successes >= capacity) { capacity = Math.min(Math.max(maxConcurrency, job.ceiling), capacity + 1); successes = 0; }
    }
  }
  function start(job) {
    Promise.resolve().then(() => { checkWorkAbort(job.signal); return job.operation(); }).then(result => {
      observe(job, result); job.resolve(result);
    }, error => {
      if (error?.code === 'FUNCTIONAL_REQUEST_TIMEOUT' || error instanceof TypeError) {
        capacity = Math.max(1, Math.floor(capacity / 2)); successes = 0;
        pausedUntil = Math.max(pausedUntil, now() + 1000);
      }
      job.reject(error);
    }).catch(error => job.reject(error)).finally(() => { active.delete(job); pump(); });
  }
  function pump() {
    if (timer !== null) { clearTimer(timer); timer = null; }
    if (!queue.length || active.size >= capacity) return;
    const time = now();
    if (pausedUntil > time) { notify(queue[0], `Waiting for Claude capacity; retrying in ${Math.ceil((pausedUntil - time) / 1000)}s.`); later(pausedUntil - time); return; }
    while (queue.length && active.size < capacity) {
      const job = queue[0];
      // Extra slots belong only to opted-in STPA parts. Share the same
      // queue, cooldown and token reservations with other workflows.
      if (active.size >= job.ceiling) return;
      let delay = 0;
      for (const [kind, budget] of budgets) {
        if (budget.resetAt <= time) { budget.remaining = budget.limit; budget.resetAt = time + 60000; budget.epoch++; }
        if (budget.remaining < Math.min(cost(job)[kind], budget.limit)) delay = Math.max(delay, budget.resetAt - time);
      }
      if (delay > 0) { if (delay >= 1000) notify(job, `Waiting for Claude request/token capacity; retrying in ${Math.ceil(delay / 1000)}s.`); later(delay); return; }
      queue.shift(); job.signal?.removeEventListener('abort', job.abort);
      for (const [kind, budget] of budgets) { const amount = Math.min(cost(job)[kind], budget.limit); budget.remaining -= amount; job.reservations.set(kind, { amount, epoch: budget.epoch }); }
      if (notice) { notify(job, 'Claude capacity available; continuing analysis…'); notice = ''; }
      active.add(job);
      start(job);
    }
  }
  const run = ({ prompt = '', maxTokens = 7000, signal, onStatus, scenarioConcurrency }, operation) => {
    checkWorkAbort(signal);
    return new Promise((resolve, reject) => {
      const ceiling=[8,16].includes(scenarioConcurrency) ? Math.min(scenarioConcurrency,scenarioCeiling) : maxConcurrency;
      const job = { ceiling, operation, resolve, reject, signal, onStatus, inputTokens: Math.ceil(prompt.length / 3) + 1024,
        outputTokens: Math.max(1, Number(maxTokens) || 7000), reservations: new Map() };
      job.abort = () => { const index = queue.indexOf(job); if (index >= 0) queue.splice(index, 1); reject(signal.reason || Object.assign(new Error('Analysis cancelled.'), { name: 'AbortError' })); pump(); };
      signal?.addEventListener('abort', job.abort, { once: true }); queue.push(job); pump();
    });
  };
  run.state = () => ({ active: active.size, queued: queue.length, concurrency: capacity, pausedUntil });
  return run;
}
