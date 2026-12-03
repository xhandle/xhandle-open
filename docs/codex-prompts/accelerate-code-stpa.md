# Accelerate code-based STPA

Review the actual code-architecture STPA runner and execute the improvements, targeting
10–20× lower latency where measurement supports it. Preserve unrelated edits. Use
only anonymous synthetic fixtures; keep generated output in ignored output/ or /tmp.
Do not commit, publish, release, or make paid provider calls.

Trace evidence preparation, applicability, generation, correction, checkpoints and
publication. Identify serial work, repeated context and avoidable requests. Prefer
lossless batching and bounded concurrency to changing models or removing checks.
Keep exact row identities, independent guide-phrase decisions, original evidence,
analyst overrides, token/input limits, cancellation, failure priority, checkpoint
reuse and existing completion semantics. Preserve HARA/FHA behavior.

Implement source-evidence applicability batching for STPA: pack independent
interfaces into bounded requests with explicitly row-addressed questions, retain
oversized evidence extraction, and share the existing three-request ceiling.
Retain valid independent work when another batch fails; retry only unresolved rows.
Do not treat missing evidence, malformed responses or transport failure as exclusion.

Add synthetic performance and correctness regressions covering mixed decisions,
distinct evidence under equal labels, request bounds, cancellation, partial failures,
truncation, cache reuse and oversized evidence. Compare request counts and simulated
provider-latency waves with the original serial evidence path. Run the offline STPA
harness and relevant regression suites. Report phase-specific speedups separately
from end-to-end speedups; do not claim a live 10–20× gain without live measurements.

Explain remaining bottlenecks and the conditions needed for a larger speedup.

## Execution and acceptance

Inspect the current working-tree implementation first and retain already completed
work. Verify the real pipeline wiring, not just a standalone scheduling helper.
Exercise concurrent oversized evidence extraction alongside decision requests and
assert that their combined peak stays at three. Run:

```sh
node scripts/diagnostics/run-stpa-synthetic.cjs
CI=true npm test -- --watch=false --runInBand --runTestsByPath src/features/code-architecture-hazard-analysis/compactApplicabilityScreen.test.js src/features/code-architecture-hazard-analysis/focusedApplicabilityRecovery.test.js src/features/code-architecture-hazard-analysis/fastHazardApplicability.test.js src/features/code-architecture-hazard-analysis/hazardEvidenceChunking.test.js
```

Lint changed JavaScript, check whitespace, and update the implementation report with
the final test counts and explicit limits of the modeled speedup. Deliver the prompt
and completed local implementation together; leave commits and release unchanged.
