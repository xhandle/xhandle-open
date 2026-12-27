import { isResultReviewColumn, resultEvidenceText } from '../../lib/generatedResultPresentation';

export const hazardResultCell = value => resultEvidenceText(value, 'Undetermined') ?? '';

export function hazardResultSheet([headers, ...rows]) {
  const indices = headers.map((header, index) => index).filter(index => !isResultReviewColumn(headers[index]));
  return [indices.map(index => headers[index]), ...rows.map(row => indices.map(index => hazardResultCell(row[index])))];
}

// Project only one batch at a time, including the header for column mapping.
export function* hazardSheetBatches(sheet,project) {
  for (let start=1;start<sheet.length;) {
    const batch=[sheet[0]];
    let chars=0;
    while (start<sheet.length && batch.length<=100 && chars<262144) {
      const row=sheet[start++];
      for (const cell of row) chars+=String(cell??'').length+3;
      batch.push(row);
    }
    yield project ? project(batch) : batch;
  }
}

export function* hazardCsvParts(sheet,project) {
  let first=true;
  for (const batch of hazardSheetBatches(sheet,project)) {
    const presented = hazardResultSheet(batch);
    for (let i=first?0:1;i<presented.length;i++) {
      yield (first?'\uFEFF':'\r\n')+presented[i].map(cell=>'"'+String(cell??'').replace(/"/g,'""')+'"').join(',');
      first=false;
    }
  }
}
