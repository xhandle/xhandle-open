# Bounded code-architecture scenes

The code-architecture canvas previously constructed all function nodes, hierarchy
boxes, evidence indexes and edges before applying the selected abstraction.
`diagram.scene` reports that full in-memory scene. Selecting a coarse abstraction
therefore did not bound scene construction or its layout work.

The shared renderer now routes every code-based architecture through a CSCI scope
selector before mounting React Flow or the diagram body. It initially constructs no
scene. Users select a CSCI (qualified by subsystem) and explore it in pages of
200 relationships. There is no all-CSCI canvas. Oversized individual CSCIs use
the same pagination; there is
no expansion path that mounts the entire large source graph. Both endpoints of
cross-CSCI relationships remain in the selected page, and those relationships are
available in either relevant CSCI scope. Missing allocations have an explicit scope.

Scope scans yield every 2,048 rows and are cancelled on replacement or unmount. The
overview mounts 12 CSCI cards per page and uses xHandle’s existing Quick Search
for scope and relationship discovery across the complete source model.
Page rows retain source evidence by reference, preserve explicit identities, and
assign fallback edge IDs from original indices. Linked navigation selects the page
containing the target before retrying canvas focus. Page switches unmount the previous
canvas. Source changes cannot briefly display a stale page as current.

Scoped canvas views are read-only for source edits; source relationships remain
editable in the table. This prevents a subset update from replacing the complete
model or inconsistently renaming a shared endpoint. Page layouts use a separate
storage namespace and cannot overwrite the whole-diagram layout. Quick Search can load the page containing a matching relationship. Explicit
diagram exports cover the selected page, as stated in the UI. Automatic report
image capture returns no whole-architecture image for a scoped view, avoiding an
unlabeled partial screenshot. Small diagrams use the same CSCI overview. Linked navigation and Quick Search
select the target relationship’s CSCI before loading its page.

## Large tables

The detailed architecture, Functional architecture and engineering artifact tables
retain viewport virtualization. Tables above 1,000 rows register an asynchronous
Quick Search provider instead of allocating a search entry for every row when the
modal opens. Searches yield every 512 rows, retain at most 200 matches per provider,
and discard cancelled or obsolete results. Selecting a result reveals its source
row, including rows outside the mounted window.

Column filtering yields every 1,024 rows and preserves source row references.
Filter menus scan asynchronously, retaining at most 500 sorted values and 150,000
characters, with a refinement hint when truncated. Loading states avoid presenting
old results as current, and table export callbacks are unavailable while filters
are pending or failed. These improvements do not remove the in-memory source model
or make full-table copy/export bounded in size.

## Validation

Eleven suites / 115 tests passed, including real React Flow rendering, bounded scope
navigation, table virtualization, shared Quick Search, asynchronous filters and
engineering artifacts. The combined run uses a 30-second per-test timeout because
the real canvas stress test exceeded the default five seconds during a concurrent
production build. Synthetic tests cover 120,000 relationships across 600 scene pages
and 200,000 table rows with fewer than 30 rows mounted; offscreen search activation,
cancellation and stale-result rejection are included. These are projection and DOM
count checks, not browser heap measurements or a destination-OS crash reproduction.

The isolated full-app macOS preview uses anonymous synthetic data. Shared Quick
Search was checked by finding and revealing its final table row. Production build
validation is separate from destination-OS package validation. Original source rows
still reside in memory; the changes bound derived graph construction, mounted table
rows, search results and filter options, not source-workspace hydration. Browser
scroll-height limits, full-size heap behavior and destination-OS packages still need
validation before release. No native heap flags or public update feeds are changed.
