export default function createFunctionalInputWorker() {
  return new Worker(new URL('./functionalInputWorker.js', import.meta.url));
}
