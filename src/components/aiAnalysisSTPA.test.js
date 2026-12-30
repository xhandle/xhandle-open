import {
  fetchLLMResponse,
  getHazardAnalysisRequestTimeoutMs,
} from "./aiAnalysisSTPA";
import {createHazardAutomaticRecovery} from '../features/code-architecture-hazard-analysis/hazardAutomaticRecovery';

function pendingFetchThatRejectsOnAbort() {
  return jest.fn((_url, options = {}) => new Promise((_resolve, reject) => {
    options.signal?.addEventListener("abort", () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    }, { once: true });
  }));
}

describe("hazard analysis LLM request lifecycle", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test("uses a long request window for Claude hazard analysis", () => {
    expect(getHazardAnalysisRequestTimeoutMs({
      provider: "anthropic",
      model: "claude-fable-5-1",
    })).toBe(290_000);
    expect(getHazardAnalysisRequestTimeoutMs({
      provider: "claude",
      model: "claude-sonnet-5",
    })).toBe(290_000);
  });

  test("keeps an explicit request timeout for targeted callers", () => {
    expect(getHazardAnalysisRequestTimeoutMs({
      provider: "anthropic",
      timeoutMs: 75,
    })).toBe(75);
  });

  test("rejects a provider request that exceeds its timeout", async () => {
    global.fetch = pendingFetchThatRejectsOnAbort();

    const request = fetchLLMResponse("analyze", {}, [], "", { timeoutMs: 50 });
    jest.advanceTimersByTime(51);

    await expect(request).rejects.toMatchObject({ name: "TimeoutError" });
  });

  test("propagates user cancellation instead of converting it to a fallback response", async () => {
    global.fetch = pendingFetchThatRejectsOnAbort();
    const controller = new AbortController();

    const request = fetchLLMResponse("analyze", {}, [], "", {
      signal: controller.signal,
      timeoutMs: 5_000,
    });
    controller.abort();

    await expect(request).rejects.toMatchObject({ name: "AbortError" });
  });
  test("keeps the timeout active while downloading the response body", async () => {
    global.fetch = jest.fn(async (_url, options) => ({
      ok: true,
      json: () => new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => {
        reject(Object.assign(new Error("body aborted"), {name: "AbortError"}));
      })),
    }));
    const request = fetchLLMResponse("analyze", {}, [], "", {timeoutMs: 50});
    await Promise.resolve();
    jest.advanceTimersByTime(51);
    await expect(request).rejects.toMatchObject({name: "TimeoutError"});
  });

  test("an unsolicited body abort is recoverable rather than user cancellation", async () => {
    global.fetch = jest.fn(async () => ({ok: true, json: async () => {
      throw Object.assign(new Error("body aborted"), {name: "AbortError"});
    }}));
    await expect(fetchLLMResponse("analyze", {}, [], "", {})).rejects.toMatchObject({name: "NetworkError"});
  });

  test.each(["hazard-row-generation", "hazard-semantic-review", "hazard-applicability-screen", "hazard-evidence-extraction", "hazard-evidence-compaction"])("preserves proxy failures for %s instead of returning non-JSON placeholders", async workflow => {
    global.fetch = jest.fn(async () => ({ok: false, status: 502, text: async () => "upstream unavailable"}));
    await expect(fetchLLMResponse("analyze", {}, [], "", {workflow}))
      .rejects.toThrow("LLM proxy error (502)");
  });

  test("caller cancellation still stops a response body download", async () => {
    const controller = new AbortController();
    global.fetch = jest.fn(async (_url, options) => ({ok: true,
      json: () => new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => {
        reject(Object.assign(new Error("body aborted"), {name: "AbortError"}));
      })),
    }));
    const request = fetchLLMResponse("analyze", {}, [], "", {signal: controller.signal});
    await Promise.resolve();
    controller.abort();
    await expect(request).rejects.toMatchObject({name: "AbortError"});
  });

});

test.each(['hazard-row-generation','hazard-semantic-review','hazard-applicability-screen','hazard-evidence-extraction','hazard-evidence-compaction'])('%s propagates explicit truncation even for parseable JSON and reports actual usage',async workflow=>{
 const metadata=jest.fn();
 global.fetch=jest.fn(async()=>({ok:true,json:async()=>({choices:[{finish_reason:'length',message:{content:'[]'}}],raw:{usage:{output_tokens:8000,input_tokens:10000}}})}));
 await expect(fetchLLMResponse('assess',{},[],'',{workflow,onResponseMetadata:metadata})).rejects.toHaveProperty('name','TruncatedResponseError');
 expect(metadata).toHaveBeenCalledWith({finishReason:'length',usage:{output_tokens:8000,input_tokens:10000}});
});

test('legacy callers retain string responses; compact successful responses also return strings',async()=>{
 global.fetch=jest.fn(async()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:' [] '}}]})}));
 expect(await fetchLLMResponse('assess',{},[],'',{workflow:'hazard-semantic-review'})).toBe('[]');
 expect(await fetchLLMResponse('assess',{},[],'',{})).toBe('[]');
});

describe('scenario STPA streaming through the hazard client', () => {
  const previous = global.fetch;
  afterEach(() => {global.fetch = previous;});
  const stream = data => {
    const bytes = Buffer.from(data, 'utf8');
    let offset = 0;
    const reader = {
      async read() {
        if (offset >= bytes.length) return {done:true};
        const value = bytes.slice(offset,offset+3);
        offset += value.length;
        return {done:false,value};
      },
      cancel:jest.fn(), releaseLock:jest.fn(),
    };
    global.fetch = jest.fn().mockResolvedValue({ok:true,status:200,body:{getReader:()=>reader},
      headers:{get:key=>key==='content-type'?'text/event-stream; charset=utf-8':null}});
    return reader;
  };
  const opts = {workflow:'hazard-scenario-stpa',requireCompleteOutput:true,throwOnError:true,onStreamText:jest.fn()};
  it('decodes fragmented UTF-8, ignores keepalives and requires completion metadata',async () => {
    const reader = stream(': connected\n\ndata: "café"\n\n: waiting\n\ndata: " speed"\n\nevent: metadata\ndata: {"finish_reason":"stop"}\n\nevent: done\ndata: [DONE]\n\n');
    await expect(fetchLLMResponse('test',{},[],'',opts)).resolves.toBe('café speed');
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).stream).toBe(true);
    expect(opts.onStreamText).toHaveBeenCalledWith('café');
    expect(reader.releaseLock).toHaveBeenCalled();
  });
  it.each([
    ['data: "partial"\n\n','ended before completion'],
    ['event: error\ndata: {"error":"Capacity unavailable"}\n\n','Capacity unavailable'],
    ['event: metadata\ndata: {"finish_reason":"length"}\n\nevent: done\ndata: [DONE]\n\n','output limit'],
  ])('propagates failed streams %#',async (data,message) => {
    stream(data);
    await expect(fetchLLMResponse('test',{},[],'',opts)).rejects.toThrow(message);
  });
  it('retries a provider connection failure after the stream opens', async () => {
    const reader = stream('data: "partial"\n\nevent: error\ndata: {"error":"Unable to connect to the AI provider. Check the internet connection and try again.","status":503,"code":"AI_PROVIDER_UNAVAILABLE"}\n\n');
    reader.cancel.mockRejectedValueOnce(new Error('Stream already disconnected'));
    const wait = jest.fn(async () => {});
    const recover = createHazardAutomaticRecovery({wait, reserveRetry:jest.fn().mockReturnValueOnce(true).mockReturnValue(false)});
    const response = await recover(async () => {
      if (wait.mock.calls.length) stream('data: "completed"\n\ndata: {"finish_reason":"stop"}\n\ndata: [DONE]\n\n');
      return fetchLLMResponse('test',{},[],'',opts);
    });
    expect(response).toBe('completed');
    expect(wait).toHaveBeenCalledWith(2000, undefined);
    expect(reader.releaseLock).toHaveBeenCalled();
  });
  it('preserves a permanent provider status even after the SSE headers have been sent', async () => {
    stream('event: error\ndata: {"error":"Authorization rejected","status":401}\n\n');
    const wait = jest.fn();
    await expect(createHazardAutomaticRecovery({wait})(() => fetchLLMResponse('test',{},[],'',opts)))
      .rejects.toMatchObject({status:401, message:'STPA provider error: Authorization rejected'});
    expect(wait).not.toHaveBeenCalled();
  });
});
