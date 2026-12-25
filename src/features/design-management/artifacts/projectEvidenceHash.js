import { semanticHash } from './artifactModel';

export const PROJECT_EVIDENCE_VERSION = 3;

export function fingerprintedArchitecturePayload({ sourceType, contentHash }) {
  if (!contentHash) return undefined;
  if (sourceType === 'architecture-diagram') return 'snapshot';
  if (sourceType === 'architecture-element') return 'element';
  return undefined;
}

// Version 2 project evidence uses a content-addressed tree. Shared immutable
// evidence is hashed once per preparation instead of once per citing object.
// Type tags and sorted keys preserve distinctions and ignore property order.
// Version 1 checkpoints continue using semanticHash without migration.
export function createProjectEvidenceHash({ projectEvidenceVersion = 2, onProgress } = {}) {
  const seen = new WeakMap(), scalars = new Map();
  let visited = 0;
  const hash = value => {
    if (onProgress && ++visited % 50000 === 0) onProgress(visited);
    if (!value || typeof value !== 'object') {
      if (scalars.has(value)) return scalars.get(value);
      const result = semanticHash(['value', value]);
      if (scalars.size < 10000) scalars.set(value, result);
      return result;
    }
    if (seen.has(value)) return seen.get(value);
    // A saved diagram or element already carries a hash of its payload. New
    // checkpoints hash that reference without walking the same saved graph again.
    const payload = projectEvidenceVersion >= 3 ? fingerprintedArchitecturePayload(value) : undefined;
    const node = Array.isArray(value)
      ? ['array', value.map(hash)]
      : ['object', Object.keys(value).filter(key => key !== payload && value[key] !== undefined).sort().map(key => [key, hash(value[key])])];
    const result = semanticHash(node);
    seen.set(value, result);
    return result;
  };
  return hash;
}
