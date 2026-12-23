import {architectureExclusionReason,isExcludedArchitecturePath,architectureRows} from './architectureSourceScope';

test.each(['README.md','docs/setup.MD','intro.mdx','example/basic.py','examples/demo.js','src/generated/client.ts','app.min.js','scripts/diagnostics/check.cjs','scripts/diagnostics/fixtures/sample.js','tools/validation/check.py','benchmarks/speed.py','fixtures/sample.ts','src/item.bench.ts','dist/app.js','build/app.js','output/report.json','reports/summary.html','coverage/lcov.info','packages/example/node_modules/lib/index.js','src/__pycache__/item.pyc','public/app.js.map','./scripts/diagnostics/check.js','scripts\\diagnostics\\check.js'])('excludes development and generated source %s',path=>{
 expect(isExcludedArchitecturePath(path)).toBe(true);
 expect(architectureExclusionReason(path)).toBeTruthy();
});
test.each(['src/diagnostics/health.js','src/build/compiler.ts','src/output/writer.py','src/fixtures/runtime.ts','scripts/build.js','scripts/release.cjs','deploy/config.yaml','Dockerfile','package.json','package-lock.json','.github/workflows/release.yml','src/benchmarkService.js','src/reports/report.ts','public/logo.svg'])('retains potential application and production inputs %s',path=>expect(isExcludedArchitecturePath(path)).toBe(false));
test('hides excluded relationships at both endpoints without changing saved evidence',()=>{
 const keep={fromFile:'src/main.js',toFile:'src/client.js'};
 const rows=[keep,{fromFile:'scripts/diagnostics/probe.js',toFile:'src/main.js'},{fromFile:'src/main.js',toFile:'dist/main.js'},{relationshipEvidence:{fromFile:'fixtures/example.js'}}];
 expect(architectureRows(rows)).toEqual([keep]);expect(rows).toHaveLength(4);
 expect(architectureRows([keep])).toEqual([keep]);
});
