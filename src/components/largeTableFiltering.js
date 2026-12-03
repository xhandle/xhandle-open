export const LARGE_TABLE_THRESHOLD = 1000;
export const EMPTY_TABLE_ROWS = [];
const yieldTask = () => new Promise(resolve => setTimeout(resolve, 0));
export async function filterLargeTableRows(rows, filters, getValue, signal) {
  const active = Object.entries(filters).filter(([, values]) => values?.length).map(([key, values]) => [Number(key), new Set(values)]);
  if (!active.length) return rows;
  const result = [];
  for (let index = 0; index < rows.length; index++) {
    if (signal.aborted) return null;
    if (active.every(([column, values]) => values.has(getValue(rows[index], column)))) result.push(rows[index]);
    if ((index + 1) % 1024 === 0) await yieldTask();
  }
  return signal.aborted ? null : result;
}

// Sorted top-K, not an unbounded collection of every unique cell string.
export async function largeTableOptions(rows, column, query, getValue, signal) {
  const needle = String(query || '').trim().toLowerCase(), options = [], kept = new Set();
  const collator = new Intl.Collator(undefined, {numeric: true, sensitivity: 'base'});
  let truncated = false, characters = 0;
  for (let index = 0; index < rows.length; index++) {
    if (signal.aborted) return null;
    const value = getValue(rows[index], column);
    if ((!needle || value.toLowerCase().includes(needle)) && !kept.has(value)) {
      if (value.length > 8000) truncated = true;
      else {
        let low = 0, high = options.length;
        while (low < high) {const middle = (low + high) >>> 1;if (collator.compare(options[middle], value) <= 0) low = middle + 1;else high = middle;}
        if (low < 500) {options.splice(low, 0, value);kept.add(value);characters += value.length;}
        else truncated = true;
        while (options.length > 500 || characters > 150000) {const removed = options.pop();characters -= removed.length;kept.delete(removed);truncated = true;}
      }
    }
    if ((index + 1) % 512 === 0) await yieldTask();
  }
  return signal.aborted ? null : {options, truncated};
}
