# Fix nested STPA finding recovery

Review the scenario-first STPA implementation in src/features/code-architecture-hazard-analysis. Follow AGENTS.md, preserve unrelated edits and use synthetic fixtures with mocked provider calls. Leave live analyses, the preview profile and release feeds untouched.

Reproduce a SHORT finding with a missing or incorrectly typed hazardNumbers field. Trace compact expansion, local validation, error classification, regeneration and checkpoint reuse. Write failing tests before changing the implementation.

* Route finding validation failures at the object, field and array-element levels across all seven guides and multiple actions. Keep dedicated citation, shared-reference and causal-link handling. Include compact and expanded forms.
* Require a nonempty array of positive integers referring to declared hazards for numbered findings. Give the model concise fixed instructions that match the active schema. Never interpolate rejected content or guess, coerce or silently drop references.
* Preserve strict validation, the first-pass prompt and checkpoint identity, existing request and retry limits, cancellation and reuse of validated siblings. A failed retry must leave the last valid analysis intact and allow recovery.
* Test missing, null, scalar, empty, fractional, nonpositive, string and undeclared references. Verify the targeted retry, failure after exhaustion and recovery on resume. Include non-hazard fields and valid controls. Run the focused and related regression suites and check the production build.

Report what failed before the patch, what changed, test results and anything unverified. Do not assume the original provider response or retry history can be inferred from a validation path alone.
