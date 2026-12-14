// Compare canonical JSON values without expanding shared evidence into a giant
// string. A pair cache is scoped to this comparison; no saved content is trusted
// merely because it has the same ID or revision as another object.
export function sameEvidence(left, right) {
  const compared = new WeakMap();
  const equal = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (compared.get(a)?.has(b)) return true;
    if (!compared.has(a)) compared.set(a, new WeakSet());
    compared.get(a).add(b);
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!equal(a[i], b[i])) return false;
      return true;
    }
    const keys = Object.keys(a).filter(key => a[key] !== undefined);
    if (keys.length !== Object.keys(b).filter(key => b[key] !== undefined).length) return false;
    return keys.every(key => Object.prototype.hasOwnProperty.call(b, key) && equal(a[key], b[key]));
  };
  return equal(left, right);
}
