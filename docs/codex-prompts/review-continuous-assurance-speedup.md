# Regression review of Continuous Assurance performance changes

Follow AGENTS.md. Review the cumulative implementation of speed-up-continuous-assurance.md against 3e27384, including staged, unstaged and untracked source and tests under src/features/continuous-assurance. Trace callers and shared storage and provider contracts. Keep the review independent of the implementation claims.

* Differentially test foreground scheduling and candidate selection across mixed eligibility, cycles, deep chains, deferred and newly invalidated dependencies. Check the second candidate is independent of both others.
* Force out-of-order completion, cancellation, provider errors, pressure and missing telemetry. Verify bounded concurrency, stale context rejection, checkpoint isolation, progress accuracy and serial publication. Check recovery against the same and a moved target.
* Compare scoped context with the original for mixed inline and chunked evidence, renames, historical rows, changing roots, shared reads and cache saturation. Look for increased cold reads or memory use.
* Exercise downstream approval paging during slow reads and writes, failures, source switches and revision changes. Check for stale UI and lost acknowledgments.
* Run targeted Jest suites, lint changed files and use isolated synthetic probes for uncovered cases. Preserve user edits. Leave production code, profiles, live jobs, preview, remote providers and release state untouched.

Report introduced regressions first, ranked by impact with file and line references, reproduction, expected and observed behavior, recommended fix and regression test. Separate existing issues and unverified risks. Record commands, results and limitations. If no bugs are confirmed, state residual risk.
