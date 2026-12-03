const test=require('node:test'),assert=require('node:assert/strict');
const {CLAUDE_RATE_LIMIT_HEADERS,forwardClaudeRateLimitHeaders}=require('../src/lib/claudeRateLimitHeaders');
test('forwards only provider capacity headers on success and failure',()=>{
  const written={};const res={setHeader:(key,value)=>{written[key]=value;}};
  forwardClaudeRateLimitHeaders(res,{'retry-after':'180','anthropic-ratelimit-requests-remaining':'0',authorization:'secret','x-api-key':'secret','anthropic-workspace-id':'private','set-cookie':'private'});
  assert.deepEqual(written,{'retry-after':'180','anthropic-ratelimit-requests-remaining':'0'});
  assert.ok(!CLAUDE_RATE_LIMIT_HEADERS.includes('anthropic-workspace-id'));
  forwardClaudeRateLimitHeaders({...res,headersSent:true},{'retry-after':'999'});assert.equal(written['retry-after'],'180');
});
test('supports Fetch and Axios header readers without rewriting values',()=>{
  const written={};forwardClaudeRateLimitHeaders({setHeader:(key,value)=>{written[key]=value;}},new Headers({'retry-after':'120','anthropic-ratelimit-input-tokens-reset':'2026-01-01T00:02:00Z'}));
  assert.equal(written['retry-after'],'120');assert.equal(written['anthropic-ratelimit-input-tokens-reset'],'2026-01-01T00:02:00Z');
});
