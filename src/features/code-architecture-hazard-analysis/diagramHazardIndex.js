import {
  createHazardAnalysisGroupReader,
  createHazardRowAssociationKeys,
  hazardTargetAssociationKeys,
} from './hazardAssociationMatcher';

export const DIAGRAM_HAZARD_PAGE_SIZE = 20;
const indexBudget = 12 * 1024 * 1024;
const previewBudget = 10 * 1024 * 1024;
const titleBudget = 14 * 1024 * 1024;

export function hazardCardColumns(headers) {
  const find = name => headers.findIndex(header => String(header).trim().toLowerCase() === name);
  const hazard = headers.findIndex(header => /^hazards?$/i.test(String(header).trim()));
  const fallback = headers.findIndex(header => /\bfailure mode\b|\brisk\b|\bscenario\b|\bevent\b/i.test(header));
  return {
    scenario: find('scenario id'), finding: find('uca / sd id'),
    significance: find('safety significance'), title: hazard >= 0 ? hazard : Math.max(fallback, 0),
  };
}

export function hazardCardTitle(cells, columns, sourceIndex) {
  const cell = column => String(cells[column] ?? '').trim();
  const finding = cell(columns.finding);
  const title = cell(columns.title);
  return finding
    ? [cell(columns.scenario), finding, cell(columns.significance), title].filter(Boolean).join(' · ')
    : title || `Hazard ${sourceIndex + 1}`;
}

// Retain ordinal links during the canvas's existing safety scan. The capped
// previews cover the first page only, with full rows still read by ordinal.
export function createDiagramHazardIndex(headers, {includePreviews = true} = {}) {
  const groups = {hazards: new Map(), 'mission-reliability': new Map()};
  const previews = new Map(), titles = new Map();
  const cardColumns = hazardCardColumns(headers);
  const readGroup = createHazardAnalysisGroupReader(headers);
  const readKeys = createHazardRowAssociationKeys(headers);
  const columns = [...new Set([...headers.slice(0, 6).map((_, index) => index),
    ...Object.values(cardColumns).filter(index => index >= 0 && index < headers.length)])];
  let indexBytes = 0, previewBytes = 0, titleBytes = 0, full = false;
  return {
    add(cells, ordinal) {
      if (full || !Array.isArray(cells)) return;
      const group = readGroup(cells);
      if (!group) return;
      const links = groups[group];
      let firstPage = false;
      for (const key of new Set(readKeys(cells))) {
        let indices = links.get(key);
        if (!indices) {
          links.set(key, indices = []);
          indexBytes += 128 + key.length * 2;
        }
        firstPage ||= indices.length < DIAGRAM_HAZARD_PAGE_SIZE;
        indices.push(ordinal);
        indexBytes += 12;
      }
      if (indexBytes > indexBudget) {
        full = true;
        for (const postings of Object.values(groups)) postings.clear();
        previews.clear();
        titles.clear();
        return;
      }
      if (!includePreviews || !firstPage) return;
      if (titleBytes < titleBudget) {
        const title = hazardCardTitle(cells, cardColumns, ordinal);
        const shown = title.length > 240 ? title.slice(0, 237) + '…' : title;
        const size = shown.length * 2 + 64;
        if (titleBytes + size <= titleBudget) {
          titles.set(ordinal, shown);
          titleBytes += size;
        }
      }
      if (previewBytes < previewBudget) {
        const values = columns.map(index => String(cells[index] ?? ''));
        const size = values.reduce((bytes, value) => bytes + value.length * 2 + 32, 96);
        if (previewBytes + size <= previewBudget) {
          previewBytes += size;
          previews.set(ordinal, values);
        }
      }
    },
    finish: () => full ? null : {groups, previews, titles, headers: columns.map(index => headers[index])},
  };
}

export function diagramHazardIndices(index, target) {
  const keys = hazardTargetAssociationKeys(target);
  return Object.fromEntries(Object.entries(index.groups).map(([key, postings]) => {
    const ordinals = new Set();
    for (const association of keys) {
      for (const ordinal of postings.get(association) || []) ordinals.add(ordinal);
    }
    return [key, [...ordinals].sort((left, right) => left - right)];
  }));
}
