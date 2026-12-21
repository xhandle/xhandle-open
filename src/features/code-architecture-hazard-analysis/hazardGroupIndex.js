// Retain references and distinct descriptions only. Read full evidence on demand.
export function hazardGroupIndex(headers) {
  const column = (...names) => headers.findIndex(h => names.includes(h));
  const name = column('Operational Scenario'), scenario = column('Scenario ID'), context = column('Operational Context ID','Context ID');
  const hazard = column('Hazard','System-Level Hazard(s)'), finding = column('UCA / SD ID','Finding ID');
  if (scenario < 0 || hazard < 0) throw Error('This summary needs Scenario ID and Hazard columns.');
  const terms = [], findings = [], scenarios = new Map(), byText = new Map();
  const clean = value => String(value ?? '').trim();
  function add(row) {
    const index = findings.length, id = clean(row[scenario]) || 'Unspecified';
    if (!scenarios.has(id)) scenarios.set(id,clean(row[name]));
    const entry = {id:clean(row[finding]) || String(index+1),scenario:id,context:clean(row[context]),terms:[],hazards:[]};
    findings.push(entry);
    const raw = clean(row[hazard]);
    const parts = raw.split(/(?:^|[;\n]\s*)(?=H-\d+\b)/i).filter(Boolean);
    for (const part of parts.length ? parts : ['']) {
      const code = part.match(/^H-\d+\b/i)?.[0] || '';
      const text = part.slice(code.length).replace(/^\s*(?:[:–—]|-(?!\d))?\s*/, '').trim();
      const normalized = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).join(' ');
      // Never infer equivalence from absent descriptions.
      // Keep quantitative limits literal. Punctuation can reverse a comparison,
      // turn a negative number positive or remove a decimal point.
      const literal = /[<>=≤≥≠±%0-9]/.test(text);
      const missing = !normalized || /^(n a|not applicable|none|unknown)$/.test(normalized);
      const key = missing ? '#'+terms.length : literal ? '!'+text : normalized;
      if(!byText.has(key)){
        byText.set(key,terms.length);
        terms.push({text:text||'Missing hazard description',key,rows:[]});
      }
      const t=byText.get(key);
      terms[t].rows.push(index);
      entry.terms.push(t);
      entry.hazards.push(code);
    }
  }
  return {add,finish:()=>({terms,findings,scenarios:[...scenarios].sort(([a],[b])=>a.localeCompare(b,undefined,{numeric:true}))})};
}
