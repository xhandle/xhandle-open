import { semanticHash } from './artifactModel';

// Version 2 project evidence uses a content-addressed tree. Shared immutable
// evidence is hashed once per preparation instead of once per citing object.
// Type tags and sorted keys preserve distinctions and ignore property order.
// Version 1 checkpoints continue using semanticHash without migration.
export function createProjectEvidenceHash() {
  const seen = new WeakMap(), scalars = new Map();
  const hash = value => {
    if (!value || typeof value !== 'object') {
      if (scalars.has(value)) return scalars.get(value);
      const result = semanticHash(['value', value]);
      if (scalars.size < 10000) scalars.set(value, result);
      return result;
    }
    if (seen.has(value)) return seen.get(value);
    const node = Array.isArray(value)
      ? ['array', value.map(hash)]
      : ['object', Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => [key, hash(value[key])])];
    const result = semanticHash(node);
    seen.set(value, result);
    return result;
  };
  return hash;
}
