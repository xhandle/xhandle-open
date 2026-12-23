import { assertSafeRepositoryEvidence, collectRepositoryEvidence, repositoryReviewTargets, applyRepositoryReview } from './repositoryEvidence';
import { projectInputSources } from './engineeringProjectModel';
import { semanticHash } from './artifactModel';

const fn = {filePath:'src/input.py',startLine:1,owner:'example',repo:'reader',sourceType:'github',commitSha:'a'.repeat(40)};
const diagram = {id:'arch',sourceType:'architecture-diagram',workspaceType:'code-architecture',projectId:'p',repoId:'r',
  snapshot:{edges:[{relationships:[{row:{codeEvidence:{sourceFunctions:[fn]}}}]}]}};
const storage = {getItem:key => key === 'githubToken' ? 'private-test' : JSON.stringify([{id:'p',repos:[{id:'r',owner:'example',repo:'reader'}]}])};
const listFiles = (async () => ['src/input.py','README.md','tests/test_input.py','secret.py','../README.md','node_modules/test.py'].map(path => ({path,entryKind:'file',size:80,sha:'b'.repeat(40)})));
const readFile = (async ({path}) => ({content:path === 'README.md' ? 'password = "dummy-test-value"' : 'assert input_valid(sample)'}));
test('pinned files are scoped, shared within a run, and preserved through project source checks', async () => {
  const list = jest.fn(listFiles), read = jest.fn(readFile);
  const options = {list,read,storage,cache:new Map()};
  const {entries} = await collectRepositoryEvidence([diagram],options);
  await collectRepositoryEvidence([diagram],options);
  expect(entries.map(e => e.attributes.File)).toEqual(['tests/test_input.py','src/input.py']);
  expect(read).toHaveBeenCalledTimes(3);
  expect(list).toHaveBeenCalledTimes(1);
  expect(read.mock.calls.every(([args]) => args.ref === fn.commitSha)).toBe(true);
  expect(JSON.stringify(entries)).not.toMatch(/private-test|dummy-test-value/);
  const config = {templateId:'conops'}, base = {hash:'base',entries:[diagram]};
  const {hash,...manifest} = projectInputSources(config,[],base);
  manifest.entries.push(...entries);
  const savedSources = {...manifest,hash:semanticHash(manifest)};
  expect(projectInputSources(config,[],base,{savedSources})).toBe(savedSources);
  entries[0].text = 'edited';
  expect(() => projectInputSources(config,[],base,{savedSources})).toThrow(/Repository evidence changed/);
});
test('repository review requires quoted evidence and leaves safety, manual and conflict rows untouched', () => {
  const row = {id:'g',kind:'gap',key:'g',title:'Input check',text:'Input handling unknown',sourceIds:[]};
  const sections = {s2:[row,{...row,id:'m',manual:true},{...row,id:'s',title:'Safety limit'},{...row,id:'c',title:'Conflicting criteria'}]};
  const targets = repositoryReviewTargets(sections);
  expect(targets).toEqual([row]);
  const sources = {entries:[{id:'file',sourceType:'repository-excerpt',text:'assert input_valid(sample)'}]};
  const resolve = text => applyRepositoryReview(sections,targets,[{key:'limit-0',kind:'narrative',title:'Input check',text,sourceIds:['file']}],sources).s2;
  expect(resolve('The deadline is 5 ms. “assert input_valid(sample)”')[0].text).toBe(row.text);
  expect(resolve('“The sample is always safe”')[0]).toBe(row);
  expect(resolve('Observed assertion “assert input_valid(sample)”')[0]).toMatchObject({kind:'gap',text:row.text,title:row.title,sourceIds:['file']});
});
test('unavailable repository retains original evidence', async () => {
  const scan = await collectRepositoryEvidence([diagram],{storage,list:async () => {throw Error('offline');}});
  expect(scan).toEqual({entries:[],unavailable:1});
});

test.each([
  '{"password":"synthetic-placeholder"}',
  '{"apiKey": "synthetic-placeholder"}',
  "client_secret: |\n  synthetic-placeholder",
  'Authorization: Bearer synthetic-placeholder',
  'endpoint = "https://sample:synthetic-placeholder@example.invalid"',
  '-----BEGIN RSA PRIVATE KEY-----\nsynthetic-placeholder',
  'const authToken = "synthetic-placeholder";',
])('credential-bearing configuration is excluded before line selection (%#)', async content => {
  const scan = await collectRepositoryEvidence([diagram], {storage,
    list:async () => [{path:'configs/sample.json',entryKind:'file',size:160,sha:'b'.repeat(40)}],
    read:async () => ({content:'example documentation\n'.repeat(20) + content})});
  expect(scan.entries).toEqual([]);
  expect(() => assertSafeRepositoryEvidence([{sourceType:'repository-excerpt',text:content}])).toThrow(/credential/);
});

test('an unrelated exact quotation cannot resolve a material evidence gap', () => {
  const row = {id:'g',kind:'gap',title:'Timing limit',text:'Response deadline unknown',sourceIds:[]};
  const sources = {entries:[{id:'file',sourceType:'repository-excerpt',text:'the example starts here'}]};
  const answer = {key:'limit-0',kind:'narrative',text:'The deadline is 5 ms. “the example starts here”',sourceIds:['file']};
  expect(applyRepositoryReview({s1:[row]},[row],[answer],sources).s1[0]).toBe(row);
});
