import { pauseError } from './generationRecovery';
import { PROJECT_WIDTH } from './generationWork';
export const PROJECT_REQUEST_LIMIT = 120;
export const GENERATION_TIME_LIMIT = 15 * 60 * 1000;
export function createGenerationBudget(signal, { requestLimit = PROJECT_REQUEST_LIMIT, timeLimit = GENERATION_TIME_LIMIT, concurrency = PROJECT_WIDTH } = {}) {
  const controller = new AbortController();
  let deadline = Date.now() + timeLimit;
  let requests = 0, limitedRequests = 0, failure = null, finiteDepth = 0, remainingTime = 0, closed = false;
  const stop = () => controller.abort();
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  const fail = (message, interrupt = false) => {
    failure ||= Object.assign(new Error(message), { code: 'GENERATION_BUDGET' });
    if (interrupt) controller.abort();
  };
  const expire = () => { if (!finiteDepth && !controller.signal.aborted) fail('Generation reached its 15-minute run budget. Completed evidence reviews and sections are saved. Resume to continue from them; xHandle has stopped sending requests.', true); };
  let timer = setTimeout(expire, timeLimit);
  const queue = [];
  let active = 0, retryAt = 0, retryTimer, providerFailure;
  const cancellation = () => failure || pauseError();
  function drain() {
    clearTimeout(retryTimer);
    if (controller.signal.aborted || providerFailure || failure) {
      for (const pending of queue.splice(0)) pending.reject(providerFailure || cancellation());
      return;
    }
    if (queue.length && retryAt > Date.now()) {
      retryTimer = setTimeout(drain, retryAt - Date.now());
      return;
    }
    while (queue.length && active < concurrency && !controller.signal.aborted) {
      // Check limits at dispatch, including after waiting for a provider slot.
      if (!finiteDepth && Date.now() >= deadline) expire();
      if (!finiteDepth && limitedRequests >= requestLimit && !failure) {
        fail(`Generation reached its ${requestLimit}-request run budget. Completed evidence reviews and sections are saved. Resume to continue from them.`);
        // Already admitted requests can finish and checkpoint before the run pauses.
        for (const pending of queue.splice(0)) pending.reject(failure);
        return;
      }
      if (controller.signal.aborted) return;
      dispatch(queue.shift());
    }
  }
  function dispatch({ fn, args, resolve, reject }) {
    requests++;
    if (!finiteDepth) limitedRequests++;
    active++;
    const abort = () => reject(cancellation());
    controller.signal.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => {
      if (controller.signal.aborted) throw cancellation();
      return fn({ ...args, signal: controller.signal });
    }).then(resolve, error => {
      if (error?.code === 'TRANSIENT_PROVIDER' && error.retryAfterMs > 0) {
        // Respect the provider's explicit cooldown across this run. Preserve
        // the existing policy to pause on delays longer than 30 seconds.
        if (error.retryAfterMs > 30000) providerFailure = error;
        else retryAt = Math.max(retryAt, Date.now() + error.retryAfterMs);
      }
      reject(error);
    }).finally(() => {
      controller.signal.removeEventListener('abort', abort);
      active--;
      drain();
    });
  }
  controller.signal.addEventListener('abort', drain, { once: true });
  return {
    signal: controller.signal,
    error: () => failure,
    count: () => requests,
    // A fixed, checkpointed document plan or source catalog has a natural end.
    // Its work must not pause at an arbitrary document request/deadline
    // threshold. The caller's cancellation and individual request deadlines
    // still govern every comparison, including when a project shares this budget.
    async runFiniteWork(work) {
      if (controller.signal.aborted) throw failure || pauseError();
      if (!finiteDepth) {
        if (Date.now() >= deadline) expire();
        if (controller.signal.aborted) throw failure || pauseError();
        remainingTime = deadline - Date.now(); clearTimeout(timer);
      }
      finiteDepth++;
      try { return await work(); }
      finally {
        finiteDepth--;
        if (!finiteDepth && !closed && !controller.signal.aborted) {
          deadline = Date.now() + remainingTime;
          timer = setTimeout(expire, remainingTime);
        }
      }
    },
    request(fn, args) {
      return new Promise((resolve, reject) => {
        queue.push({ fn, args, resolve, reject });
        drain();
      });
    },
    close() {
      closed = true;
      clearTimeout(timer);
      clearTimeout(retryTimer);
      signal?.removeEventListener('abort', stop);
    },
  };
}
