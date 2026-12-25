import { digest } from './functionalDigest';
import { fitsArchiveLine } from '../code-architecture-transfer/archiveValueStream';
import { hazardJsonParts } from '../code-architecture-hazard-analysis/hazardJson';
import { createHazardTaskYield } from '../code-architecture-hazard-analysis/hazardTaskYield';

const text = value => String(value || '').trim();
export const functionalEndpoint = (row, which) => ({ name: text(row[which] || row[`${which}Function`]), file: text(row[`${which}File`]).replace(/\\/g, '/') });

export const functionalInputValue = row=>[functionalEndpoint(row, 'from'), functionalEndpoint(row, 'to'), row.action || row.controlAction,
    text(row.fromDetails), text(row.toDetails), text(row.controlActionDetails || row.controlDetails),
    row.architecture, row.fromArchitecture, row.toArchitecture, row.relationshipEvidence, row.sourceEvidence, row.codeEvidence,
    text(row.interfaceType), text(row.lifecyclePhase), text(row.hazardAnalysisEligibility), text(row.hazardAnalysisEligibilitySource), text(row.hazardAnalysisEligibilityRationale),
    ...(row.integrationEvidence ? [row.integrationEvidence] : [])];
export function createFunctionalInputReader({ signal, onCharacters, isImmutable = () => false, immutableStorageEvidence = false } = {}) {
  const cooperate = createHazardTaskYield(signal), serialized = new WeakMap();
  let remaining = 8 * 1024 * 1024, processed = 0, reported = 0;
  const encoder = {
    get(value) {
      if (!isImmutable(value) && !(immutableStorageEvidence && Object.isFrozen(value))) return undefined;
      if (serialized.has(value)) return serialized.get(value) || undefined;
      // Stored evidence is deeply frozen and shared by its immutable chunk.
      // Bound the JSON allocations even when one relationship cites many files.
      const text = remaining > 0 && fitsArchiveLine(value, Math.min(remaining * 6, 8 * 1024 * 1024))
        ? JSON.stringify(value) : null;
      serialized.set(value, text && text.length <= remaining ? text : null);
      if (serialized.get(value)) remaining -= text.length;
      return serialized.get(value) || undefined;
    },
    set() {},
  };
  const advance = length => {
    processed += length;
    if (onCharacters && processed - reported >= 8 * 1024 * 1024) {
      reported = processed;
      onCharacters(processed);
    }
  };
  return async row => {
    await cooperate();
    const value = functionalInputValue(row);
    if (fitsArchiveLine(value, 2 * 1024 * 1024)) {
      const json = JSON.stringify(value);
      advance(json.length);
      return digest(json);
    }
    let a = 2166136261, b = 5381, length = 0, pending = 0;
    for (const part of hazardJsonParts(value, { encoder })) {
      for (let i = 0; i < part.length; i++) {
        const char = part.charCodeAt(i);
        a = Math.imul(a ^ char, 16777619);
        b = Math.imul(b, 33) ^ char;
      }
      length += part.length;
      pending += part.length;
      if (pending >= 64 * 1024) {
        advance(pending);
        pending = 0;
        await cooperate();
      }
    }
    advance(pending);
    return `${length}-${a >>> 0}-${b >>> 0}`;
  };
}


// This version covers the exact saved input fields and legacy digest encoding.
export const SAVED_FUNCTIONAL_VALIDATION_VERSION = 1;
