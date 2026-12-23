import {isMarkdown} from './sourceLanguages';
import {filterFunctionalModelRows} from './functionalModel';
// Git history and recovery snapshots retain the original source paths.
// Exclude test sources on both ends of a relationship, including legacy rows.
export function isTestSourcePath(path) {
  const normalized=String(path || '').replace(/\\/g,'/');
  return /(?:^|\/)(?:setupTests|jest\.setup|vitest\.setup|jest\.config|vitest\.config)\.[cm]?[jt]sx?$/i.test(normalized) ||
    /(^|\/)(tests?|__tests__|specs?)\//i.test(normalized) ||
    /(?:^|\/)(?:test_[^/]+|[^/]+_test)\.[a-z0-9]+$/i.test(normalized) ||
    /\.(?:test|spec)\.[a-z0-9]+$/i.test(normalized) ||
    /(?:^|\/)(?:conftest\.py|(?:test|spec)\.[cm]?[jt]sx?|[^/]*(?:Tests?|Specs?)\.(?:java|kt|scala|cs|swift))$/.test(normalized);
}

// Deliberately narrow conventions: production code named diagnostics, build,
// output, or fixtures under src/ remains eligible. Do not exclude all scripts,
// configuration or assets by extension.
export function architectureExclusionReason(path) {
  const value=String(path || '').replace(/\\/g,'/').replace(/^\.\//,'');
  if(isMarkdown(value))return 'markdown';
  if(/(?:^|\/)(?:examples?|__examples__|samples?|demos?)(?:\/|$)/i.test(value))return 'example';
  if(/(?:^|\/)(?:generated|__generated__|\.venv|venv|vendor|third_party|thirdparty)\/|\.(?:generated|min)\.[cm]?[jt]sx?$|_pb2(?:_grpc)?\.py$|\.pb\.(?:h|cc)$/i.test(value))return 'generated-or-vendored';
  if(isTestSourcePath(value))return 'test-source';
  if(/^(?:scripts|tools)\/(?:diagnostics|validation|benchmarks?|fixtures)(?:\/|$)/i.test(value) ||
    /^(?:benchmarks?|__fixtures__|fixtures)(?:\/|$)/i.test(value) ||
    /\.(?:bench|benchmark)\.[cm]?[jt]sx?$/i.test(value))return 'development-only';
  if(/(?:^|\/)(?:node_modules|__pycache__|\.cache|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.next|\.nuxt)(?:\/|$)/i.test(value))return 'cache-or-dependency-output';
  if(/^(?:build|dist|out|output|coverage|test-results|playwright-report|reports)(?:\/|$)/i.test(value) ||
    /(?:^|\/)(?:coverage|test-results|playwright-report)(?:\/|$)/i.test(value) ||
    /\.(?:pyc|pyo|tsbuildinfo)$/i.test(value) || /\.(?:js|css)\.map$/i.test(value))return 'generated-output';
  return null;
}

export const isExcludedArchitecturePath = path => architectureExclusionReason(path) !== null;

export function isTestRelationship(row) {
  return isTestSourcePath(row?.fromFile) || isTestSourcePath(row?.toFile) ||
    isTestSourcePath(row?.grounding?.currentFile) || isTestSourcePath(row?.relationshipEvidence?.fromFile) ||
    isTestSourcePath(row?.relationshipEvidence?.toFile);
}

export function isExcludedArchitectureRelationship(row) {
  return isExcludedArchitecturePath(row?.fromFile) || isExcludedArchitecturePath(row?.toFile) ||
    isExcludedArchitecturePath(row?.grounding?.currentFile) || isExcludedArchitecturePath(row?.relationshipEvidence?.fromFile) ||
    isExcludedArchitecturePath(row?.relationshipEvidence?.toFile);
}

export function architectureRows(rows) {
  if(!Array.isArray(rows))return [];
  return rows.some(isExcludedArchitectureRelationship) ? filterFunctionalModelRows(rows,row=>!isExcludedArchitectureRelationship(row)) : rows;
}
