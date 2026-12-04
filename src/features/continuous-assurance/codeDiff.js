import diffSequences from 'diff-sequences';

export const CODE_DIFF_MAX_CHARACTERS = 2 * 1024 * 1024;
export const CODE_DIFF_MAX_LINES = 20000;

const lines = text => text.match(/[^\n]*\n|[^\n]+$/g) || [];
const sourceLine = text => ({text:text.replace(/\r?\n$/, ''), noNewline:!text.endsWith('\n')});

export function buildCodeDiff(before, after) {
  if (before.length + after.length > CODE_DIFF_MAX_CHARACTERS) throw Error('This file exceeds the inline diff size limit. Open the pinned revisions on GitHub to review it.');
  const oldLines = lines(before), newLines = lines(after);
  if (oldLines.length + newLines.length > CODE_DIFF_MAX_LINES) throw Error('This file exceeds the inline diff line limit. Open the pinned revisions on GitHub to review it.');
  const unified = [], split = [];
  let oldIndex = 0, newIndex = 0, added = 0, removed = 0;
  function changes(oldEnd, newEnd) {
    const oldStart = oldIndex, newStart = newIndex;
    while (oldIndex < oldEnd) {
      unified.push({kind:'removed',oldLine:oldIndex + 1,newLine:null,...sourceLine(oldLines[oldIndex++])});
      removed++;
    }
    while (newIndex < newEnd) {
      unified.push({kind:'added',oldLine:null,newLine:newIndex + 1,...sourceLine(newLines[newIndex++])});
      added++;
    }
    const count = Math.max(oldEnd - oldStart, newEnd - newStart);
    for (let index = 0; index < count; index++) {
      const left = oldStart + index, right = newStart + index;
      split.push({kind:'changed',
        before:left < oldEnd ? {line:left + 1,...sourceLine(oldLines[left])} : null,
        after:right < newEnd ? {line:right + 1,...sourceLine(newLines[right])} : null});
    }
  }
  diffSequences(oldLines.length, newLines.length, (left, right) => oldLines[left] === newLines[right],
    (count, oldStart, newStart) => {
      changes(oldStart, newStart);
      for (let index = 0; index < count; index++) {
        const beforeLine = {line:oldIndex + 1,...sourceLine(oldLines[oldIndex++])};
        const afterLine = {line:newIndex + 1,...sourceLine(newLines[newIndex++])};
        unified.push({kind:'context',oldLine:beforeLine.line,newLine:afterLine.line,...sourceLine(newLines[newIndex - 1])});
        split.push({kind:'context',before:beforeLine,after:afterLine});
      }
    });
  changes(oldLines.length, newLines.length);
  return {unified,split,added,removed,identical:before === after,
    lineEndingsChanged:Boolean(before && after && before.includes('\r\n') !== after.includes('\r\n'))};
}

export function codeDiffContext(rows, fullFile) {
  if (fullFile) return rows;
  const intervals = [];
  rows.forEach((row, index) => {
    if (row.kind === 'context') return;
    const start = Math.max(0, index - 3), end = Math.min(rows.length, index + 4);
    const previous = intervals.at(-1);
    if (previous && previous.end >= start) previous.end = end;
    else intervals.push({start,end});
  });
  const visible = [];
  let end = 0;
  for (const interval of intervals) {
    if (interval.start > end) visible.push({kind:'gap',count:interval.start - end});
    visible.push(...rows.slice(interval.start, interval.end));
    end = interval.end;
  }
  if (end < rows.length) visible.push({kind:'gap',count:rows.length - end});
  return visible;
}

export async function loadCodeDiffSources({repo,observation,change,signal,readFile}) {
  const read = async (ref, path) => {
    if (!/^[a-f0-9]{40}$/i.test(ref || '')) throw Error('The original analysis commit is required to show the code diff.');
    const file = await readFile({owner:repo.owner,repo:repo.repo,ref,path,signal,maxBytes:CODE_DIFF_MAX_CHARACTERS,
      token:repo.token || localStorage.getItem('githubToken') || ''});
    if (file.content.length > CODE_DIFF_MAX_CHARACTERS) throw Error('This file exceeds the inline diff size limit. Open the pinned revisions on GitHub to review it.');
    return file.content;
  };
  const [before,after] = await Promise.all([
    change.kind === 'added' ? '' : read(observation.baselineSha, change.previousPath || change.path),
    change.kind === 'deleted' ? '' : read(observation.targetSha, change.path),
  ]);
  return {before,after};
}
