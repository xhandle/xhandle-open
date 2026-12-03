import {filterLargeTableRows, largeTableOptions} from './largeTableFiltering';
const getValue = (row, index) => String(index === 0 ? row.name : row.group);
const signal = () => new AbortController().signal;
test('filters the complete 200,000-row model using AND across columns and OR within a column', async () => {
  const rows = Array.from({length: 200000}, (_, index) => ({name: `Function ${index}`, group: index % 4}));
  const filtered = await filterLargeTableRows(rows, {0: ['Function 199998', 'Function 199999'], 1: ['3']}, getValue, signal());
  expect(filtered).toEqual([rows[199999]]);expect(filtered[0]).toBe(rows[199999]);
});
test('large filter options are bounded, naturally sorted, and find values outside the initial window', async () => {
  const rows = Array.from({length: 10000}, (_, index) => ({name: `Function ${9999 - index}`}));
  const result = await largeTableOptions(rows, 0, '', getValue, signal());
  expect(result.options).toHaveLength(500);expect(result.truncated).toBe(true);
  expect(result.options[0]).toBe('Function 0');expect(result.options[499]).toBe('Function 499');
  expect((await largeTableOptions(rows, 0, 'Function 9999', getValue, signal())).options).toEqual(['Function 9999']);
});
test('cancelled filter scans cannot publish results and oversized options do not grow the menu', async () => {
  const controller = new AbortController();controller.abort();
  expect(await filterLargeTableRows([{name: 'one'}], {0: ['one']}, getValue, controller.signal)).toBeNull();
  expect(await largeTableOptions([{name: 'one'}], 0, '', getValue, controller.signal)).toBeNull();
  const result = await largeTableOptions([{name: 'x'.repeat(10000)}, {name: 'small'}], 0, '', getValue, signal());
  expect(result).toEqual({options: ['small'], truncated: true});
});
