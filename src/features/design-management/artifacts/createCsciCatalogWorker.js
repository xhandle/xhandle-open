export default function createCsciCatalogWorker() {
  return new Worker(new URL('./csciCatalogWorker.js', import.meta.url));
}
