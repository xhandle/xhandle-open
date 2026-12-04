/* global globalThis */
import { retryAfterMilliseconds, retryAnalysisOperation } from './functionalAnalysisResponse';
import { githubRateLimitedRequest } from './githubRateLimit';
// Acquisition has no UI/storage side effects. All reads stay on one resolved revision.
export const compareSourcePaths = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const enc = value => encodeURIComponent(value);
const base = (owner, repo) => `https://api.github.com/repos/${enc(owner)}/${enc(repo)}`;
const headers = token => ({ Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) });
// Keep only small branch-head responses; source inventories and file bodies are
// never retained here. Credentials stay in memory and are never persisted.
const heads = new Map();
const rawMisses = new Map();
export async function digestBytes(bytes, algorithm = 'SHA-256') {
  const hash = await globalThis.crypto.subtle.digest(algorithm, bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}
export const digestText = text => digestBytes(new TextEncoder().encode(text));
export async function gitBlobDigest(bytes) {
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const blob = new Uint8Array(header.length + bytes.length);
  blob.set(header); blob.set(bytes, header.length);
  return digestBytes(blob, 'SHA-1');
}
export async function fetchGitHubJson(url, token, signal, onProgress, {background=false, conditional=false}={}) {
  const key=JSON.stringify([url,token || '']),cached=conditional?heads.get(key):null;
  return githubRateLimitedRequest(url, { headers: {...headers(token),...(cached?{'If-None-Match':cached.etag}:{})}, signal }, { onProgress, background, read: async response => {
    if(response.status===304 && cached)return cached.value;
    if (!response.ok) throw Object.assign(new Error(`GitHub source request failed (${response.status}). The selected revision was not changed.`), {status:response.status,retryable:[408,500,502,503,504].includes(response.status),retryAfterMs:retryAfterMilliseconds(response.headers?.get?.('Retry-After'))});
    const value=await response.json(),etag=response.headers?.get?.('etag');
    if(conditional && etag){
      // Only retain the field used by revision resolution, never commit prose.
      heads.delete(key);heads.set(key,{etag,value:{sha:value.sha}});
      while(heads.size>32)heads.delete(heads.keys().next().value);
    }
    return value;
  } });
}
export async function resolveGitHubRevision(owner, repo, token, ref, signal, onProgress, options={}) {
  const result = await fetchGitHubJson(`${base(owner, repo)}/commits/${enc(ref)}`, token, signal, onProgress, {...options,conditional:true});
  if (!/^[a-f0-9]{40}$/i.test(result?.sha || '')) throw new Error('GitHub did not resolve an immutable commit. Previous results were preserved.');
  return result.sha;
}
export async function listGitHubSnapshot(owner, repo, token, revision, signal, onProgress, options) {
  if (!/^[a-f0-9]{40}$/i.test(revision || '')) throw new Error('An immutable GitHub commit is required.');
  const tree = sha => retryAnalysisOperation(requestSignal => fetchGitHubJson(`${base(owner, repo)}/git/trees/${enc(sha)}`, token, requestSignal, onProgress, options), {signal,requestHandlesDeadline:true});
  const result = await retryAnalysisOperation(requestSignal => fetchGitHubJson(`${base(owner, repo)}/git/trees/${enc(revision)}?recursive=1`, token, requestSignal, onProgress, options), {signal,requestHandlesDeadline:true});
  if (!Array.isArray(result.tree)) throw new Error('GitHub returned an invalid file inventory.');
  let entries = result.tree;
  if (result.truncated) {
    entries = [];
    const pending = [{sha:revision, prefix:'', ancestors:[]}];
    for (let index=0; index<pending.length; index++) {
      if (signal?.aborted) throw new DOMException('Source acquisition cancelled.', 'AbortError');
      const item=pending[index];
      const subtree=await tree(item.sha);
      if (subtree.truncated || !Array.isArray(subtree.tree)) throw new Error('GitHub returned an incomplete file tree for a subtree. Saved progress was preserved.');
      for (const entry of subtree.tree) {
        if (!entry.path || entry.path.split('/').some(part=>!part || part==='..' || part==='.')) throw new Error('Invalid GitHub source path.');
        const path=item.prefix+entry.path;
        if (entry.type==='tree') {
          if (!/^[a-f0-9]{40}$/i.test(entry.sha || '') || item.ancestors.includes(entry.sha)) throw new Error('Invalid GitHub subtree identity.');
          pending.push({sha:entry.sha,prefix:`${path}/`,ancestors:[...item.ancestors,item.sha]});
        } else entries.push({...entry,path});
      }
    }
  }
  return entries.filter(entry => entry.type === 'blob' || entry.type === 'commit').map(entry => ({
    path: entry.path, name: entry.path.split('/').pop(), sha: entry.sha, size: entry.size || 0,
    entryKind: entry.mode === '120000' ? 'symlink' : entry.type === 'commit' ? 'submodule' : 'file', mode: entry.mode,
  })).sort((a,b)=>compareSourcePaths(a.path,b.path));
}

function base64Bytes(value) {
  const binary = atob(value.replace(/\s/g, ''));
  return Uint8Array.from(binary, ch => ch.charCodeAt(0));
}
function sourceTooLarge(){return Object.assign(new Error('The file exceeds the requested inline read limit. Open the pinned revision to review it.'),{code:'SOURCE_FILE_TOO_LARGE'});}
async function boundedResponseBytes(response,maxBytes){
  if(Number(response.headers?.get?.('content-length'))>maxBytes){await response.body?.cancel?.();throw sourceTooLarge();}
  if(!Number.isFinite(maxBytes)||!response.body?.getReader){
    const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length>maxBytes)throw sourceTooLarge();return bytes;
  }
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>maxBytes){await reader.cancel();throw sourceTooLarge();}chunks.push(value);}
  }finally{reader.releaseLock?.();}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}
export async function readGitHubSnapshotFile({ owner, repo, token, ref, sha, path, signal, onProgress, maxBytes=Infinity, preferRaw=true }) {
  if (!/^[a-f0-9]{40}$/i.test(ref || '')) throw new Error('An immutable GitHub commit is required to read source.');
  const fileJson=url=>!Number.isFinite(maxBytes)?fetchGitHubJson(url,token,signal,onProgress):githubRateLimitedRequest(url,{headers:headers(token),signal},{onProgress,read:async response=>{
    if(!response.ok)throw Object.assign(new Error(`GitHub source request failed (${response.status}). The selected revision was not changed.`),{status:response.status,retryable:[408,500,502,503,504].includes(response.status)});
    if(!response.arrayBuffer&&!response.body?.getReader)return response.json();
    const bytes=await boundedResponseBytes(response,maxBytes*2+8192);
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  }});
  const decode=result=>{
    if(result.size>maxBytes)throw sourceTooLarge();
    if(result.encoding!=='base64'||typeof result.content!=='string')throw new Error('GitHub file content unavailable.');
    const bytes=base64Bytes(result.content);if(bytes.length>maxBytes)throw sourceTooLarge();return bytes;
  };
  const candidates = [];
  if (sha) candidates.push(async () => {
    const result = await fileJson(`${base(owner, repo)}/git/blobs/${enc(sha)}`);
    return decode(result);
  });
  const encodedPath = path.split('/').map(enc).join('/');
  const rawKey=JSON.stringify([owner,repo]);
  candidates.push(async () => {
    const result = await fileJson(`${base(owner, repo)}/contents/${encodedPath}?ref=${enc(ref)}`);
    return decode(result);
  });
  // Public raw fallback is pinned to the same commit; never send credentials to another host.
  const raw = async () => {
    return githubRateLimitedRequest(`https://raw.githubusercontent.com/${enc(owner)}/${enc(repo)}/${enc(ref)}/${encodedPath}`, { signal }, { onProgress, read: async response => {
      if (!response.ok) {
        if(response.status===404){
          // A private repository should not pay for a public probe per file.
          // Expire this hint and retain raw as a last fallback in case access changes.
          rawMisses.delete(rawKey);rawMisses.set(rawKey,Date.now()+15*60000);
          while(rawMisses.size>32)rawMisses.delete(rawMisses.keys().next().value);
        }
        throw Object.assign(new Error(`GitHub raw source unavailable (${response.status}).`), {retryable:[408,500,502,503,504].includes(response.status),retryAfterMs:retryAfterMilliseconds(response.headers?.get?.('Retry-After'))});
      }
      rawMisses.delete(rawKey);
      return boundedResponseBytes(response,maxBytes);
    } });
  };
  // Public immutable content does not need a REST request per file. Private
  // content still falls back to authenticated blob/Contents reads, pinned and
  // hash checked identically. Never forward a credential to the raw host.
  if(preferRaw && !(rawMisses.get(rawKey)>Date.now()))candidates.unshift(raw);else candidates.push(raw);
  let lastError;
  for (const read of candidates) {
    if (signal?.aborted) throw new Error('Source read cancelled.');
    try {
      const bytes = await read();
      if (sha && await gitBlobDigest(bytes) !== sha) throw new Error('Source content does not match the pinned GitHub inventory.');
      const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (content.includes('\0')) throw new Error('Binary source content is unsupported.');
      return { ok: true, content, contentDigest: await digestBytes(bytes), textDigest: await digestText(content), size: bytes.length, decoding: 'utf8-fatal-v1' };
    } catch (error) {
      if (signal?.aborted || error.name === 'AbortError' || error.code === 'GITHUB_RATE_LIMIT' || error.code==='SOURCE_FILE_TOO_LARGE') throw error;
      lastError = error;
    }
  }
  throw lastError || new Error(`Unable to read pinned source ${path}.`);
}
