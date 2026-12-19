import { openDB } from 'idb';
import { createValidatedFunctionalCache } from '../code-architecture-context/functionalRequestRuntime';
import parseJson from '../code-architecture-context/parseCodeAnalysisJson';
import { parseCodeArchitectureCsv } from '../code-architecture-context/codeArchitectureCsvImport';
import { restoreFunctionalCsvSnapshot, buildFunctionalModelRows } from '../code-architecture-context/functionalModel';
import { functionalTableCsv } from '../../components/FunctionalArchitectureDiagram';
import * as catalog from './catalog.js';
import * as synthesis from './synthesize.js';

const { index, parse, project, serialize } = catalog;
const { synthesize } = synthesis;

export function verify(csv) {
  const imported = parseCodeArchitectureCsv(csv).map(row => ({
    ...row, from: row.fromFunction, to: row.toFunction, action: row.controlAction, controlActionDetails: row.controlDetails,
  }));
  const normalize = (value, i) => i >= 19 ? value.split(',').map(s => s.trim()).join(',') : value.trim();
  const projected = buildFunctionalModelRows(restoreFunctionalCsvSnapshot(imported));
  const expected = new Map(parse(csv).map(row => [row[0], row]));
  for (const row of parse(functionalTableCsv(projected))) {
    const original = expected.get(row[0]);
    const mismatch = row.findIndex((cell, i) => !original || normalize(cell, i) !== normalize(original[i], i));
    if (mismatch >= 0) {
      throw Error('Functional import mismatch for ' + row[0] + ' column ' + (mismatch + 1));
    }
    expected.delete(row[0]);
  }
  if (expected.size) throw Error('Functional import lost interactions.');
}

export async function refine({ csv, files, guard, send, signal, scope, event }) {
  const rows = parse(csv);
  const base = index(rows);
  const db = await openDB('semantic-experiment-v1', 1, { upgrade(store) { store.createObjectStore('cache'); } });
  try {
    const cache = createValidatedFunctionalCache({ scope, revision: base.revision, settings: guard.settings,
      read: key => db.get('cache', key), write: (key, value) => db.put('cache', value, key), onEvent: event });
    const request = async (prompt, sig, meta) => {
      guard.check();
      const cached = await cache.get(prompt);
      if (cached) return cached;
      event({ type: meta.kind });
      return parseJson(await send(prompt, sig, meta));
    };
    request.accept = (prompt, result) => cache.accept(prompt, result);
    const plan = await synthesize(rows, base, request, { files, signal, concurrency: 5, onProgress: event });
    signal.throwIfAborted();
    guard.check();
    const result = project(rows, base, plan);
    event({ type: 'validation' });
    const candidate = serialize(result.projected);
    verify(candidate);
    guard.check();
    signal.throwIfAborted();
    return { candidate, plan, membership: result.membership, review: result.review,
      ledger: [...base.evidence.values()], baseline: base.counts, counts: result.counts };
  } finally { db.close(); }
}
