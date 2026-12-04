/* global globalThis */
import { retryAfterMilliseconds, retryAnalysisOperation } from './functionalAnalysisResponse';
import { githubRateLimitedRequest } from './githubRateLimit';
// Acquisition has no UI/storage side effects. All reads stay on one resolved revision.
export const compareSourcePaths = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const enc = value => encodeURIComponent(value);
const base = (owner, repo) => `https://api.github.com/repos/${enc(owner)}/${enc(repo)}`;
const headers = token => ({ Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) });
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
export async function fetchGitHubJson(url, token, signal, onProgress) {
  return githubRateLimitedRequest(url, { headers: headers(token), signal }, { onProgress, read: async response => {
    if (!response.ok) throw Object.assign(new Error(`GitHub source request failed (${response.status}). The selected revision was not changed.`), {status:response.status,retryable:[408,500,502,503,504].includes(response.status),retryAfterMs:retryAfterMilliseconds(response.headers?.get?.('Retry-After'))});
    return response.json();
  } });
}
export async function resolveGitHubRevision(owner, repo, token, ref, signal, onProgress) {
  const result = await fetchGitHubJson(`${base(owner, repo)}/commits/${enc(ref)}`, token, signal, onProgress);
  if (!/^[a-f0-9]{40}$/i.test(result?.sha || '')) throw new Error('GitHub did not resolve an immutable commit. Previous results were preserved.');
  return result.sha;
}
export async function listGitHubSnapshot(owner, repo, token, revision, signal, onProgress) {
  if (!/^[a-f0-9]{40}$/i.test(revision || '')) throw new Error('An immutable GitHub commit is required.');
  const tree = sha => retryAnalysisOperation(requestSignal => fetchGitHubJson(`${base(owner, repo)}/git/trees/${enc(sha)}`, token, requestSignal, onProgress), {signal,requestHandlesDeadline:true});
  const result = await retryAnalysisOperation(requestSignal => fetchGitHubJson(`${base(owner, repo)}/git/trees/${enc(revision)}?recursive=1`, token, requestSignal, onProgress), {signal,requestHandlesDeadline:true});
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
export async function readGitHubSnapshotFile({ owner, repo, token, ref, sha, path, signal, onProgress, maxBytes=Infinity }) {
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
  candidates.push(async () => {
    const result = await fileJson(`${base(owner, repo)}/contents/${encodedPath}?ref=${enc(ref)}`);
    return decode(result);
  });
  // Public raw fallback is pinned to the same commit; never send credentials to another host.
  candidates.push(async () => {
    return githubRateLimitedRequest(`https://raw.githubusercontent.com/${enc(owner)}/${enc(repo)}/${enc(ref)}/${encodedPath}`, { signal }, { onProgress, read: async response => {
      if (!response.ok) throw Object.assign(new Error(`GitHub raw source unavailable (${response.status}).`), {retryable:[408,500,502,503,504].includes(response.status),retryAfterMs:retryAfterMilliseconds(response.headers?.get?.('Retry-After'))});
      return boundedResponseBytes(response,maxBytes);
    } });
  });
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
