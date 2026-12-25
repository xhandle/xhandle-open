import { listGitHubSnapshot, readGitHubSnapshotFile } from '../../code-architecture-context/codeSourceAcquisition';
import { semanticHash } from './artifactModel';

const safePath = path => typeof path === 'string' && path.length < 300 &&
  path.split('/').every(part => /^[\w.-]+$/.test(part) && !part.startsWith('.')) &&
  !/(secret|credential|password|private.key|node_modules|vendor|lockfile)/i.test(path);
const sourceFile = /\.(py|[jt]sx?|cpp|cc|c|h|hpp|rs|go|java|cs|kt|rb|swift|scala|cu|cuh)$/i;
const doc = /(^|\/)(readme|usage|architecture|inference|evaluation|installation|examples?|testing|configuration)[\w.-]*\.(md|rst|txt)$/i;
const auxiliary = /(^|\/)(tests?|examples?|configs?)\/|(^|\/)(test_|config\.)/i;
// Reject the whole file before taking windows. A value may be on another
// line from its key (YAML blocks, JSON, PEM) or repeated elsewhere.
const credentialField = /(?:pass(?:word|wd|phrase)|api[_.-]?key|access[_.-]?key|auth[_.-]?token|bearer[_.-]?token|refresh[_.-]?token|client[_.-]?secret|secret|credential|authorization|private[_.-]?key|(?:^|[^\w])token)["'\s`]*[:=]/im;
const credentialValue = /-----BEGIN [^-]*PRIVATE KEY-----|gh[pousr]_|github_pat_|AKIA[A-Z0-9]{16}|\bBearer\s+[\w.-]{8,}|:\/\/[^/\s:@]+:[^/\s@]+@|\bsk-[\w-]{16,}/i;

export function containsCredential(text) {
  return credentialField.test(text) || credentialValue.test(text);
}

export function assertSafeRepositoryEvidence(entries) {
  if (entries.some(entry => entry.sourceType === 'repository-excerpt' && containsCredential(entry.text))) {
    throw new Error('A saved repository excerpt contains a possible credential. Generate a fresh update to exclude sensitive files.');
  }
}

function locations(snapshot, matches) {
  const files = new Map(), commits = new Set();
  function* edges() {
    yield* snapshot.edges || [];
    for (const node of snapshot.nodes || []) yield* node.internalRelationships || [];
  }
  for (const edge of edges()) for (const link of edge.relationships || [edge]) {
    for (const fn of link.row?.codeEvidence?.sourceFunctions || []) {
      if (fn.sourceType !== 'github' || !matches(fn) || !/^[a-f0-9]{40}$/i.test(fn.commitSha) || !safePath(fn.filePath) || !sourceFile.test(fn.filePath)) continue;
      commits.add(fn.commitSha);
      if (!files.has(fn.filePath)) files.set(fn.filePath, new Set());
      if (Number.isInteger(fn.startLine)) files.get(fn.filePath).add(fn.startLine);
    }
  }
  return { files, commits };
}

function excerpts(content, starts, path) {
  if (containsCredential(content)) return '';
  const lines = content.split(/\r?\n/), selected = [];
  const windows = new Set([1, ...starts]);
  for (let i = 0; i < lines.length; i++) {
    if (/\b(raise|assert|fallback|requires?|error|supported|default|latency|timeout|limits?|usage|inputs?|outputs?)\b/i.test(lines[i])) windows.add(Math.max(1,i - 2));
  }
  let remaining = doc.test(path) ? 4600 : 3000, end = 0;
  for (const start of windows) {
    if (start < 1 || start > lines.length || (start <= end && start >= end - 8)) continue;
    const chunk = lines.slice(start - 1, start + 8);
    const text = chunk.join('\n');
    if (!text.trim() || text.length > remaining) continue;
    end = start + chunk.length - 1;
    selected.push(`L${start}-${end}\n${text}`);
    remaining -= text.length;
    if (remaining < 100) break;
  }
  return selected.join('\n');
}

// Reads are shared only within the current generation run. Never persist auth.
export async function collectRepositoryEvidence(entries, { signal, cache = new Map(), storage = localStorage,
  list = listGitHubSnapshot, read = readGitHubSnapshotFile, readSnapshot } = {}) {
  const results = [];
  let unavailable = 0;
  const once = (key, fn) => {
    if (!cache.has(key)) cache.set(key, fn());
    return cache.get(key);
  };
  for (const diagram of entries.filter(e => e.sourceType === 'architecture-diagram' && e.workspaceType === 'code-architecture' && (e.snapshot || readSnapshot))) {
    const project = JSON.parse(storage.getItem('xhandle.codeArchitectureProjects') || '[]').find(p => String(p.id) === String(diagram.projectId));
    const linked = project?.repos?.find(r => String(r.id || r.repoId) === String(diagram.repoId));
    if (!linked || (linked.sourceType && linked.sourceType !== 'github')) continue;
    const owner = linked.owner, repo = linked.repo || linked.repoName?.split('/').pop();
    if (![owner,repo].every(v => typeof v === 'string' && /^[\w-][\w.-]*$/.test(v))) continue;
    const snapshot = diagram.snapshot || await readSnapshot(diagram);
    if (!snapshot) continue;
    const {files,commits} = locations(snapshot, fn => fn.owner === owner && fn.repo === repo);
    if (commits.size !== 1) { unavailable++; continue; }
    const [ref] = commits;
    const token = linked.token || storage.getItem('githubToken') || '';
    const key = JSON.stringify([diagram.projectId,diagram.repoId,owner,repo,ref]);
    let inventory;
    try {
      inventory = await once(key, () => list(owner,repo,token,ref,signal));
    } catch (error) {
      if (signal?.aborted) throw error;
      unavailable++;
      continue;
    }
    const candidates = inventory.filter(f => f.entryKind === 'file' && f.size <= 192000 && safePath(f.path));
    const paths = [...new Set([
      ...candidates.filter(f => doc.test(f.path)).slice(0,3).map(f => f.path),
      ...candidates.filter(f => auxiliary.test(f.path) && (sourceFile.test(f.path) || /\.(yaml|toml|json)$/i.test(f.path))).slice(0,3).map(f => f.path),
      ...files.keys(),
    ])].slice(0,18);
    for (const path of paths) {
      if (signal?.aborted) throw new DOMException('Paused','AbortError');
      const file = candidates.find(f => f.path === path);
      if (!file) continue;
      try {
        const data = await once(key + path, () => read({owner,repo,ref,token,path,sha:file.sha,signal,maxBytes:192000}));
        const text = excerpts(data.content, files.get(path) || [], path);
        if (!text) continue;
        const title = `${owner}/${repo}@${ref} · ${path}`;
        const entry = { sourceType:'repository-excerpt', title, text, diagramId:diagram.id, ownerProjects:diagram.ownerProjects,
          attributes:{ Commit:ref, File:path, 'Blob ID':file.sha } };
        results.push({...entry,id:'repository:' + semanticHash(entry)});
      } catch (error) {
        if (signal?.aborted) throw error;
        unavailable++;
        if (error.code === 'GITHUB_RATE_LIMIT') break;
      }
    }
  }
  return { entries:results, unavailable };
}

export function repositoryReviewTargets(sections) {
  return Object.values(sections).flat().filter(row => row.kind === 'gap' && !row.manual && !row.deleted &&
    !row.evidenceIssue && !row.verifies && !row.proposedKind && !row.key?.startsWith('open-') &&
    !/conflict|contradict|safety|hazard|STPA|allocation|ASIL/i.test(row.title + ' ' + row.text)).slice(0,12);
}

export function applyRepositoryReview(sections, targets, answers, sources) {
  const byKey = new Map(targets.map((row,i) => ['limit-' + i,row]));
  const changes = new Map();
  for (const answer of answers) {
    const row = byKey.get(answer.key);
    if (!row || answer.kind !== 'narrative' || !answer.sourceIds?.length || !answer.text.trim()) continue;
    const evidence = answer.sourceIds.map(id => sources.entries.find(e => e.id === id));
    if (!evidence.every(e => e?.sourceType === 'repository-excerpt')) continue;
    const quotes = [...answer.text.matchAll(/“([^”\n]{12,})”/g)].map(m => m[1]);
    // Verbatim provenance establishes where text came from, not entailment.
    // Keep the original issue and never import a generated conclusion.
    const terms = (row.title + ' ' + row.text).toLowerCase().match(/[a-z0-9_]{4,}/g) || [];
    if (!quotes.length || !quotes.every(q => evidence.some(e => e.text.includes(q)) &&
        terms.some(term => q.toLowerCase().includes(term))) ||
        !evidence.every(e => quotes.some(q => e.text.includes(q)))) continue;
    changes.set(row.id,{...row,
      sourceIds:[...new Set([...row.sourceIds,...answer.sourceIds])],
      sourceEvidence:[...new Map([...(row.sourceEvidence || []),...evidence].map(e => [e.id,e])).values()]});
  }
  return Object.fromEntries(Object.entries(sections).map(([id,rows]) => [id,rows.map(row => changes.get(row.id) || row)]));
}
