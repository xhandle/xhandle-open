# Scenario-first STPA

In Code-Based Architecture, open Hazard Analysis, click **Run hazard analysis** to start STPA. The default scope is the entire project. Saved scope and scenario selections are respected. Use **Choose CSCIs** to narrow the scope before starting. All contexts runs a separate assessment for every configured scenario and mode. With no catalog entries the model proposes a scenario for the draft. It leaves the project catalog unchanged.

Each run creates a fresh draft. A scenario that fits in one request uses one generation. Larger scenarios use multiple requests for the same draft. The button starts the selected scope immediately. Requests to the configured provider may incur charges. Activity shows the request plan. Matching interrupted work is reused automatically after validation. Transport retries can still occur. With an active profile, mismatched JSON closing delimiters can be normalized to their matching openers outside quoted strings. The audit retains the original response and lists replacements in `review.delimiterCorrections` with zero-based offsets in the unwrapped JSON. No tokens are added or removed. Invalid or truncated generations stop before saving. Stopping before the save discards the draft.

### How a run works

1. **Profile.** xHandle counts eligibility, lifecycle phases and interface types across the scoped input and eligible rows, then groups eligible relationships by repository, file and caller.
2. **Inspect.** xHandle indexes logical rows from 2, includes the first six eligible examples and groups relationships by caller. The browser includes the full eligible inventory for the chosen scope. The model can inspect relevant callers and supplemental ranges within the same request. When supplied to the runner, caller and file substrings and inclusive record ranges are combined with the samples. No model call is used to select evidence. xHandle first tries the full directory, then a compact directory with sample IDs and without optional detail text, interface and lifecycle fields. If necessary it splits the compact directory by caller, dividing a caller only if it cannot fit alone. It verifies the serialized byte count and checks that every selected relationship occurs exactly once per scenario before generation.
3. **Analyze.** The configured model authors catalogs, control actions and findings together for each request. Each action has seven separate guide phrase decisions, in the same order as the original STPA method. Streaming counts are provisional. Model output is data and is never executed.
4. **Assemble.** xHandle assigns scenario and action IDs, flattens each action's findings into the shared analysis format and checks catalog links, guide coverage and evidence. Each decision needs a rationale. Applicable phrases require at least one finding. Inapplicable phrases require an empty findings array. A software deviation needs evidence. An empty citation array can inherit up to three anchors only with explicit permission. Unsupported boundary interactions need documented assumptions. References must be visible in the generation request. xHandle restores original evidence, checks a 35-column CSV round trip and saves the draft with the traceability audit. There is no separate AI review.

## Organization profile

The method displays the effective organization profile for the next run. An enabled, valid profile and any project override guide each generation unless disabled for that project. The saved result shows the profile used for that run. The generation audit records its identity, a digest of the effective guidance and the checks performed. It does not export the full profile as a separate field. Treat the audit as private because responses can contain project and organization details.

Each action has seven Yes or No decisions with a rationale. Findings generated with a profile include a specific significance classification, its basis and a proposed verification type. The user evaluates every finding. A missing decision blocks publication. No finding is assigned a review status. Historical results without a decision retain their rationale and display **No prior decision**.

Earlier loss descriptions and hazard descriptions for the same operating mode are offered as candidate vocabulary when space permits. Proposed constraints stay local to their evidence. Each part must still declare and link its own catalog. Matching loss descriptions reuse an ID. Matching hazard descriptions, linked canonical losses and constraints reuse an ID. The audit maps local IDs to these run-wide IDs. Review near duplicates, cross-part interactions and differences in scope manually.

A wholly untraced action explicitly marked as a boundary assumption retains that analysis level. When the model explicitly infers an untraced software proposal from a constraint and disclaims implementation evidence, the audit keeps the proposal under `analysis.unverifiedProposals`. These proposed safeguards are outside the scope of the implemented actions. Invalid references, partially supported software actions with missing evidence and ungrounded drafts still block publication.

## Response length and evidence

New v6 requests target about 6,000 visible tokens of compact JSON per part. This is guidance for concise wording, never a cap on findings. The application reserves 48,000 tokens for Claude Opus, Sonnet and Fable 5 series to accommodate reasoning and the response, then plans partitions using the remaining input budget. The audit includes the requested effort when supported, the output ceiling and the actual response character count. A length stop rejects the response before saving.

When a profile is active and compact evidence omits details, spare input space can carry up to 8 KiB of complete relationship details mentioning gates or checks. The audit identifies these supplemental rows in `selection.safeguardDetailIds`. This keyword selection is incomplete. Verify safeguards against the full source.

## Large scenarios

The architecture has no fixed row count cutoff in the request planner. Each part uses the same scenario and full scope profile, with its own evidence, loss and hazard catalogs. For an unspecified scenario the first response supplies the title for subsequent parts. Relationship numbers stay constant across requests. For example, `OS-01-P02-CA-01` belongs to the second part of scenario one. Findings have unique IDs across the entire run. The audit records the exact source IDs for each part. Check for repeated findings and interactions across parts because the model sees only one part at a time.

Activity shows the scenario, part and overall request number. After a provider interruption, use **Validate and continue remaining requests** to reuse earlier responses. Validation still checks those responses locally. If the architecture, scenario or request boundaries have changed, restore the original settings before resuming. No partial result replaces a completed draft.

A single required relationship and the shared instructions and project context must fit in an individual request. If they cannot fit, xHandle identifies the oversized record or shared text before dispatch. Available browser memory, storage, provider limits and output capacity still apply.

## Reading the results

New runs use Scenario-first v6. Under **All line items**, expand **Guide phrase decisions by control action** to see each decision and rationale for the selected scenarios. **Export guide decisions** downloads those rows, including inapplicable phrases.

| Key | Guide phrase |
| --- | --- |
| NP | Not providing the control action causes a hazard |
| P | Providing the control action causes a hazard |
| EARLY | The control action is provided too early |
| LATE | The control action is provided too late |
| ORDER | The control action is provided in the wrong order |
| SHORT | The control action is stopped too soon |
| LONG | The control action is applied too long |

Scenario-first evaluates each modeled control action. A single action may group several software relationships. Seven decisions per action can produce fewer or more than seven findings. A source relationship can remain unassessed.

**All line items** opens by default for saved v4, v5 and v6 Scenario-first results. Each saved finding has its own row with its scenario, guide phrase and cited records. Findings that share a source stay separate. Multiple sources for a finding appear together with individual diagram links. Each uncited eligible record follows as a separate unassessed row. **Unassessed** means that no saved finding in the selection cites that record. It makes no claim about safety significance. **Export matching line items** uses the line-item search and status filter across all pages.

**Findings** shows the original editable report, including findings with no source references. Switching views preserves the saved analysis and makes no model requests.

- **Export generation audit** downloads the original generation data for all scenarios in the run, including selected source IDs, catalogs and the decomposition. Treat it as project data. Later edits to the summary are separate.
- **Export findings CSV** preserves the native summary for xHandle edits and reimport.
- **Export 35-column STPA report** produces a standalone report for engineering review. The final column is **Source Coverage**. Its source record numbers count the header as record 1 in the saved run's Functional Decomposition sheet. Eligibility filtering and Functional model projection can change the numbering relative to the original architecture.
- **Source Coverage** counts distinct eligible relationships cited across all findings in the run. The saved decomposition marks other records unassessed. Guide Phrase Decisions retains decisions even for actions with no applicable findings.

The application checks structure, identifier references and category coverage. Engineers still need to confirm the control structure, source relevance, completeness, hypothesized behavior and acceptance criteria. A source citation establishes a relationship only. It does not establish runtime authority, a defect or a validated safety requirement.

## Correcting rejected responses

New responses omit scenario and action IDs. Keep all seven decision objects. Each contains `applicable` (true or false), `rationale` (text) and `findings` (an array). Earlier saved drafts and tab copies keep their original four grouped phrases, including T for timing and order and D for duration. Start a new run to assess the seven phrases separately. For older flat responses use `OS-01` in `scenario.id`. A descriptive suffix such as `OS-01-DOCK` is accepted and retained in the generation audit. Unique descriptive suffixes on numeric catalog IDs are mapped by exact label to unused numeric IDs and recorded in the audit. Duplicate labels and undeclared references block saving. Report IDs follow the selected context order, starting at `OS-01`.

Use hazard IDs in finding records. Losses are derived from the hazard definitions. For older text responses only, the validator accepts a redundant loss ID only when at least one hazard on the same finding already links to it. An unrelated loss or unknown hazard requires correction.

When validation rejects a response, open **Review and correct model output** in the hazard panel. The panel checks edits locally against the saved evidence selection. It lists missing required entries and counts distinct action and guide combinations separately from the number of findings. Repeat findings in one category cannot fill a gap in another. An incomplete response cannot replace a completed analysis or start a remaining scenario.

**Save incomplete copy in this tab** stores the current edits, original responses, earlier scenarios and evidence selection in session storage for the selected project, repository and scenario selection. Save again after editing. After reloading the same tab, select Scenario-first and the same scope, then choose **Restore for local review**. This action makes no provider requests. A completed recovery clears its tab copy. Changes in the project inputs block continuation. Tab storage can be unavailable or full, and closing the tab can discard the copy.

Without a copy, reloading, switching projects or starting a fresh run can discard the unsaved text. Use **Download unvalidated response** to keep a local text copy of the current scenario before navigating away. The download includes any edits in the editor. Check the flagged records against the source and the displayed format. Legacy text accepts the word `dash` in source fields as equivalent to `-`. Missing software evidence and contradictory duration decisions still block saving. Never fill in missing engineering evidence by guessing.

When a JSON finding cites a relationship outside the selected evidence, the editor lists each affected record, rejected ID and conflicting duration decision. Compare the cited operations under **Inspect selected relationships**. File line numbers and relationship IDs use different numbering systems.

**Apply proposed source edits for review** changes only the editor text. For a finding with rejected IDs, this retains only visible citations already present among that action’s anchors. It sets aside other references, including visible cross-action references that may need manual confirmation. If none remain, it proposes empty citations only for a software action that explicitly permits fallback to valid anchors. Unaffected findings retain their original citations. Review changes before saving or restore the previous text. The editor never changes the duration decision. Correct it only when the finding and the control action support that interpretation.

**Validate and save locally without AI** checks the corrected response against the original inputs and runs the same validator and report checks again. For multiple requests, the button identifies how many generations remain. Completed responses are reused. A changed architecture or context blocks reuse.

In **Findings**, use the scenario buttons to filter the saved rows without changing the scope of the next run. Counts reflect the selected context and search before column filters. **All** clears only the scenario ID filter. **Show more** expands the text in one finding. Compact display leaves copied and exported text intact.
