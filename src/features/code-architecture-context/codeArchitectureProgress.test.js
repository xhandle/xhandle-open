import { codeArchitectureProgress } from './codeArchitectureProgress';

test('completed source files leave room for functional processing and hierarchy', () => {
  expect(codeArchitectureProgress({ phase: 'decomposition', completedFiles: 10, totalFiles: 10 })).toBe(30);
  expect(codeArchitectureProgress({ phase: 'classification' }, 30)).toBe(35);
  expect(codeArchitectureProgress({ phase: 'functional', completed: 100, total: 100 }, 35)).toBe(49);
});

test('hierarchy starts at 50 percent, advances by actual allocations and reserves publication', () => {
  expect(codeArchitectureProgress({ phase: 'hierarchy', completed: 0, total: 522 }, 49)).toBe(50);
  expect(codeArchitectureProgress({ phase: 'hierarchy', completed: 261, total: 522 }, 50)).toBe(72);
  expect(codeArchitectureProgress({ phase: 'hierarchy', completed: 522, total: 522 }, 72)).toBe(95);
  expect(codeArchitectureProgress({ phase: 'publication' }, 95)).toBe(95);
});

test('retries and missing counts never move overall progress backwards or report completion', () => {
  expect(codeArchitectureProgress({ phase: 'recovery', completedFiles: 0, totalFiles: 20 }, 72)).toBe(72);
  expect(codeArchitectureProgress({ phase: 'hierarchy', completed: 0, total: 0 }, 49)).toBe(50);
  expect(codeArchitectureProgress({ phase: 'hierarchy', completed: 1000, total: 522 }, 50)).toBe(95);
  expect(codeArchitectureProgress({}, 120)).toBe(99);
});
