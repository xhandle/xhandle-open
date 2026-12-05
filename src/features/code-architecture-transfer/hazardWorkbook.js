import { streamHazardSummary } from '../code-architecture-hazard-analysis/streamHazardSummary';

// XLSX is an in-memory format. Read one source page at a time and reject an
// oversized workbook explicitly; CSV.gz remains the large-result export.
export async function appendPagedHazardWorkbook(XLSX, workbook, run, {
  name, sheetName, cellValue = value => value, maxBytes = 32 * 1024 * 1024,
  rowsPerSheet = 1048575, signal,
}) {
  let sheet, count = 0, total = 0, bytes = 0, part = 0;
  for await (const page of streamHazardSummary(run, { signal })) {
    for (const row of page.rows) {
      bytes += JSON.stringify(row).length * 2;
      if (bytes > maxBytes) throw new Error('These hazards exceed the safe size for an Excel workbook. Use Export matching CSV.gz or Export project analyses. No partial workbook was exported.');
      if (!sheet || count === rowsPerSheet) {
        sheet = XLSX.utils.aoa_to_sheet([]);
        XLSX.utils.book_append_sheet(workbook, sheet, sheetName(part ? `${name} ${part + 1}` : name));
        count = 0; part++;
      }
      const record = page.records ? row : Object.fromEntries(page.headers.map((header, index) => [String(header || `Column ${index + 1}`), row[index]]));
      XLSX.utils.sheet_add_json(sheet, [Object.fromEntries(Object.entries(record).map(([key, value]) => [key, cellValue(value)]))], { origin: count ? -1 : 0, skipHeader: count > 0 });
      count++; total++;
    }
  }
  if (!total) XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([{ Notice: 'No rows available' }]), sheetName(name));
  return total;
}
