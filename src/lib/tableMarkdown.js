export function tableToMarkdown(columns, rows) {
  const cell = value => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/([\\|`*_[\]])/g, '\\$1')
    .replace(/[\r\n\t]+/g, ' ');
  const line = values => `| ${values.map(cell).join(' | ')} |`;
  return [
    line(columns.map(column => column.label)),
    `| ${columns.map(() => '---').join(' | ')} |`,
    ...rows.map(row => line(columns.map(column => typeof column.getValue === 'function' ? column.getValue(row) : row[column.key]))),
  ].join('\n');
}

export function splitMarkdownTableRow(line) {
  const cells = [];
  let cell = '', ticks = 0;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '\\' && line[i + 1] === '|') {
      cell += '|';
      i++;
      continue;
    }
    if (char === '`') {
      let end = i;
      while (line[end] === '`') end++;
      const count = end - i;
      if (!ticks) ticks = count;
      else if (ticks === count) ticks = 0;
      cell += line.slice(i, end);
      i = end - 1;
      continue;
    }
    if (char === '|' && !ticks) {
      cells.push(cell.trim());
      cell = '';
    } else cell += char;
  }
  cells.push(cell.trim());
  if (line.trimStart().startsWith('|')) cells.shift();
  if (line.trimEnd().endsWith('|') && !ticks && cells.at(-1) === '') cells.pop();
  return cells;
}

// Bound preview rendering for large pasted analyses; the prompt retains every row.
export function markdownTablePreview(text, limit = 10) {
  const lines = String(text || '').split(/\r?\n/);
  const separator = lines.findIndex((line, index) => index > 0
    && lines[index - 1].trim().startsWith('|')
    && /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(line));
  if (separator < 0) return null;
  let end = separator + 1;
  while (end < lines.length && lines[end].trim().startsWith('|')) end += 1;
  const count = end - separator - 1;
  return {
    markdown: lines.slice(separator - 1, Math.min(end, separator + 1 + limit)).join('\n'),
    truncated: count > limit,
  };
}
