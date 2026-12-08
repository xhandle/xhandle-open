# Synthetic CSCI capacity validation

The opt-in capacity test uses 640 generic CSCIs and 128,000 distinct imported Functional interactions. Each interaction crosses between two CSCIs; selecting one CSCI should return 400 interactions, including its boundary relationships. Source evidence is synthetic and shared. No customer data is included.

Run from the repository root:

```sh
node scripts/diagnostics/run-csci-capacity.cjs
```

The runner exercises production publication, cold catalog discovery, cached discovery, and selected-scope loading. It fails if cold discovery exceeds 60 seconds, cached discovery exceeds 5 seconds, selected-scope preparation exceeds 120 seconds, or cached selected-scope reopening exceeds 5 seconds. These are regression ceilings, not desired user-experience targets. Correctness assertions cover group counts, zero evidence-body reads during discovery, bounded cached reads, exact selected interaction membership, and preservation of the source revision after successful selection.

The ordinary `ProjectHazardScopeControl.test.jsx` suite also exercises all 640 choices, verifies page-bounded card/table rendering, and retains selections across navigation between the first and last pages.

## Observed synthetic run after the membership-index fix

| Phase | Result |
| --- | --- |
| Fixture publication | 21.342 seconds |
| Cold membership-index discovery | 15.815 seconds; all 640 CSCIs; zero evidence-body reads |
| Cached discovery | 3 milliseconds; 17 reads; zero writes |
| Selected CSCI preparation | 1.578 seconds; exactly 400 boundary-inclusive interactions |
| Cached selected CSCI | 105 milliseconds; identical rows; zero writes |
| Source revision preservation | Passed |
| Picker pagination and selection UI | Passed |

The scale test now **passes**. Previously, selected preparation exceeded its 120-second deadline because it projected the entire Functional catalog. The v4 catalog now stores metadata membership and projection recipes. Only selected groups and their supporting implementation rows are hydrated and fingerprint-validated. Prepared groups are cached against the immutable source revision and global ordinal. Cached catalogs from older formats are not reused.

Focused tests cover cold selection without unrelated evidence reads, native grouping and supporting indices, stale supporting-input rejection, cancellation and retry, and cache invalidation after source edits. A total of 49 focused regression tests passed across the catalog, scope hook, picker, and storage suites. The maximum sampled event-loop heartbeat gap during cold discovery was 354 milliseconds, and during selected preparation it was 25 milliseconds. These figures are harness observations, not a desktop responsiveness guarantee.

Implementation instructions are recorded in [the executed Codex prompt](../codex-prompts/fix-csci-scope-capacity.md). The successful synthetic run is not packaged release approval.

## Electron validation with an interrupted multi-CSCI hazard run

The production renderer was also exercised in Electron on macOS arm64, using native Chromium IndexedDB and an isolated synthetic profile. The architecture contained 640 CSCIs and 128,000 Functional interactions. Four nonadjacent selected CSCIs included exactly 1,600 distinct boundary-inclusive interactions and 11,200 hazard assessments.

The fixture interrupted the production hazard pipeline at its 96% finalization progress event, after generation checkpoints had been persisted, and recorded the run as incomplete. It removed the catalog index to require cold discovery while preserving the architecture and hazard checkpoints. Picker navigation, selection, cancellation, table pagination, and a full Electron process restart passed. The saved checkpoint content digest and architecture revision remained unchanged.

| Phase | Native result |
| --- | --- |
| Cold picker, including navigation | 48.430 seconds; all 640 CSCIs displayed |
| Apply four selected CSCIs in UI | 1.394 seconds |
| Selected data verification | 656 milliseconds; exactly 1,600 unique interactions |
| Reopen cached picker | 41 milliseconds |
| Discovery after full process restart | 4.7 milliseconds |
| Selected data after restart | 650.5 milliseconds; identical membership |
| Resume interrupted finalization | 62.545 seconds; complete; 11,200 committed assessments |
| Replacement generation/applicability requests | Zero / zero |
| Existing checkpoint contents and source revision | Preserved |
| Renderer errors, crashes, unexpected API requests | None observed |

The remaining semantic review phase made 1,600 synthetic review requests. Recovery used the production runner API inside Electron; picker operations used the actual UI. This does not verify the Continue button's complete event-handler path. Provider responses were deterministic offline fixtures, so these timings do not measure live model latency or output quality. The test simulates a checkpoint-only failure during finalization, not every possible failure near 96%.

The cold picker passes the 60-second regression ceiling but remains too slow for a good user experience. Cached behavior and recovery correctness do not eliminate that performance limitation.

To repeat against a freshly built desktop renderer stage, supply local paths and a fresh output directory outside tracked source:

```sh
XHANDLE_PLAYWRIGHT_MODULE=/path/to/playwright-core node scripts/diagnostics/verify-csci-capacity-electron.cjs \
  --stage /path/to/desktop-stage --electron /path/to/electron \
  --failed-hazard --out /tmp/synthetic-csci-validation
```

## Category-summary follow-up

Category-only discovery now persists a revision-keyed summary containing group names and counts. It defers detailed membership recipes until a scope is selected. Metadata roots are prefetched in transactions of at most 128 rows; evidence bodies remain excluded. Existing v4 catalogs remain readable, and source records are not rewritten for this index change.

A fresh production Electron build passed the same interrupted four-CSCI scenario. Cold picker time, including navigation, decreased from 48.430 to 42.301 seconds in these local observations (about 13%). Cached reopening took 35 milliseconds. First selection still needs the deferred membership index: the cancellation/first-selection check took 15.821 seconds before aborting hydration. Subsequent UI application took 1.147 seconds. Thus this change improves category visibility but does not establish an improvement in total cold time through the first completed selection.

All 11,200 saved assessments survived navigation and restart. Continuation completed in 64.714 seconds with zero replacement generation or applicability requests, using deterministic review responses. No renderer errors, crashes, unexpected API requests, or source revision changes were observed. This remains a synthetic local Electron validation, not a signed upgrade from a historical installed package.

Focused catalog and storage suites passed 31 tests, including batch boundaries and missing-chunk rejection; the scope-hook and picker suites also passed. An emulator capacity run competing with the production build exceeded the cold-time ceiling; it is not evidence of a speedup. Native timings above were measured after the build finished. The isolated emulator rerun passed: cold summary 11.666 seconds, cached summary 2 milliseconds, first selected-scope preparation 17.579 seconds, and cached selection 110 milliseconds. Cold summary publication used 13 writes and read no evidence bodies. This confirms faster category discovery while also exposing the deferred selection cost.

## Measurement limits

This is a Node/Jest integration benchmark using fake-indexeddb, not a packaged desktop benchmark. The emulator holds the entire database in the JS heap. The harness removes only finished emulator transactions from its scheduling history to avoid quadratic historical-transaction scans, and uses non-retaining counters instead of Jest spies. Native Math bindings avoid VM proxy overhead during fingerprint computation. Heap measurements include the test database and must not be treated as application memory measurements.

The fixture covers imported Functional snapshots. Existing smaller tests cover native Functional grouping and internal supporting evidence; the scale fixture does not establish equivalent performance for every topology or evidence size. Destination-OS package validation, upgrades with saved architecture, and native memory/responsiveness measurements remain necessary before release promotion. Packaging and signing records belong in the private desktop repository.

## Historical producer

`node scripts/diagnostics/run-csci-v26-producer.cjs /tmp/synthetic-v26-profile.json.gz` creates synthetic records using the unchanged production modules from shared revision `1bcae85f2736aad1c74bff7e3f8be0dce509b6c0`. It uses 640 CSCIs, 128,000 interactions, four selected CSCIs, two configured scenarios, and one selected scenario. The original bounded runner is interrupted at displayed 96%, leaving 10,864 of 11,200 assessments committed. The producer verifies that the original run saved the four keys, scenario definitions, and selected scenario. Its output must remain outside tracked source.

`verify-csci-v26-upgrade.cjs` opens those records in an isolated candidate Electron profile, verifies restored controls, clicks Continue using an offline provider boundary, compares the committed prefix before and after recovery, and restarts the process again. This test is distinct from a signed installer replacement.
