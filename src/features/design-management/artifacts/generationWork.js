// Only independent work may share a wave. Finish outstanding work before pausing
// and serialize checkpoint writes to preserve the job version and source order.
export const PROJECT_WIDTH = 3;
export async function runIndependent(items, width, work, save, signal) {
  for (let i = 0; i < items.length; i += width) {
    if (signal?.aborted) throw new DOMException('Generation paused.', 'AbortError');
    const results = await Promise.allSettled(items.slice(i, i + width).map(async item => work(item)));
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
      await save(result.value);
    }
  }
}

export async function runProjectDocuments(members, generate, signal) {
  const pending = new Set(members);
  const complete = new Set();
  while (pending.size) {
    const wave = [...pending].filter(member => member.dependsOn.every(id => complete.has(id))).slice(0, PROJECT_WIDTH);
    if (!wave.length) throw new Error('A project document has a missing or circular dependency.');
    const width = Math.floor(PROJECT_WIDTH / wave.length);
    await runIndependent(wave, PROJECT_WIDTH, member => generate(member, width), () => {}, signal);
    for (const member of wave) {
      complete.add(member.id);
      pending.delete(member);
    }
  }
}
