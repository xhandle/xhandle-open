# Continuous Assurance regression review and recheck

The [review](review-continuous-assurance-speedup.md) reproduced three issues relative to the intended behavior. Follow-up fixes are in the working tree. No additional regression was confirmed in the second pass.

| Impact and location | Reproduction and finding | Fix and permanent coverage |
| --- | --- | --- |
| Medium, DownstreamReview.jsx, ApprovalPage.confirm | Delay a review save, switch pages and reject the write. The unmounted page lost the error. | Block paging and duplicate submissions during the write, show failure and allow retry. ApprovalPage.test.jsx exercises failure, retry and navigation. |
| Medium, analysisLookahead.js, start | Admit two files, hold context preparation and drop capacity to zero. Both still called the analyzer. This was a gap in the new pressure control. | Recheck after preparation before dispatch. Release skipped slots and keep foreground fallback. analysisLookahead.test.js covers limits zero and one, plus already dispatched work. |
| Medium, incrementalSource.js, scopedProviderContext | With 64 matching chunked surface records, cold IndexedDB reads rose from 67 to 131 because the two projections fetched the same roots. | Share root reads within one batch. The same probe now measured 67 cold and 67 warm. incrementalSource.test.js asserts one root read per matching descriptor per pass on that fixture. |

## Verification

* Ran `CI=true npm test -- --runInBand continuous-assurance code-architecture-storage claudeAdaptiveDispatch scenarioStpaPressure`. All 297 tests in 33 suites passed. Changed source and tests passed ESLint and git diff --check.
* Synthetic probes compared the previous foreground order and candidate choices over 1,000 graphs. The choices matched and both speculative candidates met the previous independence rules. The integration test forces two and three synthetic files to finish in reverse order and checks ordered publication and the final revision.
* Temporary differential storage probes compared mixed inline and chunked evidence, historical rows, changed roots, concurrent readers, renamed paths and a full endpoint cache against the prior implementation. The returned contexts matched. Temporary probes were removed.
* Existing tests exercise interrupted work, moved targets and concurrent edits. No live provider, preview restart, packaged application or real project benchmark was used. Pressure checks govern new file dispatch and do not cancel requests in progress. The approval test covers page navigation within the review, not closing the application during a write.
