// /api/chat emits JSON-encoded text deltas, finish metadata and a terminal event.
// Keep the same response shape as buffered requests for the shared checks.
export async function readHazardChatStream(response, onText) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '', content = '', finishReason, complete = false;
  try {
    while (!complete) {
      const {value, done} = await reader.read();
      if (done) break;
      const events = (pending + decoder.decode(value, {stream:true})).split(/\r?\n\r?\n/);
      pending = events.pop();
      if (pending.length > 1024 * 1024) throw new Error('STPA stream exceeded the event size limit.');
      for (const block of events) {
        const data = block.split(/\r?\n/).find(line => line.startsWith('data:'))?.slice(5).trim();
        if (!data) continue;
        if (data === '[DONE]') { complete = true; break; }
        let part;
        try { part = JSON.parse(data); }
        catch { throw new Error('Invalid event in the STPA response stream. No draft saved.'); }
        if (part?.error) {
          const error = new Error('STPA provider error: ' + part.error);
          // The stream has already sent HTTP 200. Use the upstream status for recovery.
          if (Number.isInteger(part.status) && part.status >= 400 && part.status < 600) error.status = part.status;
          if (typeof part.code === 'string') error.code = part.code;
          throw error;
        }
        if (part?.finish_reason) finishReason = part.finish_reason;
        if (typeof part === 'string') {
          content += part;
          if (content.length > 2 * 1024 * 1024) throw new Error('STPA response exceeds the size limit.');
          onText(part);
        }
      }
    }
    if (!complete || !finishReason) throw new Error('STPA response stream ended before completion. No draft saved.');
    return {choices:[{message:{content},finish_reason:finishReason}]};
  } finally {
    try { await reader.cancel(); }
    catch { /* The disconnected stream can already be errored. */ }
    finally { reader.releaseLock(); }
  }
}
