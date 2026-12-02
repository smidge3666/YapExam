# Phase 3 contract — v5.3

**Status: implemented at `210a5dc`; Gate 5 [owner-approved](handoff/gate-5-v5-report.md#owner-sign-off).**
This is the shipped Phase 3 runtime contract; see [progress](phase3-progress.md) for close-out.
[Master spec](../master-spec.md) governs. This contract replaces the hybrid analysis and campaign
instructions in the v4.x Phase 3 brief and decisions. The [documentation map](doc-map.md#2-record--evidence-from-a-finished-gate)
links the frozen reports, including the Gate 2 spike and the blocked v4.x Gate 5. Their results
apply to their original builds, not to v5.0.

## 1. Pi Durable 1.5.2

Keep `@earendil-works/pi-durable@1.5.2` exact, with one main-owned Harness over the session's
SQLite storage. Keep the single-writer guard (§16b) and the dynamic import boundary in main.
`defineDoc` and `defineDocFamily` require `scope`, `initial()` (a family uses `initial(seed)`) and
`checkpointWhen(value, ops, info)`. The pinned types make these scope rules non-negotiable:

| `scope` | `history` / `fork` |
|---|---|
| `session` | Forbidden (`never`). |
| `task` | Forbidden (`never`). |
| `conversation` | Both required: `latest` allows `current` or `initial`; `rewindable` also allows `asOf`. |

`RunState` is conversation-scoped with `history: "latest"` and `fork: "initial"`. Page results,
immutable page attempts, `AnalysisManifest`, and the persisted gradable-unit projection are
session-scoped and omit both fields. A document family's absence (`snapshot` returns `undefined`) is not a committed page.
Register the Task and its host before calling `harness.resume()`; read task state from its
checkpoint where applicable and wire `onReport` to toast and log faults. For the original compile
proof, see the [Gate 2 report](handoff/gate-2-report.md) and its [round-two audit](handoff/audit-gate-2-round2.md).

## 2. Durable pages and gradable units

### 2.1 Page result and provenance

A `PageAnalysis` record is addressed by `<runId>/<pageKey>`; `pageKey` identifies the slot and
1-based physical page number. It is committed with the page Task's terminal result and is the
source of truth for skipping successful work. Keep the selected page keys and both PDF hashes in
the run manifest. Derive progress from page outcomes for that selection (`pagesDone` includes
settled failures; `pagesFailed` counts those failures). Keep committed evidence immutable; Retry
may repair a failed page without altering other committed pages or minting a new run.
The current page result is keyed by `<runId>/<pageKey>`; individual attempts remain immutable
at `<runId>/<pageKey>#<attempt>`.

A successful page retains its own transcript, raw heading evidence, unit contributions keyed by
`unitId`, and its trailing open parent ID and heading (each nullable). Keep per-page prompt hash
and source, effective provider/model and request settings, actual render settings, usage and
outcome. Failure is a visible page result, not a successful zero-content page. The unified runtime uses `analysis-v5.sqlite`, leaving any earlier `session.sqlite` untouched. Earlier runs stay
historical; v4.x results are not v5.0 page commits and must not be mixed into a v5.0 run or
silently rewritten as normalized geometry.

### 2.4 Flat grading input

The canonical `GradableUnit` type is defined in [master spec §9](../master-spec.md#9-gradable-units--question-boxes):

```ts
interface GradableUnit {
  unitId: string;
  sectionTag: string;
  questionText: string;
  runId: string;
  box: [number, number, number, number] | null;
  fragments: Array<{ pageKey: string; box: [number, number, number, number] }>;
  questionMarks: number | null;
  schemeMaxMarks: number | null;
  scoringRule: "any_k_of_n" | "sum_all" | "alternative_branches" | "banded_rubric" | "unknown";
  selectionInstruction: string | null;
  criteria: Array<{ id: string; text: string; marks: number }>;
  driftFlags: Array<"question_only" | "scheme_only" | "mark_mismatch" | "section_mismatch">;
}
```

- A unit is a printed alphabetic part such as `1(a)` or a top-level number such as `1` if there
  are no alphabetic subparts. Roman subparts contribute to their parent, not independent units.
  Keep figure references as literal `<figure id="…"/>` placeholders in `questionText`.
- The question slot contributes text, box and the independently printed allocation. Record only
  newly printed marks on each question continuation (`null` when absent); main adds the non-null
  continuation contributions by `unitId`, without counting repeated totals or bilingual labels.
  The scheme slot contributes the printed **parent** maximum, criteria, scoring rule and verbatim selection
  instruction. A criterion or Roman-child mark is not the parent maximum. A trailing total explicitly for that unit supplies its maximum; a whole-number family total with alphabetic children is separate `parentTotalMarks` metadata, not a gradable unit or child maximum; an absent total is `null`, never inferred from the question
  allocation or by summing criteria, Roman-child marks or alternatives.
- Use `any_k_of_n` for a printed selection from eligible criteria, `sum_all` when applicable
  criterion marks add, `alternative_branches` for alternative marking routes, `banded_rubric`
  for mark bands, and `unknown` if the printed rule cannot be established. Preserve printed
  selection wording, e.g. `"Mana-mana 4 x 1"`; `null` means no printed instruction. These are
  extracted facts, not hardcoded exam policies.
- Preserve scheme-body `<b>` and `<u>` in criterion text as mandatory keyword anchors. Merge
  parallel BM/EN lines for the same criterion into one entry with one stable ID and one mark
  value; do not count the translation twice. Preserve distinct alternatives as printed.
- Main groups selected, committed contributions by their already assigned `unitId` in page
  order, joins the two slots by ID, and derives tags and drift locally. The displayed `sectionTag`
  comes from the question side, or the scheme for a scheme-only unit. Keep both headings and
  marks in the underlying page evidence. A scheme-only unit has empty question text and null box
  and allocation; absent scheme evidence leaves the cap and instruction null, criteria empty and
  scoring rule `unknown`. No `MarkObservation` arrays or host-side identity stitching.
- In **Phase 5**, validate `awardedMarks` and apply `Math.min(awardedMarks, schemeMaxMarks)` in
  host code before committing or displaying the score, only if `schemeMaxMarks` is present. The
  model returns uncapped scoring evidence; it never performs the cap arithmetic. Phase 3 neither
  grades a response nor implements the later grading Tasks.

## 3. One sequential Vision Task per selected page

1. Main visits selected physical pages in increasing page order within each slot, with
   `concurrency: 1` across both slots. Check for a successful durable page result before
   requesting a render. Do not pre-admit the next page before the current page settles.
2. Main requests the page PNG (§8) and prepares read-only context from the immediately preceding
   physical page of the **same slot and run**, only if it was selected and committed:
   `previousOpenUnitId: string | null` and `previousSectionHeading: string | null`. Both start
   null at a slot boundary or when the predecessor is outside the selection or not committed.
3. Read the Vision prompt fresh and send one page image and that context through the configured
   `pi-ai` binding in **main**. Never pass marks, headings, IDs or other material from the other
   slot. A printed ID or new section heading on the current page takes precedence. For example,
   context `"1(c)"` / `"Bahagian A"` lets Vision attach a continued `(ii)` or `JUMLAH: 6`
   directly to `1(c)`; a continued `(b)` resolves to the applicable alphabetic ID in the same
   numbered family, not a Roman-style child of the previous alphabetic unit. Do not invent a
   parent if neither the page nor the allowed context establishes it.
4. Validate and commit the page, including its own trailing context for the next page. On
   Continue, read only the immediately adjacent same-slot committed predecessor from SQLite (never search across gaps); context must not depend on lost
   renderer memory or model conversation state. Only the in-flight uncommitted page is at risk
   of being sent again. No exactly-once guarantee for an external request.

No digital/scanned routing, PDF.js operator-list text analysis, font-name bold parsing,
vector-stroke underline subtraction, `structure.md` ID-only calls, `numberItemIds`, `markScopes`,
`unresolved_orphan` taxonomy or multi-page orphan state machine. An unassignable continuation
uses the ordinary invalid-page path rather than introducing another identity type. A failed-page
retry does not rewrite already committed later pages; use **Analyze again** for a new full run.

## 5. Output validation and limits

The single page JSON reply contract lives in `resources/agents/vision.md`; host code validates
shape, required fields, enum values, parent IDs, figure placeholders, mark values and box bounds
before commit. An explicitly blank page may commit with no units; an empty body, literal `null`
or vacuous object is `empty_model_result`, never a successful page. Distinguish a missing printed
mark (`null`) from a printed-but-unreadable value (`null_mark_value`, retry then fail). Do not
fabricate an identity, anchor, mark or maximum to pass validation. Validation failure logs include
only a fixed check name, never the rejected value, raw reply or JSON parser message. Low confidence and a scheme
page with marks but zero `<b>`/`<u>` anchors are visible non-blocking warnings, not reasons to
fabricate evidence or automatically re-send a successful page.

Use the one analysis config module for operational limits, not exam wording. The render long
edge is **1600 px**, `imageBytesCap: 3_000_000` (encoded PNG bytes), fallback long edge **1024 px**,
`pagesPerCall: 1` and `concurrency: 1`. Keep the **40 s** slow warning, **60 s** hard deadline,
configured retry cap (two retries for retryable failures), backoff and confidence threshold.
These are runtime controls, not additional Gate 5 acceptance checks. No model/provider/effort
defaults are introduced.

## 7. Gate 5 verification

### 7.1 Gate 5 plan — the measurements this contract defers

**v5.0 acceptance replaces the v4.x campaign plan.** On the same refactored build:

| Check | Verify |
|---|---|
| End-to-end extraction accuracy | Run one real Biologi question/scheme pair and one real Sejarah K2 pair (K2 range only in a combined scheme). Compare `unitId`, `schemeMaxMarks`, `scoringRule` and `<b>`/`<u>` scheme-body anchors with the printed schemes. A successful request or committed page alone is not an accuracy pass. |
| Crash recovery | `SIGKILL` during extraction after at least one commit, reopen and click **Continue**. Compare the SQLite committed page keys at the kill with the subsequent sends: same run, no committed key re-sent. The in-flight uncommitted page may re-send. |
| Viewer and lifecycle stability | Open two 30–40 page PDFs in the two panes and scroll both. Exercise Close and Delete; verify both readers' workers and the session's SQLite handle release, zero `EBUSY` on the tested host, and only session copies are affected. |

Record the three outcomes and any limitations. No campaign leases, halt sentinels, attempt ledgers,
94-page manual visual audit, separate latency/heap acceptance matrix, or reuse of v4.x campaign
authorization. Prior attempts and blocked findings remain frozen. See the [v5.3 follow-up](handoff/gate-5-v5-report.md#follow-up--v53-working-tree-owner-requested-rerun)
for measured outcomes and the open live anchor check. This document is not permission to send paid
requests or a substitute for owner acceptance.

## 8. Render transport and security

A separate renderer-side PDF.js reader uses the existing fixed-slot `question://` Range protocol
and never borrows the visible viewer's canvas. Encode the displayed page (including rotation) as
PNG and send an `ArrayBuffer` for one pending request at a time. If the encoded result exceeds
cap, keep the request open for one **1024 px** re-render. If that too exceeds the cap, settle as
`image_too_large` without a provider request. Release render resources and await PDF.js loading-task
destruction on teardown. A render or open failure settles its own pending request promptly.

Keep `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` and the existing CSP.
Only main opens filesystem paths, resolves provider keys and invokes the Vision model. IPC uses
validated opaque IDs and fixed slots; no filesystem paths or secrets reach the renderer or
`agent-log.jsonl`. Log every transition and error with allowlisted metadata and redaction at write
time; do not log images, prompts, raw model output, raw reasoning or unfiltered error objects.

## 9. IPC and estimates

Retain the narrow typed IPC in `src/shared`. `analysis:requestPage` pushes a request with subject,
session, run, slot, physical page and requested render size/phase. `analysis:submitBitmap` returns
PNG bytes and render metadata; remove `textRuns` and points geometry from the analysis wire. Main
binds submissions and render failure reports to the pending run, page, render phase and actual
sender, rejecting stale, duplicate, unselected and already committed work. Delete both
`analysis:requestInspection` and `analysis:submitInspection` and their preload/renderer handlers.

`analysis:state` and sequence-numbered `analysis:progress` drive status; ignore stale runs and
out-of-order updates. `analysis:page`, `analysis:unit` and `analysis:units` expose committed evidence
and the current `GradableUnit` projection, with question-page association outside the flat unit.
Keep explicit `analysis:start`, `analysis:stop`, `analysis:retryPage` and `analysis:closeHarness`;
no extra rerun channel.

`analysis:estimate` is local: validate both selected ranges with trusted PDF page counts, with
**one initial Vision call per selected page** before retries. On Continue, already committed pages
are skipped; label any time and token numbers as estimates and update with observed run pace.
Show `cost unknown` when pricing is unavailable. No digital/scanned split, per-page inspection,
bitmap rendering, model call or Harness open for estimates. Cancel superseded estimates and ignore
late replies. Start, Analyze again and Continue require a verified estimate for the current session,
PDFs and range drafts, never substitute zero counts; main independently validates the selection.

## 10. Session UI, staleness and recovery

Both slots support independent page ranges, default all (inclusive 1-based selections; reject
empty/out-of-range input). Skip unselected pages entirely, including Paper 1 pages selected out of
a combined scheme. Persist the selection in main. New analysis requires explicit confirmation
with selected counts, estimated time, effective model and cost; **Not now** changes nothing. A
changed selection dismisses outdated confirmation. Missing provider, Vision model, PDF or schema
blocks Analyze without blocking local CRUD. Use the shared English/Bahasa Melayu UI strings;
status is accessible and never conveyed by colour alone.

Opening a session does not start or resume work. Stop preserves committed pages. A persisted
`running` or `stopping` run projects as `stopped` when there is no live runner claim or work
admission (staleness wins); retry an async status read if either activity revision changes across
it. **Continue** invokes `analysis:start` on that same current run after normal preflight, with
no new-run confirmation. **Analyze again** confirms and creates a new run; **Retry** targets a
failed page in the current matching run. Close/session switch drains the active work and readers
without admitting another page.

The current run is stale when either PDF is replaced/removed or the selected ranges change.
Hide the overlay when stale; do not delete old evidence. Schema edits re-tag locally from the
committed verbatim headings, with no provider call and no page mutation. Prompt edits do not make
a run stale: per-page hashes record the exact prompt revision and a re-run banner offers an
explicit new run. Neither edit auto-runs analysis.

## 12. Normalized question overlay

Draw each question fragment in `GradableUnit.fragments` on its own `pageKey`, even for a
continuation. Each `[x, y, width, height]` box is normalized `0..1` relative to the displayed
page, top-left origin, finite, positive in width and height, and inside the page. All fragments
select the same unit; marks belong to that unit, not to each fragment. Scheme-only units have
no question regions. Show unit drift as a non-blocking yellow badge with an English/Malay tooltip.

These are click regions, not exact masks. Do not implement unsafe-union rejections, dotted-line
clipping failures or special `J:`/`K:` exclusion errors. Multiply position and dimensions by
current rendered viewport width and height; no `Box.unit` discriminator or `pdf-points` conversion. Mount the
question-only overlay as an instance-scoped sibling of the canvas host inside the page wrapper,
so render/release does not destroy it. Reuse it across zoom, resize and page re-render, remove it
on teardown and discard stale or different-run evidence. Phase 3 click selects/highlights; the
same region is for later voice input and post-grading colours.

## 15. Markdown prompts and schemas

Load `resources/agents/vision.md`, with an optional user-data `agents/vision.md` shadowing it;
read fresh per Task and store its hash/source with the committed page. Missing prompt is a visible
blocked reason; no inline prompt or fallback structure role. Effective model is the subject's role
override if set, otherwise the global assignment; **Use global (default)** clears the override.

`resources/schemas/*.md` and their user-data overrides are the only source of exam policy. The
Phase 3 reader uses `schema_id`, `display_name` and `sections[].id`/`heading_pattern`, with
`yaml@2.8.1` exact-pinned. Main uses `loadSchemaResult` at analysis admission (Start, Continue,
Retry); an invalid schema blocks work with toast and log, preserving state and local CRUD.
The heading pattern is a string or list of strings. Split the verbatim heading by newline,
trim and collapse whitespace, and compare case-insensitively against whole lines; any matching
line yields the schema's section ID, otherwise `unspecified`. A schema may declare no sections.
Page and unit reads use the current valid schema to re-tag committed headings locally. If the
schema cannot be loaded, existing evidence retains its stored tags. The prose body is not sent
to Vision; grading rules remain parked until their readers ship. No SPM-specific heading or exam
policy in TypeScript.

## 16. Pairing, drift and errors

Join only selected, committed evidence. Incomplete coverage or an empty slot always gives `unknown`; do not infer drift until both selections are fully committed. With complete coverage flag one-sided IDs, unequal non-null marks and different non-unspecified tags; any such flag makes pairing `suspicious`, otherwise `paired`. Notify non-blockingly and keep both sources; never use
filenames or whole-paper totals to invent a unit or cap. Report a printed aggregate as not
comparable if scope or choice rules are unclear; do not use it to change a unit's marks.

Every failure is a localized toast **and** a safe log event. Preserve distinct failures for
missing prerequisites, authorization, rate limits, provider errors/timeouts, malformed or empty
results, unreadable marks, oversized images, render/open failures, storage and teardown faults.
An exhausted retry settles the page as failed and leaves it eligible for explicit Retry; warnings
do not turn successful pages into failures. Distinguish Stop/Close and superseded estimate
cancellation from user-facing errors.

### 16b. Harness lifecycle and deletion

One retained Harness per active session; background status reads may borrow existing storage but
must release temporary handles and never create storage for a row. Prevent double-open and
serialize work admission with teardown. Close or switch publishes teardown before awaiting,
cancels pending bitmap work before draining, and awaits both Harness/SQLite and PDF readers.
For deletion, main drains analysis and releases SQLite, then the renderer drains delivered PDF
work and awaits viewer and analysis-reader `PDFDocumentLoadingTask.destroy()` before unlink.
Join an already-pending close; a failed release refuses deletion with a toast and log. Slot Remove
similarly holds slot exclusion, waits for all that slot's readers and unlinks only its fixed session
copy with analysis idle. It does not close the other slot or touch the original source PDF.
