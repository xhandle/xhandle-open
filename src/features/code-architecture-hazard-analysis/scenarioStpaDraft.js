// JSON.parse keeps only the last value of a repeated key. Scan a validated
// document before any expansion or reserialization can hide that ambiguity.
export function parseUniqueJson(text) {
  const value=JSON.parse(text);
  const objects=[];
  for(let i=0;i<text.length;i++) {
    if(text[i]==='{') objects.push(new Set());
    else if(text[i]==='}') objects.pop();
    else if(text[i]==='"') {
      const start=i;
      while(text[++i]!=='"') if(text[i]==='\\') i++;
      let next=i+1;
      while(/\s/.test(text[next])) next++;
      if(text[next]!==':') continue;
      const raw=text.slice(start+1,i);
      const key=raw.includes('\\') ? JSON.parse(text.slice(start,i+1)) : raw;
      const keys=objects[objects.length-1];
      if(keys.has(key)) throw Object.assign(new Error('Duplicate JSON field in STPA response.'),{duplicateField:true});
      keys.add(key);
    }
  }
  return value;
}

export function stripDraftFence(response) {
  return response.trim().replace(/^```(?:json|text|plaintext)?\s*/i,'').replace(/\s*```$/,'');
}

// Use opening delimiters to check closing characters. Never touch quoted
// strings or invent truncated content. The corrected
// text must still pass JSON.parse and the complete engineering contract.
export function parseDraft(text,corrections,semantic) {
  try { return parseUniqueJson(text); }
  catch (error) {
    if (!corrections || error.duplicateField) throw error;
    const stack=[];
    let quoted=false;
    let start=0;
    let result='';
    for (let i=0;i<text.length;i++) {
      const c=text[i];
      if (quoted && c==='\\') { i++; continue; }
      if (c==='"') quoted=!quoted;
      if (quoted) continue;
      if (c==='{' || c==='[') stack.push(c==='{' ? '}' : ']');
      if (c==='}' || c===']') {
        // A comma after a complete member is unambiguous. Never fill an
        // array hole, complete a truncated object or edit quoted content.
        if (semantic && c===stack.at(-1)) {
          let comma=i-1;
          while (comma>=0 && /\s/.test(text[comma])) comma--;
          if (text[comma]===',') {
            let end=comma-1;
            while (end>=0 && /\s/.test(text[end])) end--;
            if (end<0 || '[{,:'.includes(text[end])) throw error;
            corrections.push({offset:comma,from:',',to:''});
            result+=text.slice(start,comma);
            start=comma+1;
          }
        }
        // Semantic responses occasionally duplicate the action's closing
        // brace just before the next controller. Only accept a single such
        // repair at the top-level action array if the rest parses verbatim.
        if (semantic && c==='}' && stack.join('')==='}]' && text[i-1]==='}' &&
            /^\s*,\s*\{\s*"controller"\s*:/.test(text.slice(i+1)) && !corrections.length) {
          const parsed=parseUniqueJson(text.slice(0,i)+text.slice(i+1));
          corrections.push({offset:i,from:c,to:''});
          return parsed;
        }
        const expected=stack.pop();
        if (!expected) throw error;
        if (expected!==c) {
          corrections.push({offset:i,from:c,to:expected});
          result+=text.slice(start,i)+expected;
          start=i+1;
        }
      }
    }
    if (quoted || stack.length || !corrections.length) throw error;
    return parseUniqueJson(result+text.slice(start));
  }
}
