export default function createCodeDiffWorker() {
  return new Worker(new URL('./codeDiffWorker.js', import.meta.url));
}
