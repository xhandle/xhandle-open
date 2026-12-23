const test = require("node:test");
const assert = require("node:assert/strict");
const {
  applyOpenAIReasoningEffort,
  buildClaudeRequestPayload,
  buildGeminiRequestPayload,
  normalizeClaudeConversation,
  resolveAIRequestEffort,
  supportsClaudeEffort,
  supportsGeminiEffort,
  supportsOpenAIEffort,
} = require("./aiProviderPayloads");

test("uses an explicit request effort before the global settings header", () => {
  assert.equal(resolveAIRequestEffort({ effort: "high" }, "low"), "high");
  assert.equal(resolveAIRequestEffort({}, "medium"), "medium");
  assert.equal(resolveAIRequestEffort({}, "unsupported"), "");
});

test("OpenAI reasoning models receive native reasoning effort", () => {
  const payload = applyOpenAIReasoningEffort(
    { model: "gpt-5.5", messages: [{ role: "user", content: "Hello" }] },
    { effort: "high" },
  );

  assert.equal(payload.reasoning_effort, "high");
  assert.equal(supportsOpenAIEffort("gpt-5.5"), true);
  assert.equal(supportsOpenAIEffort("gpt-4o"), false);
});

test("Claude retains Anthropic max_tokens and provider-compatible sampling controls", () => {
  const payload = buildClaudeRequestPayload({
    body: { max_tokens: 2400, temperature: 0, top_p: 0.1 },
    model: "claude-sonnet-test",
    system: "Be precise.",
    conversation: [{ role: "user", content: "Hello" }],
  });

  assert.deepEqual(payload, {
    model: "claude-sonnet-test",
    max_tokens: 2400,
    messages: [{ role: "user", content: "Hello" }],
    system: "Be precise.",
    temperature: 0,
  });
  assert.equal(payload.max_completion_tokens, undefined);
});

test("Claude converts a cross-provider completion limit back to max_tokens", () => {
  const payload = buildClaudeRequestPayload({
    body: { max_completion_tokens: 1800 },
    model: "claude-haiku-test",
  });

  assert.equal(payload.max_tokens, 1800);
  assert.equal(payload.max_completion_tokens, undefined);
});

for (const model of ["claude-haiku-5-5", "claude-sonnet-5", "claude-opus-5-5"]) {
  test(`HARA output and recovery budgets survive backend conversion for ${model} at every effort`, () => {
    for (const effort of [undefined, "low", "medium", "high"]) {
      for (const maxTokens of [12000, 16000]) {
        const payload = buildClaudeRequestPayload({
          body: {
            xhandleWorkflow: "hazard-row-generation",
            max_tokens: maxTokens,
            ...(effort ? { effort } : {}),
          },
          model,
          conversation: [{ role: "user", content: "Assess the supplied HARA events." }],
        });

        assert.equal(payload.max_tokens, maxTokens);
        assert.equal(payload.model, model);
        assert.deepEqual(payload.output_config, effort ? { effort } : undefined);
        assert.equal(payload.thinking, undefined);
        assert.equal(payload.max_completion_tokens, undefined);
      }
    }
  });
}

test("Claude Sonnet 5 receives native effort and omits deprecated sampling controls", () => {
  const payload = buildClaudeRequestPayload({
    body: { max_tokens: 16000, effort: "medium", temperature: 0, top_p: 0.1, top_k: 5 },
    model: "claude-sonnet-5",
    conversation: [{ role: "user", content: "Create a decomposition" }],
  });

  assert.deepEqual(payload.output_config, { effort: "medium" });
  assert.equal(payload.temperature, undefined);
  assert.equal(payload.top_p, undefined);
  assert.equal(payload.top_k, undefined);
  assert.equal(supportsClaudeEffort("claude-sonnet-5"), true);
  assert.equal(supportsClaudeEffort("claude-haiku-4-5"), false);
});

test("Claude conversations never use an assistant-message prefill", () => {
  const messages = normalizeClaudeConversation([
    { role: "user", content: "Create a functional decomposition for a humanoid robot." },
    { role: "assistant", content: "What level of abstraction should I use?" },
  ]);

  assert.deepEqual(messages.map((message) => message.role), ["user", "assistant", "user"]);
  assert.match(messages[2].content, /continue with the user's latest request/i);
});

test("Claude combines consecutive roles into an alternating conversation", () => {
  const messages = normalizeClaudeConversation([
    { role: "user", content: "Original request" },
    { role: "user", content: "Multi-level selected" },
    { role: "assistant", content: "Prior response" },
    { role: "assistant", content: "Prior follow-up" },
  ]);

  assert.deepEqual(messages.map((message) => message.role), ["user", "assistant", "user"]);
  assert.match(messages[0].content, /Original request[\s\S]*Multi-level selected/);
  assert.match(messages[1].content, /Prior response[\s\S]*Prior follow-up/);
});

test("Claude converts OpenAI-compatible image parts to Anthropic image blocks", () => {
  const payload = buildClaudeRequestPayload({
    body: { max_tokens: 1200 },
    model: "claude-vision-test",
    conversation: [{
      role: "user",
      content: [
        { type: "text", text: "Inspect this diagram." },
        { type: "image_url", image_url: { url: "data:image/png;base64,aGVsbG8=" } },
      ],
    }],
  });

  assert.deepEqual(payload.messages[0].content[1], {
    type: "image",
    source: {
      type: "base64",
      media_type: "image/png",
      data: "aGVsbG8=",
    },
  });
});

test("Gemini maps shared request controls to Gemini field names", () => {
  const payload = buildGeminiRequestPayload({
    body: { max_tokens: 1600, temperature: 0.2, top_p: 0.8, effort: "low" },
    model: "gemini-3.6-flash",
    system: "Be precise.",
    conversation: [
      { role: "user", content: "Question" },
      { role: "assistant", content: "Answer" },
    ],
  });

  assert.deepEqual(payload.generationConfig, {
    maxOutputTokens: 1600,
    thinkingConfig: { thinkingLevel: "low" },
  });
  assert.equal(supportsGeminiEffort("gemini-3.6-flash"), true);
  assert.equal(supportsGeminiEffort("gemini-2.0-flash"), false);
  assert.equal(payload.contents[0].role, "user");
  assert.equal(payload.contents[1].role, "model");
  assert.equal(payload.system_instruction.parts[0].text, "Be precise.");
});

test("Gemini keeps sampling controls for models without thinking-level support", () => {
  const payload = buildGeminiRequestPayload({
    body: { temperature: 0.3, top_p: 0.7, effort: "high" },
    model: "gemini-2.0-flash",
  });

  assert.deepEqual(payload.generationConfig, { temperature: 0.3, topP: 0.7 });
});

test("Gemini converts image attachments to native inline data", () => {
  const payload = buildGeminiRequestPayload({
    body: { max_tokens: 1200 },
    conversation: [{
      role: "user",
      content: [
        { type: "text", text: "Inspect this diagram." },
        { type: "image_url", image_url: { url: "data:image/jpeg;base64,aGVsbG8=" } },
      ],
    }],
  });

  assert.deepEqual(payload.contents[0].parts[1], {
    inlineData: {
      mimeType: "image/jpeg",
      data: "aGVsbG8=",
    },
  });
});

test("Haiku 5.5 sends selected effort and no incompatible sampling parameters on the first request", () => {
  const payload = buildClaudeRequestPayload({model:"claude-haiku-5-5",body:{effort:"medium",temperature:0.3,top_p:0.5,top_k:5,max_tokens:24000}});
  assert.equal(supportsClaudeEffort("claude-haiku-5-5"),true);
  assert.deepEqual(payload.output_config,{effort:"medium"});
  assert.equal(payload.temperature,undefined);assert.equal(payload.top_p,undefined);assert.equal(payload.top_k,undefined);
  assert.equal(payload.max_tokens,24000);
});

test("Claude enforces the assessment schema alongside effort only for eligible STPA calls", () => {
  const schema = {type:"object",properties:{},additionalProperties:false};
  const body = {effort:"high",xhandleWorkflow:"hazard-scenario-stpa-v6",xhandleScenarioSchema:schema};
  const build = (input,model="claude-opus-5") => buildClaudeRequestPayload({body:input,model}).output_config;
  assert.deepEqual(build(body),{effort:"high",format:{type:"json_schema",schema}});
  assert.equal(build({...body,xhandleWorkflow:"other"}).format,undefined);
  assert.equal(build({...body,xhandleScenarioSchema:undefined}).format,undefined);
  assert.equal(build(body,"claude-sonnet-5").format,undefined);
});
