const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { createClaudeArchitectureLimiter } = require('./claudeArchitectureRateLimit');

async function fixture(t) {
  const app = express(); let resolutions = 0;
  app.use(express.json());
  const generalLimiter = rateLimit({ windowMs: 60_000, max: 60,
    standardHeaders: true, legacyHeaders: false });
  app.post('/chat', createClaudeArchitectureLimiter({ generalLimiter,
    resolveConfig: async req => {
      resolutions++;
      if (req.body.failResolution) throw new Error('Synthetic configuration failure');
      return { provider: req.header('x-synthetic-resolved-provider') || 'openai' };
    } }), (_req, res) => res.json({ provider: res.locals.architectureAIConfig?.provider, resolutions }));
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.on('error', reject);
  });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return async (provider, workflow = 'code-architecture-functional-decomposition', body = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/chat`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-synthetic-resolved-provider': provider,
        // A claimed provider must never determine the higher allowance.
        'x-ai-provider': 'claude' }, body: JSON.stringify({ provider: 'claude', xhandleWorkflow: workflow, ...body }),
    });
    return { status: response.status, retryAfter: response.headers.get('retry-after'), text: await response.text() };
  };
}

test('resolved Claude architecture has no fixed RPM bucket and leaves general allowance untouched', async t => {
  const send = await fixture(t);
  for (let i = 0; i < 901; i++) {
    const response = await send('claude'); assert.equal(response.status, 200);
    assert.equal(JSON.parse(response.text).provider, 'claude');
    assert.equal(JSON.parse(response.text).resolutions, i + 1);
  }
  const rejected = await send('claude');
  assert.equal(rejected.status, 200); assert.equal(rejected.retryAfter, null);
  for (let i = 0; i < 60; i++) assert.equal((await send('claude', 'synthetic.other')).status, 200);
  assert.equal((await send('claude', 'synthetic.other')).status, 429);
});

test('non-Claude providers share the original 60-request bucket despite claimed Claude headers', async t => {
  const send = await fixture(t);
  for (let i = 0; i < 60; i++) assert.equal((await send(i % 2 ? 'openai' : 'gemini')).status, 200);
  assert.equal((await send('openai')).status, 429);
  assert.equal((await send('gemini')).status, 429);
});

test('configuration failures reach the error handler without dispatching', async t => {
  const send = await fixture(t);
  const response = await send('claude', 'code-architecture-functional-decomposition', { failResolution: true });
  assert.equal(response.status, 500);
  assert.match(response.text, /Synthetic configuration failure/);
});

for (const workflow of ['code-architecture-assurance', 'code-architecture-hazard-analysis']) {
  test(`${workflow} bypasses the shared RPM bucket only for resolved Claude`, async t => {
    const send = await fixture(t);
    for (let i = 0; i < 65; i++) assert.equal((await send('claude', workflow)).status, 200);
    for (let i = 0; i < 60; i++) assert.equal((await send('openai', workflow)).status, 200);
    assert.equal((await send('openai', workflow)).status, 429);
  });
}

test('hazard capacity scope preserves its task workflow while selecting adaptive admission', async t => {
  const send = await fixture(t);
  for (let i = 0; i < 65; i++) assert.equal((await send('claude', 'hazard-row-generation', {
    xhandleCapacityWorkflow: 'code-architecture-hazard-analysis',
  })).status, 200);
  for (let i = 0; i < 60; i++) assert.equal((await send('claude', 'hazard-row-generation')).status, 200);
  assert.equal((await send('claude', 'hazard-row-generation')).status, 429);
});
