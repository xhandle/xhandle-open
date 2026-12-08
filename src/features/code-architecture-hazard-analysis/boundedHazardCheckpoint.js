import {createCodeHazardCheckpoint} from './codeHazardGenerationCheckpoint';

// Read legacy checkpoints using their original scope and exact input digest.
// Only the bounded attempt receives writes or retirement; the original work
// remains available even if migration is interrupted before a page commits.
export async function createBoundedHazardCheckpoint(scope, {reuseLegacy = false, ...options} = {}) {
  const current = await createCodeHazardCheckpoint(scope, options);
  if (!current || !reuseLegacy) return current;
  let legacy;
  try {
    const legacyScope = {...scope};
    delete legacyScope.boundedAttempt;
    delete legacyScope.boundedOffset;
    legacy = await createCodeHazardCheckpoint(legacyScope, {...options, regenerate: false, trackUsed: false});
  } catch (error) {
    current.close();
    throw error;
  }
  if (!legacy) return current;
  return {
    ...current,
    close() { try { current.close(); } finally { legacy.close(); } },
    async read(basis) {
      const value = await current.read(basis);
      return value === undefined ? legacy.read(basis) : value;
    },
    async readMany(bases) {
      const values = await current.readMany(bases);
      const missing = [];
      for (let i = 0; i < values.length; i++) if (values[i] === undefined) missing.push(i);
      if (missing.length) {
        const saved = await legacy.readMany(missing.map(i => bases[i]));
        missing.forEach((index, i) => { values[index] = saved[i]; });
      }
      return values;
    },
  };
}
