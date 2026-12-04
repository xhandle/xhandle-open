import {compareInventories,assessRepository} from './repositoryAssessment';
import {listGitHubSnapshot,resolveGitHubRevision} from '../code-architecture-context/codeSourceAcquisition';
jest.mock('../code-architecture-context/codeSourceAcquisition',()=>({
  compareSourcePaths:(a,b)=>a.localeCompare(b), listGitHubSnapshot:jest.fn(),resolveGitHubRevision:jest.fn(),
}));
const file=(path,sha,mode='100644')=>({path,sha,mode,entryKind:'file'});
test('recognizes unique moves, mode changes and ambiguous identical blobs',()=>{
  const before=[file('old','a'),file('a','b'),file('b','b'),file('tool','c')];
  const next=[file('new','a'),file('c','b'),file('tool','c','100755')];
  expect(compareInventories(before,next)).toEqual([{kind:'deleted',path:'a'},{kind:'deleted',path:'b'},{kind:'added',path:'c'},{kind:'renamed',previousPath:'old',path:'new'},{kind:'modified',path:'tool'}]);
  expect(()=>compareInventories([...before,before[0]],next)).toThrow('duplicate');
});
test('a repeated observation preserves historical outstanding drift',async()=>{
  resolveGitHubRevision.mockResolvedValue('head');
  listGitHubSnapshot.mockImplementation(async (owner,repo,token,sha)=>[file('source',sha)]);
  const result=await assessRepository({baselineSha:'base',lastObservedSha:'head'});
  expect(result.outstanding).toEqual([{kind:'modified',path:'source',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'}]);
  expect(result.sinceLastCheck).toEqual([]);
});
test('missing baseline evidence is unknown and inaccessible commits fail the check',async()=>{
  resolveGitHubRevision.mockResolvedValue('head');
  expect((await assessRepository({})).outstanding).toBeNull();
  listGitHubSnapshot.mockRejectedValue(Error('Revision unavailable'));
  await expect(assessRepository({baselineSha:'lost'})).rejects.toThrow('Revision unavailable');
});

test('a partial saved manifest identifies only demonstrable drift',async()=>{
 resolveGitHubRevision.mockResolvedValue('head');
 const same='a'.repeat(40),prior='b'.repeat(40);
 listGitHubSnapshot.mockResolvedValue([file('unchanged',same),file('touched',same),file('untracked',same)]);
 const result=await assessRepository({savedFiles:[
   {path:'unchanged',blobSha:same},{path:'touched',blobSha:prior},{path:'removed',blobSha:prior},{path:'unknown'}]});
 expect(result.coverage).toEqual({kind:'saved-fingerprints',verifiedFiles:3,savedFiles:4});
 expect(result.outstanding).toEqual([{kind:'modified',path:'touched'},{kind:'deleted',path:'removed'}]);
});
