# Fix saved CSCI scope loading at scale

Work in the public shared-source repository and preserve unrelated edits. Use only anonymous synthetic fixtures. Follow AGENTS.md. Do not publish an update or put desktop signing/release artifacts here.

Problem: CSCI discovery has been separated from full preparation, but applying one scope still validates and projects the entire Functional catalog. The synthetic 640-CSCI / 128,000-interaction benchmark exceeds its 120-second selected-scope deadline.

Implement a revision-addressed lightweight membership index from saved metadata. Preserve global Functional grouping, ordinals, source indices, cross-CSCI boundaries, imported snapshots, and internal supporting evidence. Discover CSCIs without hydrating evidence. On selection, hydrate and validate only selected interactions and their supporting implementation rows, then project those groups. Cache prepared groups against the immutable source revision. Never reuse caches across edits, restore, imports, or different sources. Keep cancellation, concurrent-publication checks, stale-input rejection, and saved-data preservation intact. Do not raise timeout or memory limits to pass.

Add regression tests proving that unrelated evidence is not read during cold selection, supporting rows remain correctly included, stale selected/supporting inputs are rejected, and cached reopening avoids rebuilding unrelated groups. Preserve legacy storage compatibility and bounded UI pagination.

Run the focused catalog, scope hook, storage, and picker tests. Run `node scripts/diagnostics/run-csci-capacity.cjs` and require all 640 groups, 128,000 source interactions, exact 400 boundary-inclusive selected interactions, unchanged source revision, cold discovery below 60 seconds, cached discovery below 5 seconds, and selected preparation below 120 seconds. Record actual timings and harness limitations in the repository validation report. Validate shared-source behavior; explicitly distinguish it from destination-OS packaged upgrade validation, which remains required before release.
