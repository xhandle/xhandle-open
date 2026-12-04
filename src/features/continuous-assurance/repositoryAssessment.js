import {compareSourcePaths, listGitHubSnapshot, resolveGitHubRevision} from '../code-architecture-context/codeSourceAcquisition';

function indexInventory(entries) {
  const index = new Map();
  for (const entry of entries) {
    if (!entry.path || !entry.sha || index.has(entry.path)) {
      throw new Error('Source inventory contains missing evidence or duplicate paths.');
    }
    index.set(entry.path, entry);
  }
  return index;
}

// Identical blobs may legitimately appear under several paths. Preserve separate
// additions and deletions unless both sides identify a unique relocation.
export function compareInventories(before, after, {includeEntryEvidence=false}={}) {
  const original = indexInventory(before);
  const current = indexInventory(after);
  const added = new Map();
  const removed = new Map();
  const changes = [];
  const signature = file => JSON.stringify([file.sha, file.mode, file.entryKind]);
  function collect(map, file) {
    const key = signature(file);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(file.path);
  }
  for (const file of original.values()) {
    const next = current.get(file.path);
    if (!next) collect(removed, file);
    else if (signature(file) !== signature(next)) changes.push({kind:'modified', path:file.path});
  }
  for (const file of current.values()) {
    if (!original.has(file.path)) collect(added, file);
  }
  for (const [key, paths] of removed) {
    const destinations = added.get(key);
    if (paths.length === 1 && destinations?.length === 1) {
      changes.push({kind:'renamed', previousPath:paths[0], path:destinations[0]});
      added.delete(key);
    } else {
      for (const path of paths) changes.push({kind:'deleted', path});
    }
  }
  for (const paths of added.values()) {
    for (const path of paths) changes.push({kind:'added', path});
  }
  return changes.sort((a,b) => compareSourcePaths(a.path,b.path)).map(change=>{
    if(!includeEntryEvidence)return change;
    const before=original.get(change.previousPath || change.path),after=current.get(change.path);
    return {...change,...(before?.mode?{beforeMode:before.mode,beforeEntryKind:before.entryKind}:{}),...(after?.mode?{afterMode:after.mode,afterEntryKind:after.entryKind}:{})};
  });
}

// Reading both complete pinned trees also handles non-linear histories.
// The caller owns publication. Failed reads cannot advance a baseline.
export async function assessRepository({owner, repo, branch, baselineSha, lastObservedSha, token, signal, savedFiles}) {
  const targetSha = await resolveGitHubRevision(owner, repo, token, branch, signal);
  const inventories = new Map();
  async function inventory(sha) {
    if (!inventories.has(sha)) {
      inventories.set(sha, await listGitHubSnapshot(owner, repo, token, sha, signal));
    }
    return inventories.get(sha);
  }
  async function delta(sha) {
    if (!sha) return null;
    if (sha === targetSha) return [];
    return compareInventories(await inventory(sha), await inventory(targetSha),{includeEntryEvidence:true});
  }
  let outstanding = await delta(baselineSha);
  let coverage=null;
  if(!baselineSha && savedFiles?.length){
    const known=savedFiles.filter(file=>file.path && /^[0-9a-f]{40}$/i.test(file.blobSha));
    if(known.length){
      const current=indexInventory(await inventory(targetSha));
      outstanding=[];
      for(const file of known){
        const head=current.get(file.path);
        if(!head || head.sha!==file.blobSha)outstanding.push({kind:head?'modified':'deleted',path:file.path});
      }
      coverage={kind:'saved-fingerprints',verifiedFiles:known.length,savedFiles:savedFiles.length};
    }
  }
  const sinceLastCheck = lastObservedSha === baselineSha ? outstanding : await delta(lastObservedSha);
  return {targetSha, baselineSha, lastObservedSha, outstanding, sinceLastCheck,coverage};
}
