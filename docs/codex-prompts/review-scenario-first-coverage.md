# Review Scenario-first incomplete responses

Work only on xHandle's general response contract, validation and recovery. Use anonymous synthetic fixtures. Keep private project data out of source, logs and tests. Leave the open browser and active drafts alone. Execute this review locally without provider requests.

1. Trace the required arrays from the published schema to the parser, coverage checks and both result panels. Reproduce a multi-scenario response with several empty mandatory arrays. Check how repeated entries affect counts.
2. Align the generation contract and validator. Report every gap together, with precise locations, and distinguish optional empty arrays from unanswered mandatory fields. Preserve the older formats. Never synthesize findings, reinterpret omissions as exclusions, discard records or weaken completion checks.
3. Keep incomplete work separate from saved analyses. Allow local validation and recovery without triggering more generation. Preserve the original response and prior scenarios. Make it clear when continuation would call the provider. Keep corrections bound to the original input scope and visible source IDs.
4. Test the failure and recovery paths, including malformed and truncated data, repeated entries, stale inputs and multiple scenarios. Run a synthetic workflow through the real storage adapter and export path. Report what was verified and any limits.
