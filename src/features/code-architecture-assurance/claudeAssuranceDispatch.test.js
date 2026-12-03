jest.mock('../../components/backendConfig', () => ({
  backendURL: 'https://api.example.test',
  buildAIAuthOpts: jest.fn(() => ({ headers: { 'x-ai-provider': 'claude' } })),
}));

const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const sourceRows = count => Array.from({ length: count }, (_, i) => ({
  rowRef: String(i + 1), traceId: `FD-${i + 1}`,
  from: 'Producer', action: `validate record ${i + 1}`, to: 'Consumer',
}));
function reply(body, status = 200, headers = {}) {
  const payload = body.xhandleWorkflow === 'code-architecture-assurance' ? JSON.parse(body.messages[1].content) : {};
  const requirements = Array.from({ length: payload.rowCount || 0 }, (_, i) => ({
    requirementText: `The software shall validate telemetry record ${payload.rowStart + i} before publication.`,
    sourceTraceId: `FD-${payload.rowStart + i}`, requirementType: 'Functional',
  }));
  return { ok: status === 200, status, headers: { get: key => headers[key.toLowerCase()] || null },
    json: async () => ({ answer: JSON.stringify({ requirements }), choices: [{ message: { content: '[]' } }] }),
    text: async () => 'Synthetic throttling' };
}

beforeEach(() => {
  jest.resetModules(); jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); jest.restoreAllMocks(); });

test('synthetic parallel batches finish faster while preserving every ordered requirement', async () => {
  const { buildAIAuthOpts } = require('../../components/backendConfig');
  const { deriveSoftwareRequirements } = require('./artifactAI');
  let active = 0, peak = 0;
  global.fetch = jest.fn((_url, options) => new Promise(resolve => {
    active++; peak = Math.max(peak, active);
    setTimeout(() => { active--; resolve(reply(JSON.parse(options.body))); }, 100);
  }));
  const run = async provider => {
    buildAIAuthOpts.mockReturnValue({ headers: { 'x-ai-provider': provider } });
    let result, failure, finished = false;
    const start = Date.now();
    const pending = deriveSoftwareRequirements({ cbaRows: sourceRows(40) })
      .then(rows => { result = rows; finished = true; }, error => { failure = error; finished = true; });
    for (let i = 0; i < 1000 && !finished; i++) {
      await flush(); if (!finished) jest.advanceTimersByTime(10);
    }
    await pending; if (failure) throw failure;
    return { rows: result, ms: Date.now() - start };
  };
  const baseline = await run('openai');
  expect(peak).toBe(1); peak = 0;
  const adaptive = await run('claude');
  expect(peak).toBeGreaterThan(1); expect(peak).toBeLessThanOrEqual(6);
  expect(adaptive.ms).toBeLessThan(baseline.ms);
  expect(adaptive.rows.map(row => [row.requirementText, row.sourceTraceId]))
    .toEqual(baseline.rows.map(row => [row.requirementText, row.sourceTraceId]));
  expect(adaptive.rows).toHaveLength(40);
  expect(adaptive.rows.every(row => row.source !== 'functional-derived-fallback')).toBe(true);
  console.info('Synthetic provider latency benchmark (40 rows, eight 100ms batches)', {
    sequentialMs: baseline.ms, adaptiveMs: adaptive.ms, peakRequests: peak,
  });
});

test('a hazard 429 pauses requirements too, without spending their network timeout while queued', async () => {
  const { fetchLLMResponse } = require('../../components/aiAnalysisSTPA');
  const { deriveSoftwareRequirements } = require('./artifactAI');
  const workflows = [];
  global.fetch = jest.fn(async (_url, options) => {
    const body = JSON.parse(options.body); workflows.push(body.xhandleCapacityWorkflow || body.xhandleWorkflow);
    return reply(body, workflows.length === 1 ? 429 : 200, workflows.length === 1 ? { 'retry-after': '120' } : {});
  });
  const hazard = fetchLLMResponse('assess', {}, [], '', {
    workflow: 'hazard-row-generation', codeArchitectureWorkflow: true, timeoutMs: 50,
  });
  await flush();
  const software = deriveSoftwareRequirements({ cbaRows: sourceRows(1) });
  await flush(); expect(global.fetch).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(60000); await flush();
  jest.advanceTimersByTime(59999); await flush(); expect(global.fetch).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(1); await flush();
  expect(await hazard).toBe('[]'); expect(await software).toHaveLength(1);
  expect(workflows).toEqual(['code-architecture-hazard-analysis', 'code-architecture-hazard-analysis', 'code-architecture-assurance']);
});

test('canceling queued requirements rejects without dispatching or publishing fallback rows', async () => {
  const { getClaudeWorkflowDispatcher } = require('../code-architecture-context/claudeWorkflowDispatch');
  const { deriveSoftwareRequirements } = require('./artifactAI');
  const dispatcher = getClaudeWorkflowDispatcher('claude');
  expect(getClaudeWorkflowDispatcher('anthropic')).toBe(dispatcher);
  expect(getClaudeWorkflowDispatcher('openai')).toBeNull();
  await dispatcher({}, async () => ({ response: { status: 429, headers: { get: () => '120' } } }));
  const controller = new AbortController();
  const onProgress = Object.assign(jest.fn(), { signal: controller.signal });
  global.fetch = jest.fn();
  const result = deriveSoftwareRequirements({ cbaRows: sourceRows(40), onProgress }).catch(error => error);
  await flush(); controller.abort(); await flush();
  expect(await result).toHaveProperty('name', 'AbortError');
  expect(global.fetch).not.toHaveBeenCalled();
  expect(dispatcher.state()).toMatchObject({ active: 0, queued: 0 });
});

test('parallel batches preserve source order when later batches finish first', async () => {
  const { deriveSoftwareRequirements } = require('./artifactAI');
  const completed = [];
  global.fetch = jest.fn((_url, options) => {
    const body = JSON.parse(options.body), payload = JSON.parse(body.messages[1].content);
    return new Promise(resolve => setTimeout(() => {
      completed.push(payload.rowStart); resolve(reply(body));
    }, payload.rowStart === 6 ? 100 : 10));
  });
  let finished = false;
  const pending = deriveSoftwareRequirements({ cbaRows: sourceRows(20) }).then(rows => { finished = true; return rows; });
  for (let i = 0; i < 100 && !finished; i++) { await flush(); jest.advanceTimersByTime(10); }
  const rows = await pending;
  expect(completed.indexOf(11)).toBeLessThan(completed.indexOf(6));
  expect(rows.map(row => row.requirementText)).toEqual(sourceRows(20).map((_, i) =>
    `The software shall validate telemetry record ${i + 1} before publication.`));
});

test('adaptive hazard throttling uses headers without waiting for an error body', async () => {
  const { fetchLLMResponse } = require('../../components/aiAnalysisSTPA');
  const text = jest.fn(() => new Promise(() => {}));
  global.fetch = jest.fn(async () => ({ ok: false, status: 429,
    headers: { get: key => key.toLowerCase() === 'retry-after' ? '0' : null }, text }));
  const outcome = fetchLLMResponse('assess', {}, [], '', {
    workflow: 'hazard-row-generation', codeArchitectureWorkflow: true, timeoutMs: 50,
  }).catch(error => error);
  for (let i = 0; i < 200; i++) { await flush(); jest.advanceTimersByTime(100); }
  expect(await outcome).toMatchObject({ status: 429, code: 'HAZARD_RATE_LIMIT_EXHAUSTED' });
  expect(global.fetch).toHaveBeenCalledTimes(5);
  expect(text).not.toHaveBeenCalled();
});
