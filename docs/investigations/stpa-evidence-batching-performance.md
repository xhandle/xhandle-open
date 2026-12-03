# Code-based STPA latency review

## Findings

The active runner calls `generateFastHazards` with practical completion semantics.
Generation already has four workers, bounded output batches and reusable assessment
checkpoints. The legacy reviewed pipeline is not the primary optimization target.

`screenFastApplicability` previously processed evidence-requesting interfaces
sequentially after compact screening. Four phrases on each of 48 distinct interfaces
could therefore require 48 sequential evidence decisions, even when several
interfaces fit comfortably in the same request. Equal interface labels with different
source evidence must remain distinct; sharing a request does not merge decisions.

Evidence preparation, screening and generation also have stage barriers. A source
behavior summary precedes assessment-cache recovery. Full assessments emit many more
tokens than applicability decisions, and generation output limits prevent arbitrary
batch growth. These costs remain and limit whole-run gains.

## Implemented change

STPA evidence decisions now pack complete interface groups into requests bounded by
48 rows (or the caller's smaller limit), 60,000 UTF-8 bytes and the existing input
admission budget. A group larger than the row limit is split. An individually
oversized group retains the existing evidence extraction path. Every question is
addressed by exact row ID as well as guide phrase, so identical phrases on different
interfaces do not lose their association.

Three workers dispatch evidence batches through the existing request scheduler.
Extraction and screening retain bounded admission. Valid independent results are
checkpointed; malformed/truncated responses repair unresolved IDs, and operational
failures retain their existing priority. Analyst decisions and completion/review
policies are unchanged. HARA/FHA keep serial per-interface evidence decisions.

## Synthetic performance evidence

The new regression exercises the actual screening implementation with deterministic
provider fixtures: 48 interfaces, four guide phrases each, all requesting evidence.
No private source data or live provider calls are used.

| Metric | Previous scheduling | New scheduling |
| --- | ---: | ---: |
| Rows | 192 | 192 |
| Compact screening requests | 4 | 4 |
| Evidence decision requests | 48 | 4 |
| Evidence concurrency | 1 | 3 |
| Modeled screening latency waves | 50 | 4 |

Evidence request count falls 12×. At equal latency per request, the evidence phase
falls from 48 waves to two (24×), and the complete applicability phase falls from
50 waves to four (12.5×). These are scheduling-model results, not measured live
provider speedups. Larger responses may take longer; token-rate limits, extraction,
retries, generation and saving are excluded from this latency model.

If applicability previously consumed 90% of total runtime, a 12.5× improvement to
that stage yields about 5.8× overall. If it consumed half, overall improvement is
about 1.85×. A general 10–20× whole-analysis guarantee is not established.

## Validation and remaining measurement

The final offline STPA harness passed 28 suites / 332 tests, including all eight
new batching regressions. Four additional focused applicability/evidence suites
passed all 70 tests. The batching suite also verifies large-interface byte budgets
and concurrent oversized extraction sharing the decision request ceiling.
Coverage includes mixed decisions, source/question identity, three-request
concurrency, scoped cache reuse, truncation, partial failure recovery, cancellation,
oversized extraction and HARA/FHA compatibility. ESLint and whitespace checks pass.

Synthetic provider fixtures verify orchestration and preservation of supplied
content; they do not establish live-model semantic quality parity. Compare existing
`hazard-analysis-batch` timings and request/token counts on representative authorized
runs before claiming whole-run improvement. In particular, measure the fraction
spent in evidence screening versus full generation, and compare decision accuracy
and repair rates for grouped prompts. If generation dominates, further gains need
measured output-budget tuning, dependency-aware reuse or overlapping independent
stages, each with separate quality and recovery validation.
