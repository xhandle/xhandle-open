// The portable format is ordinary JSON, including repeated evidence where the
// schema embeds it. Build it in bounded pieces so a large export never needs a
// single V8 string. Reuse Blob backing for repeated file bodies.
export function artifactJsonBlob(value) {
  const pageSize = 64 * 1024;
  const parts = [], bodies = new Map(), ancestors = new WeakSet();
  let page = '';
  const flush = () => {
    if (page) parts.push(new Blob([page]));
    page = '';
  };
  const add = text => {
    if (page.length + text.length > pageSize) flush();
    page += text;
  };
  const visit = item => {
    if (typeof item === 'string' && item.length > pageSize) {
      let body = bodies.get(item);
      if (!body) {
        const chunks = ['"'];
        for (let start = 0; start < item.length;) {
          let end = Math.min(item.length, start + pageSize / 2);
          const last = item.charCodeAt(end - 1);
          if (end < item.length && last >= 0xd800 && last <= 0xdbff) end--;
          chunks.push(JSON.stringify(item.slice(start, end)).slice(1, -1));
          start = end;
        }
        chunks.push('"');
        body = new Blob(chunks);
        if (bodies.size < 8192) bodies.set(item, body);
      }
      flush();
      parts.push(body);
    } else if (!item || typeof item !== 'object') {
      add(JSON.stringify(item) ?? 'null');
    } else if (typeof item.toJSON === 'function') {
      visit(item.toJSON());
    } else {
      if (ancestors.has(item)) throw new TypeError('Circular artifact evidence cannot be exported as JSON.');
      ancestors.add(item);
      if (Array.isArray(item)) {
        add('[');
        for (let index = 0; index < item.length; index++) {
          if (index) add(',');
          visit(item[index]);
        }
        add(']');
      } else {
        add('{');
        let first = true;
        for (const key of Object.keys(item)) {
          const child = item[key];
          if (child === undefined || typeof child === 'function' || typeof child === 'symbol') continue;
          if (!first) add(',');
          first = false;
          add(JSON.stringify(key));
          add(':');
          visit(child);
        }
        add('}');
      }
      ancestors.delete(item);
    }
  };
  visit(value);
  flush();
  return new Blob(parts, { type: 'application/json' });
}
