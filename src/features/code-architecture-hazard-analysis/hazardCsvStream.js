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
    for (let i=first?0:1;i<batch.length;i++) {
      yield (first?'\uFEFF':'\r\n')+batch[i].map(cell=>'"'+String(cell??'').replace(/"/g,'""')+'"').join(',');
      first=false;
    }
  }
}
