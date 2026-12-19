# Semantic catalog experiment

Run from the repository root after installing the existing dependencies. Use new output directories.
Inputs and model proposals are untrusted data. Keep private artifacts outside tracked source.

```sh
node scripts/architecture-experiment/run.cjs input.csv output/baseline
node scripts/architecture-experiment/run.cjs input.csv output/candidate proposal.json
node scripts/architecture-experiment/replay.cjs input.csv proposal.json
node --test scripts/architecture-experiment/catalog.test.cjs
CI=true ARCHITECTURE_REVIEW_CSVS='["output/candidate/candidate.csv"]' npm test -- --runInBand --watchAll=false semanticCatalogImport.test.js
```

The first command creates an identity proposal for the exact ordered functional view.
Use catalog.json to review component IDs, descriptions and directed links. In a copy of
proposal.json edit the three-level paths and ownership rationales. Each component must
appear exactly once. A group requires members (at least two original endpoint IDs),
name, description and rationale. It can span original components when the new path
agrees. Omitted units retain identity. Keep the original input alongside the membership
map for reversibility. Review the proposal against source before accepting any merge.

For model-driven proposals, call the asynchronous adapter from Node.

```js
const { parse, index } = require('./catalog.cjs');
const { synthesize } = require('./synthesize.cjs');
const rows = parse(csvText);
const plan = await synthesize(rows, index(rows), request, { signal, files });
```

Supply a trusted request function that takes prompt, signal and metadata and returns
parsed JSON. The optional files map links endpoint IDs to sets of source paths.
No credential access, provider selection or network request is implicit. The first
request uses all components, outgoing adjacency and up to four example labels per
component. The next requests use full descriptions and incident links in batches
of up to 32 units per proposed component. A second pass revisits similar names across
batches. Token overlap guides prompt assembly only. The default 60,000-character
budget is a guard, not a token estimate. Invalid proposals fail before publication.
Save the plan as JSON for review and replay. The replay command measures visibility
of supplied groups with a simulated provider. It cannot measure semantic accuracy.

Optionally append an inventory CSV (row, trace, path) and responsibility CSV
(function_id, source_rows, traces, with both lists encoded as JSON arrays) after
the proposal argument. Use a dash in place of a proposal to retain the baseline.
Only supply matching data from the same run. Row numbers alone cannot link runs.
The evidence ledger assigns precedence to interaction evidence, then responsibility
evidence, then unresolved. With no inventory only exported references are counted.
It cannot detect source facts omitted by the upstream extractor.

Both projections keep all original interaction IDs. Internal operations connecting
distinct IDs or carrying non-excluded eligibility are copied as unknown in both
projections to prevent the importer from discarding their target or eligibility.
Review these entries in review.json. The original CSV remains the baseline.
No projections replace saved projects. Validate details, source scope, overloads,
and ownership separately before downstream use.

## Timed preview

Build the opt-in renderer with a new ignored destination. Use it only in a disposable
preview. The flag selects an alternate entry point and must stay off for releases.

```sh
BUILD_PATH=output/semantic-preview REACT_APP_SEMANTIC_EXPERIMENT=true GENERATE_SOURCEMAP=false npm run build
```

Run with an existing configured provider. Folder mode starts the normal code
selection and analysis in a new storage scope. CSV mode skips source processing.
Only click Run after confirming the input. Both modes incur provider usage.
The timer includes provider waits, retries and validation. Requests count dispatches
to the application proxy, which may make additional upstream attempts. The stage
display reports actual completed units from the current pass, never elapsed-time
estimates. Cancelling retains accepted semantic batches for the same selection
during the session. Reopening the page starts a new scope. Download the baseline,
candidate and validation report before closing the window. No automatic promotion.

Catalogs exceeding 48 components or the prompt character budget split into
sequential batches. Split mode requires a consistent destination parent for
each original subsystem and CSCI pair. This limits reorganization across
parent boundaries. Each batch validates all requested IDs before caching.
A single oversized component or responsibility pair stops the experiment.

### Catalog first

In the opt-in experiment build, select a local folder and check **Catalog first**.
This path analyzes Python only. Run analysis sends caller summaries and short
call-site excerpts to the configured provider. It bypasses the full baseline,
so the CSV is a separate candidate for engineering review. The JSON retains
the source inventory, selection decisions, role ownership and request timing.
Unselected calls are unreviewed. They are never automatically excluded from
hazard analysis. All exported interactions have eligibility Needs Review.
The source ledger and traces are specific to this run and its source revision.

One global prompt assigns caller ownership. Up to four workers then examine
batches of up to 48 distinct calls using that directory. Credit a call to at
most one interaction. The first line of the first occurrence is a partial
excerpt. A caller can have only one primary responsibility. An oversized
global prompt stops the experiment. The workflow does not yet support
multi-language analysis, whole-repository partitioning or checkpoint recovery.

Run the offline sizing test with a local Python source folder. This invokes
no provider, uses synthetic response bodies, and validates the CSV import.
It does not measure model latency, cost, or semantic accuracy.

```sh
CI=true LOCAL_PYTHON_BENCHMARK=/path/to/python/source npm test -- --runInBand --watchAll=false catalogFirst.test.js
```

### Coverage validation experiment

In the isolated preview, select a local folder and choose Coverage validation.
This experimental mode sends Python symbols and short source excerpts to the
configured model. It runs independently of the baseline and Catalog First.
Keep the CSV and companion JSON together. Each exported exchange retains its
source references. The JSON also records internal operations, low-level external
dependencies, duplicate citations, and unresolved calls. Scope exclusions and
structural records remain distinct from eligible calls.

The scorecard compares the initial and recovered graphs. It counts disconnected
source roles, missing direct static links, missing directed paths, and calls
requiring review. Recovery checks these candidates and selected dynamic receiver
expressions using additional context. Reachability checks use only lexically
resolved calls between indexed callers. They cannot establish runtime dispatch,
callback wiring, or end-to-end behavior. Review inferred dynamic connections
against source before relying on them. A complete disposition ledger can still
contain unresolved calls. Failed validation after a retry flags the batch for
review. Transport failures stop the experiment. No result is auto-promoted.

### Architecture review experiment

Choose Architecture review in the isolated preview to extend coverage mode.
The Python index retains class and function locations independently of outgoing
calls. Referenced leaf declarations can own roles. Model context includes
candidate symbols, base types, argument snippets and receiver assignments.
Name matches, configuration and callbacks are hints. They do not prove which
implementation runs. Use a small, authorized local folder. The preview sends
source excerpts to the configured model, including declaration bodies.

A separate model request reviews the projected graph and a compact inventory
of evidence. The validator allows proposals only for existing, unassigned
exchange references with known target roles. Candidate additions get a second
source check. Boundary findings remain suggestions. A separate pass classifies
interaction type and proposes preliminary hazard eligibility. Binding certainty
and hazard impact are independent. Review every exclusion against the source.
Keep the full JSON with the CSV. The JSON contains source details, initial
classifications, corrections, review findings and screening reasons.

The global grouping and review requests each have a 60,000-character limit.
The Python path does not support large repositories or C++ input. A passing
CSV round trip establishes structural integrity only. Run the experiment
tests using the existing semantic-experiment test directory.

### Modular experiment

Select Modular architecture with a Python source folder in the opt-in preview.
The primary model assigns local roles, groups them by capability and critiques
the result. The mixed option requests Claude Sonnet 5 Medium only for call
classification. Effective model headers are checked independently. The primary
provider setting stays unchanged. Disable the mixed option for the configured
model throughout. The application sends compact declaration, call and binding
excerpts. No separate hazard screening is performed. All exported interactions
retain Needs Review eligibility.

The index distinguishes local lexical targets from receiver and name matches.
The latter are possible targets only. The ledger retains the full inventory
including excluded and unselected records. Module groups use directory proximity
and symbol dependencies. Large capability and critique requests use partitions
with a shared role index. A split review cannot see every distant path. The
scorecard is a diagnostic, not proof of complete behavior or runtime bindings.
Inspect the reported explanations and unresolved paths before accepting a model.

Exact validated requests can be reused within the same renderer session.
Changed inputs invalidate affected prompts, including file hashes for module and
classification work. Cross-module updates can invalidate several batches.
Reselect the folder to pick up new file content. The cache is local to the
experiment and clears when the window reloads. There is no automatic promotion.

Run `node --max-old-space-size=8192 scripts/architecture-experiment/scale.cjs 4600`
or substitute 6000 for the file count. This offline benchmark uses repeated
synthetic Python files with forty call sites each. It verifies source accounting
and CSV trace counts with simulated responses. It omits model latency, provider
limits and UI rendering. Use its request counts to assess partitioning overhead.

### Hybrid coverage

In the isolated preview select Modular architecture, then Hybrid coverage and
configured service recovery. Leave mixed routing unchecked for the configured
model throughout. The hybrid mode uses up to 72 calls per classification batch
and retries disputed calls in smaller groups. It adds assignment and callback
context, checks for missing lexical links and considers calls to disconnected
roles during recovery. A class-local factory assignment can supply an interface
for a direct receiver call. Its concrete implementation remains unverified.
The same CSV and evidence export names are used for both modular variants.
Check the hybrid flag in the JSON metrics before comparing results.

Append `--hybrid` to the offline scale command for a comparison with the
modular default. Repeated synthetic functions exercise batching and bookkeeping.
Use real source checks to assess semantic quality.

### Organization profile comparison

Within Hybrid coverage select Compare organization guidance. Leave Include
profile unchecked for the control. Save both exports before changing the
selection. Check Include profile and run against the same folder and model.
The second arm needs a valid enabled organization default. Folder analysis
has no active project override. Both arms use identical task instructions.
Stage guidance is frozen when analysis begins. The explicit empty header on
the control prevents automatic inclusion by the shared fetch wrapper.

Run `node scripts/architecture-experiment/compare-profile.cjs off.json on.json`
on cold exports. The audit checks source and model identity and compares
the selected evidence. Context sizes describe the excerpts prepared at the
client per logical request, excluding transport retries. These do not measure
provider tokens or prove that a model followed the guidance. The local JSON
includes section names and source evidence. Keep it outside version control.

### Operational interface refinement

This mode needs a matching mixed-language source snapshot, parsed inventory,
prepared call index and previous indexed JSON result. It uses Python 3.9+
and the local Node installation with js-yaml. From the repository root run

```sh
python3 -B scripts/architecture-experiment/interface_index.py \
  "$SOURCE_ROOT" "$ENTRY_LAUNCH_RELATIVE_PATH" "$MANIFEST" \
  "$CALL_INDEX" "$BASELINE_RESULT" output/operational-index.json
```

The manifest maps relative paths to SHA-256, package, language, test flag
and function spans. The prepared index contains files, callers, numbered
evidence, selected sites and candidate IDs. Supply a trusted local snapshot
matching the baseline. Use Prepared source index in the isolated preview to
load the resulting bundle. This sends excerpts and role names to the configured
provider. Keep the bundle and exports local.

The XML walker follows explicit includes, argument values, scoped namespaces
and remaps. It records branch conditions without executing launch code.
It cannot evaluate general substitutions, dynamically constructed topics,
Python launch logic, runtime plugin bindings, transport compatibility or QoS.
The parameter pass extracts key names from YAML and links unambiguous launch
references. Configured overrides and values require review. Static and
conditional channel edges retain both endpoint declarations. Unpaired
interfaces are explicit boundaries. Unmapped middleware operations survive
in the JSON review queue. Read the interactions array for each ledger entry
because one source declaration may support several edges.

The model reconciles capability names across the prior catalog and assesses
additional local operations, distinct calling contexts and unresolved targets.
Only design and critique receive the organization excerpt. Critique reports
findings without automatically editing evidence. Measure these incremental
costs separately from generating the original baseline.

### Constrain the interface view to a reviewed domain catalog

Optionally set a top-level `domainCatalog` on the prepared interface bundle
before selecting it. For example, use
`{"domains":{"Acquisition":["src/input/"],"Processing":["src/"]},"external":"External Interfaces"}`.
The longest source prefix assigns each visible application role. Local operations
inherit their caller's domain and parameters follow their consumer. External
dependencies and unknown peers share one boundary. Use
`components: {"Acquisition":{"Legacy adapter":"Signal adapter"}}` for optional
domain-specific CSC labels. Missing or conflicting ownership stops generation.
Omit the catalog to retain the model's original hierarchy.

### Experiment 9 — automatic abstraction

Regenerate the interface index from the same snapshot as the reviewed interface
report. Prepare an isolated input without the manual domain catalog.

```sh
node scripts/architecture-experiment/prepare-abstraction.cjs SOURCE_ROOT INDEX_JSON REVIEW_JSON output/abstract.json
```

Choose the resulting prepared index in the experimental renderer. The global
design request receives source areas, packages and sampled behaviors. It
receives neither prior CSCI assignments nor an expected number of groups.
Class-scoped service aliases yield conditional candidates only. Their endpoint
declarations remain in the ledger and view. Repeated directed exchanges with
the same kind are reviewed in groups. The original array uses one-based row
numbers in the prepared graph. Keep that graph and the prior CSV to audit
merges. Global critique receives the catalog and directed counts, followed by
independent detail batches. Review the critiques before accepting the result.
Time this refinement separately from source indexing and earlier generation.

### Import the source-backed view

Use the experimental interface run's `operational-project.json` with Import Project
to keep both the source and functional views. The 21-column CSV remains the
functional interchange format. It contains trace IDs but omits file paths.
The project JSON binds those traces to source records and keeps separate
semantic endpoint IDs and labels for the Functional view. File assignments
use role-owned citations, matching candidate targets or the role's file inventory.
Unknown and multiple candidates remain explicit. External interfaces are not
assigned their callers' files. These are static associations, not verified runtime
call targets. Keep the evidence report alongside the project for review.

### Experiment 10 — fresh end-to-end validation

Generate a new parsed manifest and call index from the same source revision.
Use the interface index command above with `--fresh` in the baseline argument
position. Run `node scripts/architecture-experiment/fresh-aliases.cjs SOURCE_ROOT INDEX_JSON output/fresh.json`.
Select the result in a newly loaded experimental renderer. The fresh mode
rejects prior semantic assignments and explicit domain catalogs. It initially
identifies endpoints by source unit, then binds them to the current module
results. The final project, CSV and evidence report are separate downloads.
Report scan time, Electron processing time, handoff delay and any retry time.
Track the three model passes separately. In-process cache hits on a retry
are distinct from reuse of a previous benchmark.

### Focused review in fresh analyses

The source pass reviews unresolved calls, missing links, disconnected callers,
and rejected cross-role candidates. The interface pass prioritizes channel
matches, distinct local operations and inferred links. The final pass reviews
the complete capability map plus merged, conditional and local exchanges.
Each pass also takes a deterministic round-robin sample of ordinary items
across source roles or directed capability pairs. The routine sample budgets
are 250, 120 and 180 respectively. These limits apply only to model critique.
All exported edges still undergo structural validation.

When an indexed interface covers a generic external call, the fresh pass
removes only references owned by that port and represented by a channel
or explicit boundary. Check scorecard.replaced against the final ledger.
Keep uncovered references and separate application calls. For local outputs
with distinct fields on the same object, declared siblings are eligible for
a second review even if all were initially classified as internal.

For a paired benchmark, compare input hashes and candidate lists, then check
known source calls, unresolved targets, changes in cited references and file
assignments. Report critique sampling separately from evidence coverage.
Do not use a lower number of critique findings as a quality score.

### Static dispatch and Python launch evidence

The fresh interface index accepts a Python launch entry as well as XML.
The Python reader follows literal includes under the source root, launch
description actions, common grouping and composition calls, package-share
paths, and literal remapping lists. It parses syntax without running source.
Conditions and namespace substitutions are not evaluated. Treat reported
links as deployment candidates. Dynamic include paths appear in launch.skipped.

The C++ reader recognizes a subset of typed action factories, behavior tree
clients, navigator servers and simple server aliases. It matches qualified
action types separately from services. Relative action names assume a common
namespace and remain conditional. Action requests use the CSV service category.
The index also preserves otherwise filtered pointer calls when a receiver
declaration and unique virtual operation can be identified. These edges
terminate at a declared interface. They do not establish the loaded plugin.
Unsupported templates, casts and runtime-selected names can remain unlinked.

Inspect interfaces.contracts, interfaces.links and the supporting ledger
records in the report. Check the source references on both sides of each
deployment-sensitive exchange. Run the static reader fixtures with
`python3 -B -m unittest discover -s scripts/architecture-experiment -p 'test_*.py'`.
