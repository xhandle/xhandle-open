import { parser } from '@lezer/python';
const check = (ok, message) => { if (!ok) throw Error(message); };
const last = name => name.split('.').pop();
const pair = (path, symbol) => JSON.stringify([path,symbol]);

// Keep definitions even if they make no calls. Callback and assignment sites
// are contextual evidence only and never imply a runtime connection.
export function indexDefinitions(path, content) {
  const definitions = [], bindings = [], stack = [];
  const starts = [0];
  for (let i = 0; i < content.length; i++) if (content[i] === '\n') starts.push(i + 1);
  const lineAt = offset => {
    let a = 0, b = starts.length;
    while (a+1 < b) { const m = (a+b) >> 1; if (starts[m] <= offset) a=m; else b=m; }
    return a+1;
  };
  const isDef = type => ['ClassDefinition','FunctionDefinition'].includes(type);
  parser.parse(content).iterate({
    enter(node) {
      if (isDef(node.name)) {
        const identifier = node.node.getChild('VariableName');
        check(identifier, 'Missing declaration name');
        stack.push(content.slice(identifier.from, identifier.to));
        definitions.push({ path, symbol:stack.join('.'), line:lineAt(node.from), end:lineAt(node.to-1),
          kind: node.name === 'ClassDefinition' ? 'class' : 'function',
          excerpt:content.slice(node.from, Math.min(node.to,node.from+320)).trim() });
      }
      if (!['AssignStatement','ImportStatement','ArgList'].includes(node.name)) return;
      const text = content.slice(node.from,node.to);
      let kind;
      if (node.name === 'ImportStatement') kind = 'import';
      if (node.name === 'AssignStatement' && /^self\.\w+\s*=/.test(text)) kind = 'assignment';
      if (node.name === 'ArgList' && node.node.parent?.name === 'CallExpression' &&
        /(?:^|[(,])\s*(?:\w+\s*=\s*)?(?:self\.)?\w+\s*[,)]/.test(text)) kind = 'argument';
      if (kind) bindings.push({ path, owner:stack.join('.'), line:lineAt(node.from), kind, text:text.slice(0,280) });
    },
    leave(node) { if (isDef(node.name)) stack.pop(); }
  });
  return { definitions, bindings };
}

export function withDefinitions(scan) {
  const callers = [...scan.callers];
  const known = new Set(callers.map(([id,path,name]) => pair(path,name)));
  const targets = new Set(scan.sites.map(s => last(s.expression)));
  const leaves = new Map();
  for (const def of scan.definitions) {
    if (def.kind !== 'function' || known.has(pair(def.path,def.symbol))) continue;
    if (!targets.has(last(def.symbol)) && !['__init__','__call__','forward'].includes(last(def.symbol)) &&
        !scan.bindings.some(b => b.kind === 'argument' && b.text.includes(last(def.symbol)))) continue;
    const id = callers.length+1;
    callers.push([id,def.path,def.symbol,[]]);
    leaves.set(id,def);
  }
  return { callers, leaves };
}

export function candidateBindings(scan, callers, owners) {
  const bases = scan.ledger.filter(x => x.evidence.kind === 'structural_inheritance').map(x => x.evidence);
  const byName = new Map();
  for (const [id,path,symbol] of callers) {
    const name = last(symbol);
    if (!byName.has(name)) byName.set(name,[]);
    byName.get(name).push([owners.get(id),path,symbol]);
  }
  return new Map(scan.sites.map(site => {
    const e = scan.ledger[site.ref-1].evidence;
    const receiver = site.expression.match(/^self\.\w+/)?.[0];
    const hints = scan.bindings.filter(b => b.path === e.fromFile &&
      ((receiver && b.kind === 'assignment' && b.text.split('=')[0].trim() === receiver) ||
      (b.kind === 'argument' && e.lines.includes(b.line) && b.owner === site.symbol)))
      .slice(0,3).map(b => [b.line,b.text]);
    const candidates = [...(byName.get(last(site.expression)) || []),
      ...(byName.get('__init__') || []).filter(([, ,s]) => s.split('.').at(-2) === last(site.expression))];
    const parents = bases.filter(b => b.fromFile === e.fromFile && site.symbol.startsWith(b.from+'.')).map(b => b.to);
    return [site.ref,{ target:e.to, candidates, parents, hints }];
  }));
}
