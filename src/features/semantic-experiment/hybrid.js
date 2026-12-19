// Match receivers only inside the defining file and class. A factory call
// establishes a contract, but does not identify the runtime implementation.
export function enrichSites(scan, sites, roles) {
  const assignments = new Map(), args = new Map(), contracts = new Map();
  const key = (...parts) => JSON.stringify(parts);
  const append = (map, id, item) => {
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(item);
  };
  for (const b of scan.bindings) {
    if (b.kind === 'assignment') {
      const field = b.text.split('=')[0].trim();
      append(assignments,key(b.path,b.owner.split('.')[0],field),b);
    }
    if (b.kind === 'argument') append(args,key(b.path,b.owner,b.line),b.text);
  }
  for (const site of sites) {
    const e = scan.ledger[site.ref-1].evidence;
    const field = site.expression.match(/^self\.\w+/)?.[0];
    const className = e.from.split('.')[0];
    const id = key(e.fromFile,className,field);
    const writes = assignments.get(id) || [];
    const calls = e.lines.flatMap(line=>args.get(key(e.fromFile,e.from,line)) || []);
    const hint = [...writes.slice(0,2).map(b=>b.text),...calls.slice(0,1)].join(' ').replace(/\s+/g,' ');
    if (field) site.hint = hint.slice(0,230) || undefined;
    else if (hint) site.hint = [site.hint,hint].filter(Boolean).join(' ').slice(0,180);
    if (site.lexical || !field || field !== site.expression) continue;
    const factories = writes.filter(b=>/^[^=]+=\s*(?:\w+\.)*instantiate\s*\(/.test(b.text));
    if (factories.length !== 1 || writes.some(b=>b!==factories[0] && !b.text.split('=').slice(1).join('=').trim().startsWith(field+'.'))) continue;
    if (!contracts.has(id)) {
      const name = field.slice(5).replace(/_/g,' ');
      const role = {key:'c'+(contracts.size+1),callers:[],name:'Apply configured '+name,
        path:['Application','Configured services',className+' · '+field.slice(5)],
        details:'Invoke '+field+' through its configured interface. Concrete implementation unverified.',
        contract:{path:e.fromFile,owner:factories[0].owner,line:factories[0].line,field}};
      contracts.set(id,role);
      roles.push(role);
    }
    site.contract = contracts.get(id).key;
  }
}

export const hybridPrompts = {
  classify: ' Preserve the complete operational chain through injected services, event callbacks, validation, generation, transformation and output. Include important external inference, storage, device and model services as A. A c-prefixed key denotes a configured interface and is valid ONLY for calls listing that key as a candidate. Prefer that interface when the implementation is uncertain. State inferred bindings explicitly. Do not dismiss a delegation as a primitive.',
  repair: ' Independently recover missing exchanges using source context and assignment evidence. Use a listed c-prefixed configured contract for uncertain implementation dispatch. Never claim concrete resolution without evidence. Keep local primitives internal or external.',
  critique: ' Inspect every disconnected role listed. Explain independent public APIs, uncalled variants and helpers only where supported by the supplied evidence. Examine omitted delegates, configured interfaces and output paths. Cite exact refs. Do not add edges just to connect roles.',
  hierarchy: ' Preserve important injected external services and separate I/O, model execution and transformation capabilities. Group related components together. Avoid duplicate providers.'
};
