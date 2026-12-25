import { artifactJsonBlob } from './artifactJsonBlob';

test('portable JSON preserves repeated bodies, UTF-16 code units and JSON value semantics', async () => {
  const body = 'x'.repeat(32767) + '🧩' + 'y'.repeat(42000) + '\ud800\n"\\';
  const source = { content: body, related: [undefined, new Date('2020-01-01T00:00:00.000Z')] };
  const portable = { objects: [{ evidence: source }, { evidence: source }], omitted: undefined, number: Infinity };
  const blob = artifactJsonBlob(portable);
  const text = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  expect(blob.type).toBe('application/json');
  expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(portable)));
});
