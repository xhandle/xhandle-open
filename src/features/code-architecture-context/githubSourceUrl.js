import {isLocalCodeSource} from './codeSourceIdentity';

const validRepoSegment = value => typeof value === 'string' && /^[\w.-]+$/.test(value) && !/^\.{1,2}$/.test(value);
const sourceLine = value => /^[1-9]\d*$/.test(String(value ?? ''));
const encodePath = path => path.split('/').map(encodeURIComponent).join('/');

export function buildGitHubSourceUrl({owner, repo, path, branch, commitSha, startLine, endLine}) {
  if (!validRepoSegment(owner) || !validRepoSegment(repo) || typeof path !== 'string' ||
      path.split('/').some(part => !part || part === '.' || part === '..')) return '';
  const ref = commitSha || branch || 'HEAD';
  const start = sourceLine(startLine) ? `#L${startLine}` : '';
  const end = start && sourceLine(endLine) && Number(endLine) > Number(startLine) ? `-L${endLine}` : '';
  return `https://github.com/${owner}/${repo}/blob/${encodeURIComponent(ref)}/${encodePath(path)}${start}${end}`;
}

function githubUrl(value) {
  try {
    const url = new URL(value);
    if (url.origin === 'https://github.com' && !url.username && !url.password) return url;
  } catch {
    return null;
  }
  return null;
}

export function resolveGitHubSourceUrl(source, repository) {
  if (isLocalCodeSource(source)) return '';
  const saved = githubUrl(source.sourceUrl);
  if (saved && /^\/[^/]+\/[^/]+\/blob\/[^/]+\/.+/.test(saved.pathname)) return saved.href;
  if (!source.owner && !source.repo && isLocalCodeSource(repository)) return '';
  const repoPath = githubUrl(repository?.repoUrl)?.pathname.split('/').filter(Boolean);
  const owner = repository?.owner || repoPath?.[0];
  const repo = repository?.repo || repoPath?.[1]?.replace(/\.git$/, '');
  const sameRepository = (!source.owner || String(source.owner).toLowerCase() === String(owner ?? '').toLowerCase()) &&
    (!source.repo || String(source.repo).toLowerCase() === String(repo ?? '').toLowerCase());
  const snapshotCommit = source.sourceType === 'github' && /^[a-f0-9]{40}$/i.test(source.snapshotId || '') ? source.snapshotId : '';
  return buildGitHubSourceUrl({
    owner: source.owner || (sameRepository ? owner : undefined),
    repo: source.repo || (sameRepository ? repo : undefined),
    path: source.filePath,
    commitSha: source.commitSha || snapshotCommit || (!source.branch && sameRepository ? repository?.commitSha : ''),
    branch: source.branch || (sameRepository ? repository?.branch : ''),
    startLine: source.startLine,
    endLine: source.endLine,
  });
}
