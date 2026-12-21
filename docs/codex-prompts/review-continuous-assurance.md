# Review architecture analysis improvements for Continuous Assurance

Follow AGENTS.md. Compare recent architecture analysis and STPA changes with the automatic Continuous Assurance path. Trace the dashboard, scheduler, provider calls, evidence reuse, persistence and recovery. Identify which optimizations are shared already, which need adaptation and which would risk stale evidence or incorrect publication. Check memory pressure, independent work, retries, large inputs, progress and safety traceability.

Use synthetic tests and a bounded local performance probe. Rank opportunities by evidence, impact and risk. Give source references and acceptance checks. Preserve cancellation, pinned revisions, dependency ordering, manual review and baseline integrity. Report limitations. Produce a review only. Leave runtime code, live jobs, profiles, providers, previews and releases untouched.
