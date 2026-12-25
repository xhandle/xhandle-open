try {
  require("@testing-library/jest-dom");
} catch {
  // The app does not currently declare jest-dom; keep non-DOM tests runnable.
}

// CRA's Jest runtime does not transform package ESM; use the same real icons
// through Lucide's CommonJS distribution in component tests.
jest.mock('lucide-react', () => jest.requireActual('lucide-react/dist/cjs/lucide-react.js'));

jest.mock('./features/design-management/artifacts/createArtifactWorker', () => ({ __esModule: true, default: jest.fn(() => { throw new Error('Provide an artifact worker mock for this DOM test.'); }) }));
jest.mock('./features/design-management/artifacts/createCsciCatalogWorker', () => ({ __esModule: true, default: jest.fn(() => { throw new Error('Provide a CSCI catalog worker mock for this DOM test.'); }) }));

// Browser worker construction is exercised by the disposable Electron diagnostic.
jest.mock("./features/code-architecture-hazard-analysis/createHazardRowsWorker", () => ({__esModule:true,default:()=>{throw new Error("Provide a worker mock for this DOM test.");}}));
jest.mock("./features/code-architecture-hazard-analysis/createHazardCsvImportWorker", () => ({__esModule:true,default:()=>{throw new Error("Provide a CSV worker mock for this DOM test.");}}));
jest.mock("./features/workspace-graph/createWorkspaceGraphWorker", () => ({__esModule:true,default:()=>{throw new Error("Provide a workspace index worker mock for this DOM test.");}}));
jest.mock('./features/workspace-graph/createWorkspaceReadWorker',()=>({__esModule:true,default:()=>{throw new Error('Provide a workspace read worker mock for this DOM test.');}}));

jest.mock('./lib/createHazardStorageWorker', () => ({ __esModule: true, default: jest.fn(() => { throw new Error('Provide a hazard storage worker mock for this DOM test.'); }) }));

// IndexedDB page storage uses the browser's lossless streaming codec. Exercise
// the real codec in jsdom with Node 22's implementation rather than mocking it.
if (!global.CompressionStream) global.CompressionStream = require('stream/web').CompressionStream;
if (!global.DecompressionStream) global.DecompressionStream = require('stream/web').DecompressionStream;
if (!global.TextDecoder) global.TextDecoder = require('util').TextDecoder;
jest.mock('./features/code-architecture-hazard-analysis/createHazardGroupWorker',()=>({__esModule:true,default:jest.fn(()=>{throw new Error('Provide a grouping worker mock for this DOM test.');})}));
jest.mock('./features/code-architecture-context/createFunctionalInputWorker', () => ({__esModule:true,default:jest.fn()}));
