import { pauseError } from './generationRecovery';

export const PROJECT_WIDTH = 3;

// Each lane checkpoints its result before taking more work. A failed unit stops
// admission, while successful siblings still save through the same write chain.
export async function runIndependent(items, width, work, save, signal) {
  if (signal?.aborted) throw pauseError();
  let next = 0, failure, writes = Promise.resolve();
  async function lane() {
    while (!failure && !signal?.aborted && next < items.length) {
      try {
        const value = await work(items[next++]);
        const checkpoint = writes.then(() => save(value));
        writes = checkpoint;
        await checkpoint;
      } catch (error) {
        failure ||= error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, width) }, lane));
  if (failure) throw failure;
  if (signal?.aborted) throw pauseError();
}

export async function runProjectDocuments(members, generate, signal) {
  const pending = new Set(members);
  const complete = new Set();
  const runnable = member => member.dependsOn.every(id => complete.has(id));
  // Validate the entire dependency plan before a document starts changing drafts.
  const ids = new Set(members.map(member => member.id));
  let remaining = members;
  while (remaining.length) {
    const ready = remaining.filter(runnable);
    if (!ready.length || ids.size !== members.length) throw new Error('A project document has a missing or circular dependency.');
    for (const member of ready) complete.add(member.id);
    remaining = remaining.filter(member => !complete.has(member.id));
  }

  complete.clear();
  const active = new Map();
  let failure;
  function start(member) {
    pending.delete(member);
    active.set(member, Promise.resolve().then(async () => {
      if (signal?.aborted) throw pauseError();
      await generate(member);
      complete.add(member.id);
    }).catch(error => { failure ||= error; }).finally(() => { active.delete(member); }));
  }
  while (pending.size || active.size) {
    if (!failure && !signal?.aborted) {
      for (const member of pending) {
        if (active.size >= PROJECT_WIDTH) break;
        if (!runnable(member)) continue;
        start(member);
      }
    }
    if (!active.size) break;
    await Promise.race(active.values());
  }
  if (failure) throw failure;
  if (signal?.aborted) throw pauseError();
}
