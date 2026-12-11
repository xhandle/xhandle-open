import { digestText } from './codeSourceAcquisition';
import { mapFinalizationBatches } from './finalizationBatches';
import { functionalInputKey, FUNCTIONAL_MODEL_VERSION } from './functionalModel';

// Extraction recovery can regenerate trace/edge IDs before publication. Those
// IDs are provenance, not AI input. Keep ordered semantic inputs (prompt indices
// depend on row order) and lifecycle status in the durable work identity.
export async function functionalWorkRevision(rows, { signal } = {}) {
  const inputs = await mapFinalizationBatches(rows,
    row => [functionalInputKey(row), row.lineage?.status], { signal });
  return digestText(JSON.stringify([FUNCTIONAL_MODEL_VERSION, inputs]));
}
