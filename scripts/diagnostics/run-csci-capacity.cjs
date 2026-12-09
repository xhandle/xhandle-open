// Synthetic scale validation, separate from the ordinary unit-test run.
process.env.NODE_ENV='test';
process.env.BABEL_ENV='test';
process.env.CI='true';
process.env.XHANDLE_CSCI_SCALE='1';
const path=require('path');
const root=path.resolve(__dirname,'../..');
const scripts=path.dirname(require.resolve('react-scripts/package.json'));
const config=require('react-scripts/scripts/utils/createJestConfig')(relative=>path.join(scripts,relative),root,false);
// Avoid Jest VM proxy overhead in the fingerprint arithmetic benchmark.
config.extraGlobals=['Math'];
config.testEnvironment=require.resolve('jest-environment-jsdom');
require('jest').run(['--config',JSON.stringify(config),'--runInBand','--watch=false',
  'src/features/code-architecture-hazard-analysis/architectureHazardCatalog.scale.test.js']);
