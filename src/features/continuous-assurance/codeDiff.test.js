import {buildCodeDiff, codeDiffContext, loadCodeDiffSources, CODE_DIFF_MAX_CHARACTERS, CODE_DIFF_MAX_LINES} from './codeDiff';

test('line comparison preserves repeated lines, exact positions and both changed versions', () => {
  const diff = buildCodeDiff('start\nrepeat\nold\nrepeat\nend\n', 'start\nrepeat\nnew\nrepeat\nend\n');
  expect(diff.added).toBe(1); expect(diff.removed).toBe(1);
  expect(diff.unified.filter(row => row.kind === 'removed')).toEqual([
    {kind:'removed',oldLine:3,newLine:null,text:'old',noNewline:false},
  ]);
  expect(diff.unified.filter(row => row.kind === 'added')[0]).toMatchObject({newLine:3,text:'new'});
  expect(diff.split.find(row => row.kind === 'changed')).toMatchObject({before:{line:3,text:'old'},after:{line:3,text:'new'}});
});

test('added, removed and identical files, final newlines and CRLF changes remain visible', () => {
  expect(buildCodeDiff('', 'new\n').split[0]).toMatchObject({before:null,after:{text:'new'}});
  expect(buildCodeDiff('old\n', '').split[0]).toMatchObject({before:{text:'old'},after:null});
  expect(buildCodeDiff('same\n','same\n').identical).toBe(true);
  const newline = buildCodeDiff('last', 'last\n');
  expect(newline.unified[0]).toMatchObject({kind:'removed',noNewline:true});
  expect(newline.unified[1]).toMatchObject({kind:'added',noNewline:false});
  expect(buildCodeDiff('same\r\n', 'same\n')).toMatchObject({added:1,removed:1,lineEndingsChanged:true});
});

test('unchanged sections collapse without losing full-file access and oversized comparisons are rejected', () => {
  const before = Array.from({length:1000}, (_, index) => 'line ' + index + '\n').join('');
  const diff = buildCodeDiff(before,before.replace('line 500\n','replacement\n'));
  expect(codeDiffContext(diff.split,false).filter(row => row.kind !== 'gap')).toHaveLength(7);
  expect(codeDiffContext(diff.split,false).filter(row => row.kind === 'gap')).toHaveLength(2);
  expect(codeDiffContext(diff.split,true)).toHaveLength(1000);
  expect(() => buildCodeDiff('x'.repeat(CODE_DIFF_MAX_CHARACTERS + 1),'')).toThrow('size limit');
  expect(() => buildCodeDiff('\n'.repeat(CODE_DIFF_MAX_LINES + 1),'')).toThrow('line limit');
});

test.each([
  ['added',null,'new.py',1],
  ['deleted','new.py',null,1],
  ['renamed','old.py','new.py',2],
  ['modified','new.py','new.py',2],
])('reads only the pinned revisions for %s files', async (kind,beforePath,afterPath,count) => {
  const readFile = jest.fn(async ({ref,path}) => ({content:ref + ':' + path}));
  const observation = {baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40)};
  await loadCodeDiffSources({repo:{owner:'example',repo:'control'},observation,
    change:{kind,path:'new.py',previousPath:kind === 'renamed' ? 'old.py' : undefined},readFile});
  expect(readFile).toHaveBeenCalledTimes(count);
  if (beforePath) expect(readFile).toHaveBeenCalledWith(expect.objectContaining({ref:observation.baselineSha,path:beforePath}));
  if (afterPath) expect(readFile).toHaveBeenCalledWith(expect.objectContaining({ref:observation.targetSha,path:afterPath}));
});
