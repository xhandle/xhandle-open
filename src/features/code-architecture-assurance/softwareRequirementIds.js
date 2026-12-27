/* global BigInt */
import { stableJson } from '../code-architecture-context/codeAnalysisRun';
import { parentIdsFromRow } from './artifactUtils';

export function referencedSoftwareRequirementIds(systemRows) {
  return [...new Set(systemRows.flatMap(row =>
    parentIdsFromRow(row, 'parentSwRequirement', 'software-requirement')
  ))].sort();
}

export function softwareRequirementIdBase(ids, minimum = 0) {
  let largest = BigInt(minimum);
  for (const id of ids) {
    const match = /^SWR-(\d+)$/.exec(id);
    if (!match) continue;
    const number = BigInt(match[1]);
    if (number > largest) largest = number;
  }
  return largest;
}

export const numberedSoftwareRequirementId = (base, offset = 0) =>
  `SWR-${String(base + BigInt(offset)).padStart(3, '0')}`;

function savedEvidence(row) {
  const { id, internalId, updatedAt, approvedAt, ...evidence } = row;
  return stableJson(evidence);
}

// Preserve a referenced ID only for the same saved obligation. A removed or
// changed obligation leaves an unresolved parent instead of inheriting its ID.
export function protectSoftwareRequirementIds(rows, previous, reservedIds) {
  if (!reservedIds.length) return rows;
  const reserved = new Set(reservedIds);
  const previousIdsByEvidence = new Map();
  for (const row of previous) {
    if (!reserved.has(row.id)) continue;
    const evidence = savedEvidence(row);
    previousIdsByEvidence.set(evidence, previousIdsByEvidence.has(evidence) ? null : row.id);
  }

  const retained = new Set();
  let next = softwareRequirementIdBase([...reserved, ...rows.map(row => row.id)]);
  return rows.map(row => {
    const previousId = previousIdsByEvidence.size ? previousIdsByEvidence.get(savedEvidence(row)) : null;
    if (previousId && !retained.has(previousId)) {
      retained.add(previousId);
      return previousId === row.id ? row : { ...row, id: previousId };
    }
    return reserved.has(row.id) ? { ...row, id: numberedSoftwareRequirementId(++next) } : row;
  });
}
