# Phase 3 — Unified Vision analysis

**Status: complete and owner-approved.** Gate 5 approved on `210a5dc`, approval recorded
at `f13306f`; Steps 6–7 complete. Phase 4 is tracked separately. The master spec is authoritative.

## Contents

- [Close-out and deferred work](#phase-3-close-out)
- [Shipped runtime contract](#phase-3-runtime-contract)
- [Gate 5 verification and owner sign-off](#gate-5-verification-record)
- [Numbered owner decisions (§§0–46)](#phase-3-owner-decisions)
- [LearnHarness reference](#learnharness-reference)
- [Historical evidence digest and archive index](#historical-evidence)

The retired v4.x hybrid extraction, geometry and Gate 5 campaign instructions are
historical only; the v5.x Unified Vision contract supersedes them. Historical results
are not current test claims or authorization to spend. The original unabridged
reports, reviews, prompts and progress history are preserved in Git, not duplicated here.

## Phase 3 close-out

### Step 7 — registry and published exports checked (2026-12-02)

Read-only `npm view <package>@latest version license repository exports main types dist.tarball --json`
against `https://registry.npmjs.org/`, plus static inspection of published tarballs. Full findings:
[master spec §4A.3b](../master-spec.md#4a3b-phase-3-close-out-registry-and-export-check).

| Package | Latest | License | Registry repository URL / directory |
|---|---|---|---|
| `pi-listen` | `1.0.3` | MIT | `git+https://github.com/codexstar69/pi-listen.git` |
| `@codexstar/pi-listen` | `7.2.2` | MIT | `https://github.com/codexstar69/pi-listen.git` |
| `@earendil-works/pi-durable` | `1.7.0` | MIT | `git+https://github.com/earendil-works/pi.git` · `packages/durable` |
| `@earendil-works/pi-ai` | `1.7.0` | MIT | `git+https://github.com/earendil-works/pi.git` · `packages/ai` |
| `@earendil-works/chord` | `1.7.0` | MIT | `git+https://github.com/earendil-works/pi.git` · `packages/chord` |

Neither voice package exposes a standalone Electron streaming API: unscoped `pi-listen` submits
recorded files over HTTP; the scoped version's WebSocket lifecycle is internal to the Pi CLI
extension. Phase 4 needs a main-process Deepgram adapter, not a direct renderer import. No live
STT was tested. `pi-ai@1.7.0` still exposes `Models.classify()`; no named `Judge` or `JudgmentRequest`
was found in the inspected declarations. The three shipped Earendil pins stay at `1.5.2`.

Validation: **405/405** unit tests (35 files), typecheck and build passed again; no `/tmp/spm-*`
leftovers. No package installs, runtime changes or paid model calls in Steps 6–7.

### Step 6 — spec housekeeping complete

Reconciled the master spec (v5.5), architecture, Phase 3 contract and doc map with the
shipped Unified Vision code. D1 is resolved: main parses the active schema at analysis admission
and re-tags committed evidence on read; the prose and parked grading policy do not drive Vision.
No runtime code, package files, prompts, schemas or frozen gate evidence changed. No paid model
calls. Both before and after validation, `/tmp` had zero top-level `spm-*` paths; nothing to remove.
`npm test`: **405/405** (35 files); `npm run typecheck` and `npm run build`: pass.

### Gate 5 v5.0 on v5.3 — OWNER-APPROVED

[Owner sign-off](#owner-sign-off) and [raw results table](#follow-up--v53-working-tree-owner-requested-rerun).
Accepted implementation: `210a5dc`. All required automated commands pass:
**405/405** unit (35 files), typecheck, PDF assets, build, **22/22** smoke, **18/18** Phase 2.
At sign-off, fixed the Phase 2 subject-delete re-seed that had written outside the isolated
root. Final isolated commands left **zero** paths and no repo-local test fixture.

- **Live marks/joins verified:** `asai/gpt-6.1-terra` / `medium`, **7/7** committed in seven
  attempts. Biologi `s:02` validates on attempt 1 and passes `1(c)` to `s:03`; `1(a)`, `1(b)`
  and stitched `1(c)` are 2 question marks each, and SQLite has `parentTotalMarks: {"1": 6}`.
  The old `malformed_output` field cannot be recovered; new failures would log a redacted check name.
  Sejarah question p.9 and scheme printed p.14 join `6(a)` 4/4 and `6(b)` 8/8, both `any_k_of_n`
  with 9 and 13 criteria. The unified architecture is unchanged.
- **Live anchor recall open:** all three scheme commits had zero literal `<b>` / `<u>` in criteria.
  The parser/projection preserve both tags offline; sampled bold stems/descriptors/labels were not
  tagged answer points, and no clear underlined answer keyword was present. No synthetic fills.
- **Recovery and teardown reverified on Linux:** same-run UI Continue after SIGKILL, **4/4**
  loopback commits, no committed resend. Both 40-page panes painted pp.20 and 40 before both
  Close and Delete; workers **4→0** and **2→0**, SQLite descriptors **3→0** both times, no
  `EBUSY`/`EPERM`. Originals unchanged; verification profiles cleaned. Windows untested.
- Owner signed off on the recorded results. Positive live anchor recall remains unverified;
  approval is not a claim otherwise. No Steps 6–7 or Phase 4 work started in this sign-off.

### Gate 5 v5.0 verification on v5.2 — prior blocked result

[Test report and source comparison](#gate-5-verification-record). Tested the current working tree
based on `83093b6`; no new product changes or commit. All seven commands exited 0:
**403/403** unit, **22/22** smoke, **18/18** Phase 2, zero TypeScript errors. Smoke and Phase 2
left a Chromium `scoped_dir*` each on isolated reruns; zero verification temp directories remain
**after manual cleanup**, not on automatic cleanup alone.

- **Live accuracy failed** at the configured `asai/gpt-6.1-terra` / `medium`. Biologi’s question
  text and boxes for `1(c)(i)` and `(ii)` stitched, but the parent retained 1 instead of 2 question
  marks. Printed scheme p.1 failed validation; p.2 put the one-mark continuation on a spurious
  unit `1`. `JUMLAH: 6` was extracted separately, but the scheme join was not correct. Sejarah
  scheme printed p.14 correctly produced 9 and 13 one-mark criteria, both `any_k_of_n`, capped
  at 4 and 8. No `<b>` markers were emitted; the requested question pp.1–2 do not contain Q6
  (it is on p.9), so the Q6 question-to-scheme join was not tested.
- **Recovery and teardown passed on Linux.** After actual SIGKILL, UI Continue resumed the same
  run, skipped committed `q:01`, and re-sent only the held, uncommitted `q:02`; 4/4 committed.
  Both 40-page fixtures painted after scrolling to pp.20 and 40; Close drained 4→0 workers,
  Delete drained 2→0 (one per pane) and 3→0 SQLite descriptors, with 0 `EBUSY`/`EPERM`.
- Stopped for owner disposition. No Steps 6–7 or Phase 4/5 work; no Gate 5 acceptance.

### v5.2 — current-run renderer fragments and drift warnings validated offline

Working tree; no new commit. Every current-run question fragment uses its own normalized box
and selects its parent unit. The viewer multiplies by the current CSS viewport dimensions;
canvas release leaves the sibling overlay intact. Drift badges explain the discrepancy in English
or Bahasa Melayu. Stale runs and late reads cannot supply boxes to the active document.

- `npm test`: **403/403** across 35 files. `npm run typecheck`: pass. The standalone
  `node scripts/copy-pdf-assets.mjs` completed before `npm run build`, which also copies the assets
  before bundling. Build passed. Smoke **22/22**; Phase 2 **18/18**.
- Built-app `node scripts/gate-3b-i-kill-driver.mjs --offline-lifecycle`: pass. Two fragments
  from the same unit, the mark-mismatch tooltip, shared selection, sibling survival on canvas
  release, and placement within 0.05 CSS px after zoom/re-render were asserted. Session switch
  removed old overlays and closed old SQLite handles; 20/20 dual-viewer Close cycles released
  workers, SQLite handles and overlays. Analysed-session Delete and Phase 2 subject deletion passed.
- The retired `scripts/measure-overlay.mjs` injection seam no longer writes synthetic boxes into the
  shipped viewer. The loopback lifecycle test exercises real committed fragments instead.
- No live provider calls or real-paper accuracy verdict. Windows teardown is untested. Gate 5
  acceptance remains pending; no Steps 6–7 work.

### v5.1 — Unified Vision refactor implemented; Gate 5 acceptance pending

Working tree, not a new commit. Both slots now use the same sequential Vision task. Continue reads
context from the adjacent same-slot SQLite commit; the projection joins by unitId, retains
per-page boxes, and reports drift only after full coverage. Owner clarifications: decisions §45.

- `npm test`: 399/399 across 35 files; `npm run typecheck` and `npm run build`: pass.
- Built-app loopback SIGKILL: eight selected pages; one committed and one in flight at kill.
  Same run resumed, seven new calls, eight successful commits, no committed-page resend.
- Built-app offline lifecycle: UI Stop/Continue, schema re-tag without new calls, both viewers
  through 20 Close cycles, slot removal and session Delete passed on this host.
- No paid calls. No real Biologi/Sejarah source-accuracy verdict, no Gate 5 acceptance, no
  advancement to Steps 6–7. [Implementation report](#archive-unified-vision-report).

### Gate 4 — session screen, explorer status, question overlay (owner-approved)

Built solo, **0 paid app-model calls**, implementation and close-out at `4c79222` from `b187f2d`.

| Item | Result |
|---|---|
| Channels added | `analysis:estimate`, `analysis:units`, `session:setPdf`, `session:removePdf`, `session:setPageRanges` — **11 analysis invokes + 3 pushes** (was 9 + 3). `analysis:rerun` deliberately **not** added: `analysis:start` already owns run identity |
| Contract §12 reconciled | Its "stored boxes are already points" was **false** and is retracted; the reader converts, per `Box.unit` (spec v4.19 §4A.28, decisions §33.1) |
| Confirmation | One dialog per Analyse press; \[Not now] never suppresses; Resume does not re-confirm; **nothing runs before an explicit Start** (decisions §33.4) |
| Overlay | Sibling of `canvasHost`; both frames exact; `null` safe box draws **nothing**; evidence bound to subject+session+**run**; stale hides without deleting |
| Defects fixed | 5, all found by this gate's own harness (missing-PDF toast spam, estimate loop, stale subject snapshot disabling Analyze, 2 leaked PDF.js workers, uncancellable estimate walk) |
| Validation | **683/683** across 50 files (default **and** serial), typecheck, build, smoke **22/22**, Phase 2 **18/18** prepared, built-app **40/40** |
| Overlay placement | worst **0.01 px** across GPU × software × forced-cleanup × real-use, through zoom/resize/scroll release |
| 20 open/close cycles | **20/20** with boxes actually mounted; 0 layers/boxes/pages/viewers/workers leaked in every configuration |
| Known limitation | An in-flight `analysis:estimate` walk is not cancelled on close — bounded to one document, never accumulates, clears itself (report §9, owner-approved) |
| NOT claimed | Windows, packaging, real-paper accuracy, live providers; software p95 still exceeds 33 ms in one configuration; Gate 5 measurements not started |

**Phase 1–2 references:** [Desktop foundations](architecture.md) and [Phase 1 recovery](phase1.md) and [Phase 2 validation](phase2.md) replace the earlier separate guides. The validation guide points to the original evidence in Git. This was documentation only; no gate advanced.

### Viewer regression fixed after Gate 3c approval (not a gate)

The v4.17 shell restyle left the question paper at **zero width**: opening a session
auto-collapses the sidebar, and the grid was `0 minmax(0, 1fr)` while the sidebar was
`display: none`, so the main column took the 0px first track. The restyle also dropped
the `.question-paper` / `.pdf-pane` / `.scheme-pane` geometry, collapsing the height
chain. Both are fixed at `bdf4f7b`, verified in the built app: page 1 paints 618×875,
the scheme pane opens, and 20 open/close cycles leave 0 viewers, 0 canvases and
0 workers.

**The measurement tools had the same problem as the app.** `test:phase2` and
`measure-viewer` still drove selectors the restyle removed, so they measured nothing —
the Phase 2 suite had fallen to **9/17** and the measurement harness hung without
printing a report. A broken harness hid a broken viewer. Both are ported and bounded
at `f9543ca`; `npm run test:phase2` is now **18/18** (three consecutive runs) and the
20-cycle leak test reports per-cycle data.

**Launch baseline now:** `npm test` **630/630** across 43 files, `test:phase2` **18/18**,
smoke **22/22**, typecheck and build pass. Phase 2's check count is 18, not the
historical 17, because the shell-reachability check was added.

**Cleanup note:** the repeated ad-hoc Electron runs left ~21 stray processes and 1,025
`/tmp/spm-*` directories behind. They were leaking into later runs and made the suite
look flaky; they are removed. Kill stray Electron processes before believing a
built-app failure.

### Shell, sidebar and schema-file work (owner directive, 2026-11-23)

Not a gate. No `src/` behaviour of the analysis pipeline changed, **0 paid model calls**.

| Item | Status | Where |
| ---- | ------ | ----- |
| Learn Harness restyle: palette, type ramp, hairlines, control shapes (greyscale default) | ✅ built | `src/app/renderer/ui/palette.ts`, `styles.css`, `pdf-viewer.css`, `WindowChrome.tsx`, `App.tsx` |
| Sidebar: `SESSIONS` + reserved `PRACTICE` rows, search, session list, `SETTINGS` pinned | ✅ built | `App.tsx` |
| `TEACHING / PRACTICE / ALL` filter removed; welcome screen shows real recent sessions and subjects | ✅ built | `App.tsx` |
| Settings → Schemas = file list + inline editor (bundled read-only, user copy shadows) | ✅ built | `App.tsx`, `schema-service.ts` |
| `schema:read` / `schema:write` / `schema:delete` (validated ids, atomic writes, 512 KiB cap) | ✅ built | `src/shared/ipc.ts`, `ipc-handlers.ts`, `schema-service.ts` |
| Bundled schemas rewritten as human-readable English; grading-rule keys **parked as comments**, not deleted (option 1) | ✅ built | `resources/schemas/*.md` |
| Tests | ✅ 15 new (`schema-service.test.ts`), 15 new (`schema-files.test.ts`, incl. the parked-keys rule) | — |
| Validation | ✅ typecheck, `npm run build` | — |

Owner decisions: [`handoff/decisions.md`](#phase-3-owner-decisions) §31. Spec: §6, §7, §16 (v4.17).
Contract: §15.1–§15.2. Shell/schema doc: [`architecture.md`](architecture.md).

### Deferred TODOs (do not lose these)

| # | Where | TODO | When |
| - | ----- | ---- | ---- |
| D1 | `docs/architecture.md` | **Resolved in Step 6.** The guide distinguishes Phase 1 listing from shipped Phase 3 analysis admission parsing and read-time re-tagging. | Complete |
| D2 | `master-spec.md` §14 (lines ~863, ~878, ~889), §20 (~line 1098), and the §23 Phase 5 row | These sections still say the grading primitive is `Judge::evaluate` with a `JudgmentRequest`. §4A.3 already records that no such export exists; the real primitive is **`classify()`** in `pi-ai@1.5.2`. **Replace `Judge::evaluate` with `classify()` in §14, §20 and §23 before Phase 5 starts** (rule 19: spec amended before the code that relies on it). §4A.3 line ~197 is *correct* — it is describing the old claim, not asserting it. | Before Phase 5 |
| D3 | `resources/schemas/*.md` | The prose body is documentation today; nothing quotes it into a prompt, and the parked grading-rule keys have no reader. Phase 4/5 uncomments `length_limit`/`matching`, `language`, `matching_policy`, `diagram_policy`, `judge` **in the commit that adds each reader**, and wires `ParsedSchema.body` into the grader prompt (spec §16). Each key has **one** reader, the grader role — the checker was removed at v4.18 (decisions §32). | Phase 4/5 |

### Checklist

| Step | Description | Status | Commit | Open questions |
| ---- | ----------- | ------ | ------ | -------------- |
| 0 | Pre-flight: spec/doc/localStorage hygiene | ✅ done | `d59e624` | — |
| 1 | Probe: hybrid analysis go/no-go | ✅ **PASS** | `fea79a5` | Residual risks listed in report; 1024 null did not reproduce |
| 2 | Spike + contract (Durable facts, IPC, config) | ✅ **contract approved** | `fdac9b1` · `c035058` · `a956281` · `5001acc` · `97f953f` (content) · `f0dfd51` (handoff consolidation) | 60 s cap medium-safety to be validated at Gate 5 (§7.1); image cap unverified against provider |
| 3 | Build (harness, analysis, schema parser) | ✅ **complete — 3a, 3b-i, 3b-ii and 3c all closed** | — | Split into 3a/3b-i/3b-ii/3c by the owner |
| **3a** | **Foundations: config, schema parser, prompt loader, roleOverrides, Harness lifecycle, agent-log** | ✅ **passed review** | `dd41073` (first round) + corrections commit | Review: `handoff/review-gate-3a.md`. Report: [`handoff/gate-3a-report.md`](#archive-gate-3a-report) |
| **3b-i** | **Vision path end to end** (renderer rasteriser, one Task per page, main-only call, validation, retries, ranges, staleness, guardrails, kill/resume) | ✅ **built + 7 correction rounds; reviewed at `105f9d9` (approve with conditions)** | see report | **0 paid calls** (owner §21.1). Digital producer, stitching, pairing, `analysis:progress`, UI all deferred (§21.4) |
| **3b-ii** | **Native/digital path + shared normaliser** (Step 3, second half) | ✅ **built + rounds 2–6 corrections; owner-approved at `3a1cb86`** | `fc7bfff` + `1942238` + `6641db4` + `379dbc5` + `c49dcb5` + `3a1cb86` | **0 paid calls.** Underline BUILT for the digital path only (§4A.21); real-body recall still NOT MEASURED |
| **3c** | **Cross-page stitching, pairing/drift, totals, `analysis:unit` + `analysis:progress`** (Step 3, third part) | ✅ **owner-approved** | Round 1 `2ee5a9c`; Round 2 `76bc3c0` | 600/600 default + serial, typecheck/build, smoke 22/22, Phase 2 prepared 17/17, focused 137/137. Built-app kill/IPC tests passed both modes; 0 paid calls. Report: [`gate-3c-report.md`](#archive-gate-3c-report) |
| 4 | UI (session screen, explorer status, overlay) | ✅ **owner-approved (PASS, one recorded limitation)** | `4c79222` | 683/683 unit across 50 files (default and serial), typecheck, build, smoke 22/22, Phase 2 18/18 prepared, built-app gate 40/40, overlay placement 0.01 px across GPU/software × cleanup/real-use, 20/20 cycles with mounted boxes and 0 leaks. **0 paid calls.** Report: [`handoff/gate-4-report.md`](#archive-gate-4-report) |
| 5 | Measure (gate) | ✅ **OWNER-APPROVED** — [sign-off](#owner-sign-off) | `210a5dc` (shipped build; hashes in report) · `f13306f` (recorded approval) | All automated checks, zero-orphan cleanup, 7/7 live commits with the target marks/joins, same-run UI Continue and Linux teardown verified. Positive live scheme-body anchor recall was not demonstrated; historical error lacks a field diagnostic. The [v4.x full result](#archive-gate-5-full-collection-report) is historical. |
| 6 | Spec housekeeping | ✅ complete | `6be425d` | D1 resolved; D2/D3 remain deferred |
| 7 | Report-only: registry check | ✅ complete | v5.6 registry report (this revision) | Phase 4 must verify its main-process Deepgram adapter; no live STT validation |

## Phase 3 runtime contract

**v5.47 amendment:** The [rasterizer optimization plan](../rasterizer-upload-plan.md) governs the local blank and isolated WebP paths. Exact opaque-white initial full-page renders produce a byte-free, request-bound local result, committed atomically with empty evidence and carried adjacent context. They count as coverage, but not Vision calls, pace samples or prompt revisions; `analysis.task.commit` records `imageCount: 0`. Only chains of selected, committed local blanks are transparent for validation and pairing. Retry preserves prior paid attempts. The normal profile remains 1600 px PNG, 3 MB cap; the main-only trial profile is 1600 px WebP Q0.90, 1 MB trial cap. Both permit one 1024 px fallback for valid over-cap images; mismatch of actual MIME/header/dimensions/digest fails before size fallback. No renderer opt-in, lookahead, or live call without separate approval. Existing references below to PNG or one call per page describe the production image path and pre-scan upper bound respectively.

**Status: implemented at `210a5dc`; Gate 5 [owner-approved](#owner-sign-off).**
This is the shipped Phase 3 runtime contract; see [progress](#phase-3-close-out) for close-out.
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
proof, see the [Gate 2 report](#archive-gate-2-report) and its [round-two audit](#archive-audit-gate-2-round2).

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

A successful Vision page retains its own transcript, raw heading evidence, unit contributions keyed by
`unitId`, and its trailing open parent ID and heading (each nullable). Keep per-page prompt hash
and source, effective provider/model and request settings, actual render settings, usage and
outcome. A proven local blank has `producer: local_blank`, null Vision metadata, carried adjacent context and empty evidence. The durable attempt ordinal is independent of actual model dispatches; preserve cumulative calls on Retry. Legacy records without the new call count retain the earlier attempt-count interpretation. Failure is a visible page result, not a successful zero-content page. The unified runtime uses `analysis-v5.sqlite`, leaving any earlier `session.sqlite` untouched. Earlier runs stay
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
   one sequential lane per slot and at most two unsettled pages across the run. Check for a settled durable page result before
   requesting a render. Do not pre-admit the next page before the current page settles.
2. Main requests the initial page raster (§8) and prepares read-only context from the immediately preceding
   physical page of the **same slot and run**, only if it was selected and committed:
   `previousOpenUnitId: string | null` and `previousSectionHeading: string | null`. Both start
   null at a slot boundary or when the predecessor is outside the selection or not committed.
3. A proven blank settles locally with the adjacent context unchanged. For an image, read the Vision prompt fresh and send one page image and that context through the configured
   `pi-ai` binding in **main**. Never pass marks, headings, IDs or other material from the other
   slot. A printed ID or new section heading on the current page takes precedence. For example,
   context `"1(c)"` / `"Bahagian A"` lets Vision attach a continued `(ii)` or `JUMLAH: 6`
   directly to `1(c)`; a continued `(b)` resolves to the applicable alphabetic ID in the same
   numbered family, not a Roman-style child of the previous alphabetic unit. Do not invent a
   parent if neither the page nor the allowed context establishes it.
4. Validate and commit the page, including its own trailing context for the next page. On
   Continue, read only the immediately adjacent same-slot committed predecessor from SQLite (never search across gaps); context must not depend on lost
   renderer memory or model conversation state. Up to two interrupted uncommitted pages are at risk
   of being sent again. Reserve recovered task IDs before waking the shared Harness. No exactly-once guarantee for an external request.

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
edge is **1600 px**. The default PNG cap is 3,000,000 encoded bytes and the isolated WebP Q0.90 trial cap is 1,000,000 encoded bytes; fallback long edge **1024 px**,
`pagesPerCall: 1`, two active slots, one unsettled page per slot and one active analysis raster. Keep the **40 s** slow warning, **60 s** hard deadline,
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
authorization. Prior attempts and blocked findings remain frozen. See the [v5.3 follow-up](#follow-up--v53-working-tree-owner-requested-rerun)
for measured outcomes and the open live anchor check. This document is not permission to send paid
requests or a substitute for owner acceptance.

## 8. Render transport and security

A separate renderer-side PDF.js reader uses the existing fixed-slot `question://` Range protocol
and never borrows the visible viewer's canvas. After successful full-resolution initial rendering (including rotation), inspect every RGBA pixel. Return a byte-free result only when every pixel is opaque white. Otherwise encode in the requested main-bound format, default PNG, and send its actual MIME and `ArrayBuffer` for one pending request at a time. Verify MIME, header, dimensions and digest before the size check; mismatch is terminal. If the valid encoded result exceeds its profile's
cap, keep the request open for one **1024 px** re-render without blank classification. If that too exceeds the cap, settle as
`image_too_large` without a provider request. Release render resources and await PDF.js loading-task
destruction on teardown. A render or open failure settles its own pending request promptly.

Keep `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` and the existing CSP.
Only main opens filesystem paths, resolves provider keys and invokes the Vision model. IPC uses
validated opaque IDs and fixed slots; no filesystem paths or secrets reach the renderer or
`agent-log.jsonl`. Log every transition and error with allowlisted metadata and redaction at write
time; do not log images, prompts, raw model output, raw reasoning or unfiltered error objects.

## 9. IPC and estimates

Retain the narrow typed IPC in `src/shared`. `analysis:requestPage` pushes a request with subject,
session, run, slot, physical page, request identity, purpose, encoding and requested render size/phase. `analysis:submitBitmap` returns
a byte-free blank or image bytes and render metadata; remove `textRuns` and points geometry from the analysis wire. Main
binds submissions and render failure reports to the pending run, page, render phase and actual
sender, rejecting stale, duplicate, unselected and already committed work. Delete both
`analysis:requestInspection` and `analysis:submitInspection` and their preload/renderer handlers.

`analysis:state` and sequence-numbered `analysis:progress` drive status; ignore stale runs and
out-of-order updates. Under spec v5.46, progress carries the active page key for each slot;
settlement in either lane leaves the other lane's active key intact. Serialize progress reads,
counter commits and publication. `analysis:page`, `analysis:unit` and `analysis:units` expose committed evidence
and the current `GradableUnit` projection, with question-page association outside the flat unit.
Keep explicit `analysis:start`, `analysis:stop`, `analysis:retryPage` and `analysis:closeHarness`;
no extra rerun channel.

`analysis:estimate` is local: validate both selected ranges with trusted PDF page counts, with
**at most one initial Vision call per selected page** before retries and before the local blank scan. On Continue, already committed and terminal failed pages
are skipped; explicit Retry targets a failed page. Estimate elapsed time from the longer slot and calls/tokens from the sum of both.
Label any time and token numbers as estimates and update with observed run pace after two eligible observations. Local blank durations do not enter the pace samples.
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

Opening a session does not start or resume work. Stop latches both lanes, acknowledges stopping,
and drains admitted tasks and finalization while preserving committed pages. A persisted
`running` or `stopping` run projects as `stopped` when there is no live runner claim or work
admission (staleness wins); retry an async status read if either activity revision changes across
it. **Continue** invokes `analysis:start` on that same current run after normal preflight, with
no new-run confirmation. **Analyze again** confirms and creates a new run; **Retry** targets a
failed page in the current matching run. Close/session switch drains both lanes and readers
without admitting another page. Explicit Continue reserves recovered IDs before the scheduler wakes.

The current run is stale when either PDF is replaced/removed or the selected ranges change.
Hide the overlay when stale; do not delete old evidence. Schema edits re-tag locally from the
committed verbatim headings, with no provider call and no page mutation. Prompt edits do not make
a run stale: compare only real Vision page hashes to the current prompt, and a re-run banner offers an
explicit new run for a mismatch. A blank-only run has no hash to compare. Neither edit auto-runs analysis.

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
read fresh on the image path and store its hash/source with the committed Vision page. Missing prompt is a visible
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

## Gate 5 verification record

The [owner sign-off](#owner-sign-off) closes the gate on the v5.3 verification record. The original v5.2 result remains blocked at that build.

2026-12-02 · Linux/X11 · v5.2 working tree based on `83093b6`, not the historical v4.x candidate. Built `out/main/index.mjs` SHA-256: `3ff537a70def999f45f0f554ee5b265d8a30f685b54ad3408d5fa2cb06665886`. No product changes or new commit in this verification pass.

## Automated suite

| Command | Result |
|---|---|
| `npm run fixtures` | Pass; both 40-page fixtures generated |
| `npm test` | 403/403, 35 files |
| `npm run typecheck` | Pass; zero TypeScript errors in node and web projects |
| `node scripts/copy-pdf-assets.mjs` | Pass |
| `npm run build` | Pass |
| `node scripts/smoke.mjs` | 22/22 |
| `node scripts/test-phase2.mjs` | 18/18 |

All seven exited 0. No test-created `spm-*` directories remained after each of those seven commands in an isolated `TMPDIR`. **Automatic temp cleanup did not fully pass:** independent reruns of smoke and Phase 2 each left one Chromium `scoped_dir*` containing a singleton socket and cookie symlink. The crash/teardown rehearsals also left Chromium temp directories and a residual profile cache. All verification workspaces, source renders, disposable profiles and opaque key copies were removed; zero verification temp directories remained **after manual cleanup**.

## Live source comparison — FAIL

Used the bundled Vision prompt, the owner's configured `asai/gpt-6.1-terra` at `medium`, and the built app's Start UI with normal main-process credential handling in disposable profiles. Compared the committed page evidence and the `analysis:units` projection with the PDF pages. The owner profile and original PDFs were not modified.

- **Selangor Biologi K2:** question physical pp.1–3; scheme printed pp.1–2 are physical pp.2–3 (cover before p.1). The initial physical scheme pp.1–2 pass committed the cover and all question pages, failed on `s:02`, and recorded 7 model attempts. The corrected printed-page selection committed **4/5** on 9 attempts; `s:02` failed `malformed_output` after all 3 attempts in both runs. `s:03` committed on attempt 3.
- **Johor Muar Sejarah K2 / Johor PG combined scheme:** question physical pp.1–2 as requested; scheme printed p.14 is physical p.15 (physical p.14 is the preceding question's `(c)`). **3/3** pages committed on 3 attempts. Question pp.1–2 cover the cover and start of Q1, not Q6. The source shows Q6 on question p.9 (4 and 8 marks); p.9 was not sent. The run tested the Q6 scheme extraction, not a Q6 end-to-end join. There were 19 app-recorded model attempts across both pairs, including the initial Biologi page-indexing run.

Values below are the **observed projection**, not backfilled from the source. `null` means no value in that projection. Anchor counts are literal tag pairs in committed scheme criteria.

| Paper | `unitId` | `questionMarks` | `schemeMaxMarks` | `scoringRule` | `criteria.length` | `<b>` / `<u>` |
|---|---|---:|---:|---|---:|---|
| Biologi | `1(a)` | 2 | null | `unknown` | 0 | No scheme evidence |
| Biologi | `1(b)` | 2 | null | `unknown` | 0 | No scheme evidence |
| Biologi | `1(c)` | 1 (source: 1 + 1) | null | `unknown` | 0 | No scheme evidence on this unit |
| Biologi | `1` (wrong attachment from `1(c)(ii)`) | null | 1 | `any_k_of_n` | 2 | 0 / 0 |
| Sejarah | `6(a)` | null (p.9 outside slice) | 4 | `any_k_of_n` | 9 | 0 / 0 |
| Sejarah | `6(b)` | null (p.9 outside slice) | 8 | `any_k_of_n` | 13 | 0 / 0 |

- **Biologi:** `1(c)` contained `(i)` and `(ii)` with fragments at `q:02` and `q:03`, but retained only one question mark instead of two. The scheme page with `(ii)` had the right one-mark cap and two alternatives, and recorded `trailingParentTotal: 6` separately from the cap. With no successful adjacent scheme commit, it attached the rubric to `1`, not `1(c)`; this is not a correct joined total or continuation. Printed bold `dua`/`two` on scheme p.1 could not be checked against a committed reply. Printed bold `satu`/`one` on scheme p.2 was not represented in the output. The sampled body did not supply a clear underlined keyword, so underline recall is untested, not a pass.
- **Sejarah:** `6(a)` returned `F1`–`F9`; `6(b)` returned `F1`–`F7`, `H4a`–`H4c`, `H5a`–`H5b`, and `H7a`, in printed order, one mark per criterion. Both preserved the printed “Mana-mana” caps. The printed stems and point labels are bold; IDs survived as structured IDs but no literal `<b>` was emitted. The scheme commit flagged `zero_anchor_scheme`. No positive bold-anchor evidence on this slice.

## Crash recovery and lifecycle — PASS on Linux

**Actual SIGKILL:** on a four-page loopback run, `q:01` had committed and the endpoint held `q:02` without returning a response. After restart, the same `run-mx5rs69l-d80d79d3` reopened as `stopped`, the `q:01` page record matched the pre-kill SQLite-backed read, and `q:02` had no record. Clicking **Continue analysis** completed all four pages with zero failures. The counting endpoint keyed calls by the request's slot and physical page number:

| Page | Before SIGKILL | After Continue | Total |
|---|---:|---:|---:|
| `q:01` (already committed) | 1 | 0 | 1 |
| `q:02` (in flight, uncommitted) | 1 | 1 | 2 |
| `q:03` | 0 | 1 | 1 |
| `s:01` | 0 | 1 | 1 |

Zero committed-page resends. Each final page record showed one completed attempt; the interrupted request is the extra **wire** call, not exactly-once delivery. The first driver run stopped before SIGKILL because its assertion used `succeeded` instead of the actual page status `committed`; the corrected driver produced the measurement above.

**Close and Delete:** `fixtures/40-scan.pdf` in the question pane and `fixtures/40-text.pdf` in the scheme pane both painted after scrolling to pages 20 and 40. At page 40, scroll offsets were 32,231 and 6,132 CSS px respectively. Close after analysis drained **4→0** CDP workers and **3→0** SQLite file descriptors. A probe requiring only one worker immediately after analysis timed out; that is not the measured post-Close or post-Delete state. On reopen, opening the scheme added one viewer worker (**1→2**); Delete reduced both to zero (**2→0**, one per pane). Delete also drained **3→0** SQLite descriptors, removed the session folder, and preserved the fixture hashes. **0 `EBUSY`/`EPERM`** in main logs and Electron stderr; Windows not tested.

**Disposition:** Acceptance is blocked by live extraction accuracy and incomplete automatic temp cleanup. No Phase 4, Phase 5, or Steps 6–7 work. Await owner disposition; a full Sejarah Q6 join would require authorizing question p.9 instead of the requested slice.

---

## Follow-up — v5.3 working tree (owner-requested rerun)

2026-12-02 · Linux/X11 · base `83093b6`. The v5.2 record above is unchanged. Built main SHA-256 `129c7184a4f04c810943ef85e0a081508c9ce4d5171c93561aa5533173785a9c`; bundled Vision prompt SHA-256 `298b03d4817a53d297f125b912b9740f046bd454bb70b64da15b993ca229011a` on all seven commits. No new commit; the candidate includes the pre-existing unified Vision working tree.

### Diagnosis and changes

- The original three attempts at `s:02` were classified `malformed_output`. The historical record has no raw rejected replies or field-level failure, so the exact rejected value or check cannot be recovered. The former prompt showed `questionMarks: 2` in its only example and told scheme output to null `box` and `questionText`, but not `questionMarks`. It also left unlabeled bilingual point IDs and a complete Roman row at a page boundary ambiguous. Made those requirements explicit; did not relax the validator. The app now logs the failing schema check on retries and terminal failure without logging reply content, values, parser messages, or keys. The fresh `s:02` validated on attempt 1, which establishes recovery on this run, not which check rejected the historical replies.
- The old projection kept only the first non-null question allocation. It now adds newly printed page-local allocations from continuation fragments, with regression coverage for `1(c)(i)` + `(ii)` and an unmarked fragment. Scheme caps still require printed unit-level evidence, not child sums. Context still comes only from the adjacent committed same-slot page.
- Traced `criteria[].text` through validation, durable storage and projection: nothing strips `<b>` or `<u>`. A regression sends both literal tags through validation and checks preservation in stitched criteria. The prompt now shows a mixed bold/underline micro-example and distinguishes styled answer words from plain/italic text, labels and repeated stems.
- Both E2E scripts now own the Electron profile **and** Chromium's process temp directory under one disposable root. The shared `finally` closes the child process before removing the root with busy-file retries. No app security setting, retry cap, dependency or extraction path changed.

### Automated suite and temp audit — PASS

| Command | Result | Leftover paths in isolated `TMPDIR` |
|---|---|---:|
| `npm run fixtures` | Pass; two 40-page fixtures | 0 |
| `npm test` | **405/405**, 35 files | 0 |
| `npm run typecheck` | Pass | 0 |
| `node scripts/copy-pdf-assets.mjs` | Pass | 0 |
| `npm run build` | Pass | 0 |
| `node scripts/smoke.mjs` | **22/22** | 0 |
| `node scripts/test-phase2.mjs` | **18/18** | 0 |

Each required command ran with a fresh isolated `TMPDIR`, `TMP` and `TEMP` and `NODE_DISABLE_COMPILE_CACHE=1` so the Node compile cache did not count as test output. An earlier fixture-only run with the compile cache enabled left `node-compile-cache` (no Electron was launched); the isolated fixture rerun left nothing. Both E2E scripts were also rerun in fresh isolated directories. A Phase 2 run with a nonexistent source intentionally failed before launch and cleaned the root. No new `spm-*` or `scoped_dir*` orphans remained; the unrelated `scoped_dirtr03KJ` in global `/tmp` predates this run and was not removed.

### Live source comparison — marks and joins PASS; anchor acceptance open

Started through the built app UI using the owner's configured **`asai/gpt-6.1-terra` / `medium`** and normal main-process credential handling in a disposable profile. Original PDFs verified byte-identical; the owner profile was not changed. Biologi question physical pp.1–3 and scheme printed pp.1–2 (physical pp.2–3): **5/5 committed, 5 attempts**. Sejarah question physical/printed p.9 and scheme printed p.14 (physical p.15): **2/2 committed, 2 attempts**. No validation retries or deadline cutoffs. `q:09` emitted one slow warning and committed at 47.061 s.

Values in this table come only from committed `analysis:units` data; no value is backfilled from the source. Counts are literal tag pairs in `criteria[].text`. Includes adjacent units extracted from the selected pages so slice-boundary drift is visible.

| Paper | `unitId` | `questionMarks` | `schemeMaxMarks` | `scoringRule` | `criteria.length` | `<b>` / `<u>` |
|---|---|---:|---:|---|---:|---:|
| Biologi | `1(a)` | 2 | 2 | `sum_all` | 2 | 0 / 0 |
| Biologi | `1(b)` | 2 | 2 | `sum_all` | 2 | 0 / 0 |
| Biologi | `1(c)` | 2 | null | `any_k_of_n` | 3 | 0 / 0 |
| Biologi | `2(a)` | 2 | 2 | `sum_all` | 2 | 0 / 0 |
| Biologi | `2(b)` | null | 1 | `unknown` | 1 | 0 / 0 |
| Sejarah | `6(a)` | 4 | 4 | `any_k_of_n` | 9 | 0 / 0 |
| Sejarah | `6(b)` | 8 | 8 | `any_k_of_n` | 13 | 0 / 0 |
| Sejarah | `6(c)` | 8 | null | `unknown` | 0 | 0 / 0 |

- **Biologi:** `q:02` had `1(c)` at 1 mark and `q:03` had its continuation at 1 mark; both boxes were retained and the projected allocation is 2. `s:02` committed `1(a)`, `1(b)` and `1(c)` with `openUnitAtPageEnd: "1(c)"`. `s:03` committed `(ii)` under `1(c)` with `isContinuation: true`. SQLite recorded `parentTotalMarks: {"1": 6}` and no root `1` gradable unit was emitted. `1(c).schemeMaxMarks` stayed null: the scheme prints a one-mark cap for each Roman child, no cap for the alphabetic unit, and the `Mana-mana 1P\nAny 1P` selection applies only to `(ii)`. The flat projection retains that instruction and rule; it is not evidence of an any-one cap for all three criteria. `2(b)` was `scheme_only` at the slice boundary.
- **Sejarah:** `6(a)` joined 4/4 with `F1`–`F9`, and `6(b)` joined 8/8 with `F1`–`F7`, `H4a`–`H4c`, `H5a`–`H5b`, and `H7a`, in source order and all one mark apiece. The app returned `Mana-mana 4 x 1` and `Mana-mana 8 x 1`. `6(c)` was `question_only` because its scheme page was outside the selection.
- **Anchors:** all three marking-scheme pages carried `zero_anchor_scheme`. On sampled Biologi pages, bold `dua`/`two` and `satu`/`one` are in scoring descriptors above the answer points; the descriptors were not output in criteria. On Sejarah p.14 the stems, point labels and some mark labels are bold, but the answer phrases are plain. A bold point ID is not an answer keyword. No clear underlined answer keyword was present in either slice. The offline round trip proves tag preservation given tags; the live run did **not** establish positive anchor recall. No tags were added after extraction to make the count pass.

### Fresh crash recovery and viewer lifecycle — PASS on Linux

On a four-page loopback run (`run-mx5stphw-cd6f8eda`), the built app was SIGKILLed after `q:01` committed while `q:02` was held by the endpoint. The reopened UI offered **Continue analysis** on the same run. `q:01` matched its pre-kill page read, `q:02` was uncommitted, and the endpoint saw `[q:01, q:02]` before kill and `[q:02, q:03, s:01]` after Continue. Final **4/4 committed**, zero failures, no committed-page resend.

Before both Close and Delete, `fixtures/40-scan.pdf` and `fixtures/40-text.pdf` both painted at pages 20 and 40. Close drained CDP workers **4→0** and SQLite descriptors **3→0**. Delete on the reopened analysed session drained workers **2→0** and SQLite descriptors **3→0**, removed only the session folder, and left both fixture hashes unchanged. **0 `EBUSY`/`EPERM`**; Windows untested. The disposable live and offline verification profiles and their temp directories were removed.

**Disposition at the time of the rerun:** Biologi scheme validation/continuation, both question mark joins, automatic isolated temp cleanup, UI recovery and teardown were verified. The slices did not demonstrate positive live `<b>`/`<u>` recall, and the exact historical rejected field was unknown. No whole-paper verdict; verification stopped for owner sign-off.

## Owner sign-off

2026-12-02 · The owner explicitly approved Gate 5: “Approved—I am signing off on Gate 5 now.” The accepted implementation is `210a5dc`. This closes the gate without changing the raw live table or recasting the anchor limitation as a pass. No Phase 4 work or Phase 3 Steps 6–7 were started in this sign-off.

**Pre-commit cleanup correction:** The first isolated Phase 2 audit checked `TMPDIR` but missed a fixture written relative to the repository by the subject-delete re-seed. Removed the orphan and gave the session- and subject-delete checks separate fixtures seeded under the disposable profile. Both checks now verify that the viewer was open before teardown. With the main build and prompt digests unchanged, re-ran all six required commands: **405/405** unit, typecheck, asset copy, build, **22/22** smoke and **18/18** Phase 2 passed. Each isolated temp directory was empty, and no repo-local fixture was re-created. No further live calls.

## Phase 3 owner decisions

The numbered decision text below is retained, with relocated links, from the previous
owner-decision ledger. Its early version history and implementation statements are
historical; later decisions and the master spec supersede conflicting earlier rules.
Phase 4 decisions §§47–52 remain in [the active decision ledger](handoff/decisions.md).

## Version history — why the spec is now v4.7

Read this before the decisions; it explains what changed and when.

| Version | Commit | Change |
|---|---|---|
| v3.9 | `a0fd94e` | Phase 2 close-out (pre-Phase 3 state) |
| **v4.0** | `d59e624` | Gate 0 pre-flight: §4A.10–4A.13 added (definition of "released", Phase 2 memory/frame-time as measurements only, app-language contract, `pdftotext` as a developer instrument) |
| **v4.1** | `34bd9d4` | Owner clarification: sections are paper-specific, never universal; Sejarah K2 is A/B only; the Muar question + PG-labelled K1/K2 scheme are the intended pair, and K1 multiple-choice answers must not enter K2 totals |
| **v4.2** | `e0d2fc2` | Owner: both PDFs initialise at session creation (supersedes "analysis is NEVER automatic" for initial creation); LearnHarness recorded as an approved reference with AGPLv3 obligations |
| **v4.3** | `3d32470` | Owner: option-2 boxes (no distant marks label inside the box); answer-scheme **bold** is the primary anchor and cover/header underlines are not a gate blocker; source-sharing intent |
| **v4.4** | *(never committed under that number)* | Owner: exclude duplicated `J :`/`K :` response labels from geometry while keeping the diagram's own labels — see the correction below |
| **v4.5** | `fea79a5` | Gate 1 pass; §4A.17 (output contract, line-wise headings, rasterisation ownership), §4A.18 (Gate 1 result), §4A.3 corrected to `classify()`, §4A.3b (`pi-listen`) |
| **v4.6** | `97f953f` | Gate 2 fix 2: one staleness definition, `imageBytesCap` 3 000 000 B, 14 channels, §4A.19 contract amendments |
| **v4.7** | `f76f15b` | Gate 2 approved (caveats §18); vision-first Step 3b split and two guardrails (§19); §4A.19 extended |

**The v4.4 gap is real and is disclosed, not tidied away.** During the J/K work I
edited the version string to `4.4` in the working tree, then in the same session
bumped it straight to `4.5` when writing the Gate 1 changelog. `grep` over every
commit confirms **no committed state ever carried `**Version:** 4.4`**. The J/K
decision itself was written into the spec body and its changelog under v4.2/v4.3
wording, so the **content is committed**; only the version *label* skipped a
number. The lesson is in §13.

**What "§4 backdated" meant — and why I am not using that phrase any more.** In my
Gate 1 summary I wrote "§4 backdated". That was imprecise and is retracted. What I
actually did was update **three places in the same commit**: the §4 Tech Stack
table row for the grading primitive, the §14 "Judge API" warning, and rule 18 in
§22. None of them was backdated in the sense of falsifying history. The reason
they all had to change is the `classify()` finding (§11): §4A.3 had asserted that
no *equivalent* to the Judge API existed, and that assertion was false, so every
sentence that repeated it became wrong at once. The correct description is
"**corrected a spec claim in the same commit as the evidence, across §4/§14/§22**",
which is exactly what rule 19 asks for. Current wording in the spec says
"Corrected 2026-11 (Phase 3 handoff, rule 18)" and does not claim retroactive
history.

---

## 0. Gate 1 outcome (context for the decisions below)

Final closure probe, `asai/gpt-6.1-sol` at preset `high`, prompt
`tmp/probe/final-vision.md`, real pages from `paper-pdfs/`:

| Check | Result |
|---|---|
| Scheme-body bold anchors | Biologi 2/2, scanned Sejarah 3/3, both resolutions, 0 invented |
| Typed marks | criterion / maximum / selection_instruction separated; Biologi maxima 2/2/1 (not 4/4/2); Sejarah 1(a) selection + `[2 markah]` maximum; 1(b) 15 criteria with **null** maximum (not invented) |
| J/K geometry | `2(a)` box ends above the repeated `J :`/`K :` response labels; diagram labels stay inside; no `geometryConflicts` |
| Parent grouping | no standalone roman/F-H-P/furniture blocks |
| Stitch check (throwaway) | `1(c)(i)` + `1(c)(ii)` → one parent, observed total 2; idempotent, order-independent, continuation-flag independent |
| Native structure | 71/71 items once, 0 unknown/duplicate/omitted |
| **1024 null values** | **did not reproduce** with the current typed prompt: 2 and 1 populated |

**Correction to an earlier report in this session:** the claim that
`final-bioq-diagram-lo-02-retry1` was "aborted" was wrong. It completed
(51.556 s) and returned `value: null`. The failure was reproduced twice at 1024
against an earlier prompt revision. It resolved only when re-run against the
current typed prompt (§0 table below).

Residual risk carried forward, not blocking: no sampled scheme page contains
genuine **body** underlines, so `<u>` recall in scheme bodies is **unmeasured**
(not zero, not proven). Decorative cover/header underlines are out of scope by
owner decision (v4.3).

### Re-run measurements (seconds per page, physical page index 2 = printed page 3)

Same prompt, same model/effort, one call each.

| Long edge | Pixel size | Seconds | In / out tokens | Marks returned |
|---|---:|---:|---:|---|
| 1024 | 681 × 1024 | **36.608** | 6898 / 1305 | 1(b)=2, 1(c)=1 ✔ |
| 1600 | 1064 × 1600 | **34.051** | 8094 / 1235 | 1(b)=2, 1(c)=1 ✔ |
| 2048 | 1362 × 2048 | **41.938** | 9356 / 1566 | 1(b)=2, 1(c)=1 ✔ |

An early 2048 call was rendered from physical page 3 by mistake and is **not**
part of this table; it was deleted rather than reinterpreted. No endpoint cost was
reported on any call (`totalFromProvider: false`), so none is quoted.

---

## 1. Output shape: one shared normalisation for both paths

**Decision (owner).** The PDF-native path and the vision path both produce the
**same** `PageAnalysis` shape. The native path does **not** have to emit
`parentNumber` / `subpart` / `sectionTag` / `stimulusRefs` / continuation flags
itself: it emits ID-only structure, and a **single shared host step** normalises
both producers into the common shape.

**Consequences.**
- One normaliser module used by both paths; not two parallel converters.
- Native input remains `{bodyItemIds, markItemIds, totalItemIds, sectionItemIds,
  unassignedItemIds}` (proven: 71/71, 0 duplicates).
- Normalisation is deterministic and idempotent, so it can be re-run on committed
  page data without re-calling a model.
- The proven Python normaliser (`tmp/probe/final-audit.py`) is a throwaway
  reference only; the product version is TypeScript in main.

---

## 2. Heading matching: line-wise, either line may match

**Decision (owner).** `heading_pattern` accepts `string | string[]`. Matching is
**line-wise** against the raw heading text: a multi-line heading such as
`"Bahagian A\nSection A"` is split into lines, and **any single line** may match
any pattern. Case-insensitive; extra whitespace tolerated and collapsed.

**Consequences.**
- `heading_pattern: "Bahagian A"` matches `"Bahagian A\nSection A"`.
- A list (`["Bahagian A", "Section A"]`) also works; both forms behave identically
  on single-line papers, which is the backward-compatible case.
- A **bilingual-heading test is mandatory** (two-line heading × one-line pattern;
  two-line heading × list; non-matching line).
- Zero hardcoded section names: `Bahagian` appears only in schemas and test data,
  never in interpreter logic (rules 3/4).
- Papers with no heading still tag `unspecified`.

---

## 3. Null mark values: page error, never a guess

**Decision (owner).** A mark observation whose printed `label` exists but whose
`value` cannot be parsed is a **page error**:
- Retry up to the configured cap.
- If retries are exhausted, the page **settles visibly as failed**.
- A guessed value is **never** committed.
- Failed pages can be **re-run on their own**, without re-paying for committed pages.

**Scope (owner, explicit).** This rule applies to marks read from the **question
paper AND the marking scheme**. Neither source may commit a guessed number; a
null in either settles as a page error after the retry cap.

**Consequences.** Analysis may legitimately finish as complete-with-failures rather
than complete; the explorer icon and session screen must show that honestly. This
drives the analysis status model in Gate 2 (§9).

---

## 4. Rasterisation: renderer, separate instance, one page at a time

**Decision (owner).** Page images for analysis are produced **in the renderer**,
using a **separate** PDF.js instance. It must **never** use the visible viewer's
canvases. **One page at a time.** Memory must be **measured**.

**Consequences and open details for Gate 2.**
- The visible viewer keeps its own document, worker and canvases (Phase 2 rule:
  the two viewers stay independent; this is effectively a third, analysis-only
  instance).
- Page bitmap → main travels as a bounded transfer; size cap and resolution live in
  the config module.
- Memory measurement is a Gate 2 deliverable with numbers, reported like the
  Phase 2 memory results (measurements; no invented target).
- `@napi-rs/canvas@1.1.1` exists only as an optional transitive dependency of
  `pdfjs-dist`; this decision does **not** adopt a main-process native rasteriser.

---

## 5. `agent-log.jsonl` stays in Phase 3

**Decision (owner).** `agent-log.jsonl` is Phase 3 scope (rule 13). The logger
comment assigning it to Phase 5 was **wrong and has been fixed** in this phase.

**Consequences.** Per-session log sink, appended for every Task transition, redacted
at write time, surviving crash. The log *panel* remains out of scope.

---

## 6. Rename analysis fields rather than weaken redaction

**Decision (owner).** The redaction rule stays exactly as it is. Analysis payload
field names that would collide with `SECRET_KEYS` are **renamed**.

**Consequences.** `key` is in `SECRET_KEYS`. Computed property keys are not
redacted, so values survive — but a field literally named `key` is a trap because
its *value* is replaced with `[REDACTED]`. Use unambiguous names: `boxId`,
`unitId`, `sectionId`, `observationId`, `figureId`. No exceptions added to the
redaction list; `logger.ts` now documents this at the list itself.

---

## 7. Build `roleOverrides` as documented

**Decision (owner).** Implement the per-subject override as described in the
[provider guide](architecture.md#providers-schemas-and-shell): use
`subject.roleOverrides[role]` if set, else the global assignment.
**"Use global (default)" clears the override** and never copies the value.

**Consequences.** The field is documented but absent from every type and store —
the code is behind the doc. Add it to `SubjectSettings`, normalise it defensively
like `customModels`, and resolve in main at task-invocation time. No default model.

---

## 8. Optional provider blocking, and local CRUD staying writable

**Decision (owner).** A missing provider, a missing vision model, a missing PDF or
an invalid schema **does not block** creating, importing, renaming, editing or
deleting subjects and sessions. It blocks only model-backed work: **Analyze is
disabled with the reason shown**, while import and remove still work.

**Consequences.**
- Session creation still succeeds with no provider; the session is saved locally
  (see §10 on initialisation) and shows a blocked/pending reason.
- This matches rule 21 and §20's "no provider required to create or edit".
- No silent model selection and no default model may be introduced to "unblock" it.

---

## 9. Marks: the scheme already prints maximum marks

**Decision / clarification (owner asked; answered in design, adopted).** The scheme
usually prints the maximum itself (Biologi's `Jumlah`/`Total` column), so a maximum
must be **extracted and classified**, never invented.

**Consequences.**
- Separate **question allocation** (question paper) from **scheme maximum**
  (scheme's explicit total cell) from **criterion marks** (individual points) from
  **selection instructions** ("any two").
- The question paper's marks may be passed as **read-only context** to scheme
  analysis to help association, but must **never overwrite** a conflicting printed
  scheme maximum.
- Criterion values and their total are never summed together. Sejarah 1(b) prints 15
  criteria and no cap, so its maximum is `null` — correct behaviour, not a failure.
- Where the two sources disagree, preserve both and flag the mismatch.

See also `docs/pdf-initialization.md`.

---

## 10. Session-create initialisation

**Decision (owner, v4.2).** Both PDFs are read/initialised **when a new session is
created**, not only on a separate initial Analyze click. This supersedes the
original Phase 3 prompt's "analysis is NEVER automatic" **for the initial
creation step only**.

**Consequences.**
- Order: copy both PDFs → write the manifest → initialise (question, then scheme).
- Still **not** automatic on every open: opening a session must not silently pay to
  re-analyse everything. Explicit re-run creates a new analysis.
- No provider at creation time → the session is still created and shows a blocked
  reason (§8).
- Progress, Stop/resume, committed pages and explicit re-run all remain.
- Replacement of PDFs and handling of pre-existing uninitialised sessions are Gate 2
  lifecycle details.

---

## 11. Question boxes: option 2, and the J/K exclusion

**Decision (owner, v4.3 → J/K follow-up).**
- **Option 2:** one rectangle per question fragment encloses the question text and
  its **own** diagrams; a **distant marks label may stay outside** the box and is
  kept as mark metadata. This supersedes the original brief's "box includes its
  `[marks]` label".
- **J/K exclusion:** where diagram labels are repeated as response-only labels
  beside answer-writing lines (`J :`, `K :`), the **repeated copies are excluded**
  from the box geometry, because the labels are already present inside the diagram.
  The diagram itself, **including its own labels, stays inside the box**.
  Transcript text may retain the response labels as source text.

**Consequences.**
- Answer-writing lines are never inside a box.
- Shared stimuli across different alphabetic units stay outside individual boxes and
  are linked by stimulus id.
- This is a safe rule generally: exclude labels whose only function is to introduce
  a response line when the same label already appears in the enclosed diagram.

---

## 12. Formatting anchors: bold first

**Decision (owner, v4.3).**
- **Bold in answer-scheme content is the priority** for grading anchors.
- Missing underlines on covers/headers are **not** a grading-anchor failure and do
  **not** block acceptance.
- Genuine underlined spans in the **answer-scheme body** remain in scope; the owner
  did not remove that requirement. It is simply unmeasured so far (§0).
- Underline detection on the native/digital path is still unbuilt.

---

## 13. Variable or absent sections; the Sejarah pair

**Decision (owner, v4.1).**
- Section **names and counts are paper-specific**. Never assume A/B/C, never require
  headings to exist, never hardcode heading text in application code.
- Papers with no headings are tagged `unspecified`.
- The supplied Sejarah K2 has **Bahagian A/B only** (no C). Biologi's A/B/C is not a
  universal contract.
- The supplied **Muar K2 question PDF + PG-labelled combined K1/K2 scheme are the
  intended pair**. K1 multiple-choice answers must be **excluded** from K2 alignment
  and mark totals, even where question numbers overlap. This does not add Paper 1
  support.

---

## 14. Spec findings recorded now, built later (rule 19)

### 14.1 The "Judge API" exists, named `classify()`

Verified directly in `@earendil-works/pi-ai@1.5.2` `dist/types.d.ts`:
`ClassifierScoreQuestion` / `ClassifierChoiceQuestion` / `ClassifierBoolQuestion`;
`ClassifierChoiceAnswer { probabilities, confidence }`;
`ClassifierBoolAnswer { probability }`;
`ClassifierContext { state, images?, questions }`;
`ClassifierResult { answers, usage?, stopReason }`.

§4A.3 had said no "Judge, JudgmentRequest, **or equivalent**" exists. The first two
clauses hold; **"or equivalent" was false**. Consequences: (a) the primitive Phase 5
needs does ship in a pinned dependency; (b) `classify()` is a **separate classifier
model surface**, not the chat models role routing selects, so Phase 5 must decide
how to bind a classifier-capable model; (c) **nothing is built on it in Phase 3**.

### 14.2 `pi-listen` exists

`npm view pi-listen` → `1.0.3`, published 2026-03-12, maintainer `engaze`, repo
`github.com/codexstar69/pi-listen`, described as "Voice input, first-run onboarding,
and side-channel BTW conversations for Pi". Published once in 2026-03; absent from
this repo's dependency tree.

**Unverified:** exported API surface, whether it wraps Deepgram, license, and
whether it belongs in main or the renderer. Phase 4 must read its real exports and
pin the exact version before building. **Nothing is built on it in Phase 3.**

### 14.3 LearnHarness is an approved reference

`~/Projects/Learn` is an owner-approved source reference for agent setup
(`docs/learnharness-reference.md`). It is **AGPLv3**; the owner intends to share
SPM's source and accepts the copyleft direction. No substantive Learn source has
been copied. Any future reuse must preserve provenance, notices and the applicable
source/license obligations. Learn's PDF reader produces a teaching brief, not an
exact scheme transcript, so it is not a drop-in for this phase.

---

## 15. Process lessons (not decisions, but binding on how work is reported)

1. **Version strings must be committed in step with changelog entries.** v4.4 existed
   only in an uncommitted working tree; that is why the version sequence has a gap
   (§0). Commit a version bump in the same commit as the change it describes.
2. **Do not describe an edit as "backdated"** unless history was actually rewritten.
   Say which sections changed and why.
3. **Report retries and failures with their real outcome.** The `-retry1` call was
   misreported as aborted; the correction is recorded in §0.
4. **Check which physical page a sample came from** before quoting it. One XL sample
   was the wrong page and was deleted rather than reinterpreted.

---

## 15b. Gate 2 owner decisions (fix round after the audit)

These five are **owner decisions**, made in the Gate 2 fix message. They supersede
the corresponding assumptions in [`../phase3-contract.md`](#phase-3-runtime-contract)
§18. Recorded here before the contract is amended, per rule 19.

### 15b.1 Model-call timeout: hard limit 60 s, warning at 40 s

**Decision (owner).** A model call has a **hard 60 s limit** and a **slow-endpoint
warning at 40 s**. These numbers are fixed; they are not to be re-derived.

**Measured consequence, stated in the contract as required.** Of the 31 measured
Gate 1 image calls for `asai/gpt-6.1-sol`:

| Threshold | Calls exceeding it | Of which at `high` thinking |
|---|---:|---|
| **> 40 s** | **18 of 31** (58%) | 18 of 18 |
| **> 60 s** | **9 of 31** (29%) | 9 of 9 |

Every call above 40 s in that 31-call set was a `high`-thinking call. The slowest
**sub-40 s** call inside that same set is **36.974 s**.

**The premise is only partly evidenced, and must not be overstated.** The
`medium`/`low` evidence is **three calls**, not a distribution:

| Call | Level | Seconds | Over the 40 s warning? |
|---|---|---:|---|
| `time-med-p3` | medium | 22.062 | no |
| `time-low-p3` | low | 25.903 | no |
| **`time-med-bios-p2`** | **medium** | **40.943** | **YES** |

So a `medium` call **did** exceed the 40 s warning (40.943 s). The 60 s cap therefore
**presumes** medium-or-lower and is **not proven safe at medium**: at `high`, 9 of 31
calls would be killed and re-paid; at medium, one of the three measured calls tripped
the warning and none reached 60 s, but n=3 cannot establish a rate. **The 60 s limit
is to be validated at Gate 5**, not asserted here.

**Gate 5 must measure** (added to the Gate 5 plan):
1. the **share of pages that time out** at the default thinking level, on a real
   30+ page scanned paper;
2. **marks and bold recall at medium vs high**, page by page, on the real papers;
3. **analysis and the open viewer running together in one renderer** (memory and
   timeout interaction), since both previously measured in isolation only.

This supersedes the 600 s value in contract §6. The earlier justification (6.8× the
observed 88.771 s maximum) is retained as the reason the old number existed, not as
a live setting.

### 15b.2 Time estimate: p50-p95 before start, live pace after first pages

**Decision (owner).** Before starting, the Analyze screen shows a **p50-p95 range**.
After the first pages complete, that range is **replaced by an estimate derived from
the observed live pace** of the current run. Cost stays `null` unless the endpoint
reports pricing. This supersedes contract §11's static range only.

### 15b.3 K1 unsupported; per-slot page ranges; stale on change

**Decision (owner).**
- **K1 (Paper 1, multiple choice) is unsupported and skipped.** No K1 detection and
  no hardcoded K1 labels in code — this is a *scope* statement, not a new feature.
  The earlier §13 rule that PG-labelled K1 answers must be excluded from K2 totals
  still stands, implemented by the owner's page selection, not by label guessing.
- **Per-slot "pages to analyse" setting** on the session screen, one for the question
  slot and one for the scheme slot. **Default: all pages.** Accepts ranges (`5-12`)
  and lists (`5-12, 14`).
- Stored in the **session manifest**, not in renderer state.
- Pages **outside the selection are never rasterised and never sent to a model** —
  the saving is real, not cosmetic.
- **Changing the selection makes the analysis stale** (§9 staleness), because the
  committed page set no longer matches the requested one.
- **Pairing verification and mark totals use only the selected pages.**
- Validation: every index must be **inside the page count**, and an **empty
  selection is rejected**. No silent clamping.

### 15b.4 One confirm dialog before the first analysis

**Decision (owner).** Session creation shows **one** confirm dialog before the first
analysis, containing:

| Field | Content |
|---|---|
| Page counts | pages **selected** per slot (after 15b.3), not total pages |
| Estimated time | the **p50-p95 range** (15b.2) |
| Model | the effective vision model's display name |
| Cost | a cost line, showing **"cost unknown"** when the provider reports none |
| Actions | **[Start analysis]** and **[Not now]** |

[Not now] keeps the session, leaves the **red** icon, and leaves **Analyze**
available. All dialog text goes through the shared language module
(`src/app/renderer/i18n.ts`) in **English and Bahasa Melayu**. Draft wording:
"Analyse this paper now? … may cost money."

This **amends v4.2 / §10's "both PDFs initialise at session creation"**:
initialisation now begins only after [Start analysis]. [Not now] is a first-class
outcome, not an error.

### 15b.5 YAML library: `yaml@2.8.1`, exact-pinned

**Decision (owner), conditional on the registry check.** `yaml@2.8.1`, exact-pinned.
Registry confirmed before adoption:

| Check | Result |
|---|---|
| `npm view yaml@2.8.1 version` | **2.8.1** — exists |
| `npm view yaml@2.8.1 license` | **ISC** |
| Dependencies | **none** (`deps: none`) |
| Unpacked size | 683.0 kB |
| Licence compatibility with AGPLv3 distribution | **Compatible.** ISC is permissive and one-way compatible with the GPL family: it imposes no copyleft, adds no obligation to the AGPLv3 work, and its notice may be preserved alongside AGPLv3. No conflict with the owner's source-sharing intent (§14.3). |

`yaml` is **not installed yet**; it is added in Step 3, exact-pinned, when the
parser is written. `js-yaml@4` was the alternative and is no longer needed.

### 15b.6 `imageBytesCap` = 3 000 000 B, with one re-render, then a visible error

**Decision (owner).** The per-page image cap is **3 000 000 B, fixed**.

| Situation | Behaviour |
|---|---|
| Render ≤ 3 000 000 B | send as-is |
| Render > 3 000 000 B | **re-render once** at a lower long edge (the lower value lives in the config module and is justified there) |
| Still > 3 000 000 B after that one re-render | the page settles as a **visible error `image_too_large`** — no third attempt, no silent skip |

**Why 3 000 000 and not 1 500 000.** The measured real-page maximum is **875 208 B**
(Biologi question paper at 1600 px long edge), so 3 000 000 is **3.43×** the largest
real render — real headroom, not a squeeze. The previous 1 500 000 cap would have
rejected pages of a heavily scanned paper, which render up to **1 742 334 B** in the
`40-scan` fixture; 3 000 000 clears that by **1.72×**.

**Provider per-image limit: checked, and none is reported.** The configured provider
(`serveras.click/v1`, id `786b1d2b…`) exposes `GET /models`, and the discovered model
records for `asai/gpt-6.1-sol` carry `contextLength: 1050000`, `inputModalities:
["text","image","file"]` and **no per-image byte limit field**. `DiscoveredModel` in
`src/shared/types.ts` has no field for one either. So the app cannot discover a
provider cap and must not invent one: the local 3 000 000 B cap is the only enforced
limit, and if a provider later rejects an image the taxonomy code is
`server_error`/`bad_response`, not a guessed size.

### 15b.7 Staleness has exactly ONE definition

**Decision (owner).** There is one rule, stated once:

```
stale  ⟺  a PDF was replaced or removed
        ∨  the per-slot page range changed
```

Nothing else makes an analysis stale.

| Change | Stale? | What happens instead |
|---|---|---|
| **PDF replaced or removed** | **Yes** | icon red, overlay hidden, old data kept until a new analysis commits |
| **Per-slot page range changed** | **Yes** | same |
| **Schema edited** | **No** | re-run the **host normaliser locally on committed pages** — deterministic, idempotent, **no model call**, no re-payment. Section tags are re-derived from the new schema and the committed page text. |
| **Role prompt edited** | **No** | each committed page already records its own `promptHash` and `promptSource`, so the difference between pages is visible; a **banner** offers a re-run. The app never re-runs by itself. |

This supersedes the earlier wording in contract §10.1 that listed "schema/role change"
as a staleness trigger, which contradicted §10.2, and the earlier "schema edit is
flagged at grading time" note, which was vaguer than the owner's decision.

---

## 16. What this handoff does *not* decide

Items this section used to list as undecided have since been decided in §15b; they
are removed here rather than left contradicting it.

**Now decided, see §15b:** timeout and slow warning (§15b.1) · estimate display
(§15b.2) · page selection and K1 scope (§15b.3) · confirm dialog (§15b.4) · **YAML
dependency — decided: `yaml@2.8.1`, exact-pinned** (§15b.5) · **image size cap —
decided: 3 000 000 B with one re-render then `image_too_large`** (§15b.6) ·
**staleness — one definition** (§15b.7) · whether a session's Harness opens on
selection (decided: on session selection, closed before delete — contract §16b).

**Still not decided here (they are mine to justify in the config module, not owner
choices):** rasterisation resolution, concurrency, retry cap, backoff base/cap,
low-confidence threshold, `digitalTextRunMin`, restart cap. Each carries a measured
justification in contract §6.

**Still genuinely open:**

- **Cost estimation** beyond "only when the endpoint reports pricing, never
  invented". All Gate 1 calls reported no cost, so the UI shows "cost unknown".
- **The real analysis timeout rate.** The 60 s limit is to be validated at Gate 5;
  the medium/low evidence is three calls (§15b.1).
- **Whether `yaml` is installed.** Decided and registry-verified, installed in Step 3.

## 17. Known hazards carried into Gate 2

1. `Harness.open` must be closed before `rm -rf` of a session/subject (same EBUSY
   class as Phase 2 PDF handles); today deletion is a bare recursive remove.
2. No double-open guard exists for a session's storage; one is required (§4A.7).
3. `logger.ts` redaction includes the generic `key` — see §6.
4. `resources/schemas/*.md` are all 0 bytes and `resources/agents/` does not exist;
   both must be authored before the parser and prompt loader have inputs.
5. The native path is proven only through a throwaway Python normaliser (§1).
6. `<u>` recall in scheme bodies is unmeasured (§0).
7. No progress-streaming IPC exists; `notify:push` is the only main→renderer push.
8. **The overlay must be a sibling of `canvasHost`, never a child.** The host exists
   in the DOM as `div.pdf-page-inner` inside `div.pdf-page`, and
   `src/app/renderer/pdf/controller.ts` calls `record.canvasHost.replaceChildren()`
   in **two** places: `#render` (line 395, every paint) and `#release` (line 508,
   every scroll release). `#release` additionally zeroes `canvas.width/height` and
   removes the element. Anything appended *inside* `canvasHost` is therefore
   destroyed on every page release and every re-render — the overlay would vanish
   exactly when the user scrolls back to a page, and any leaked box nodes would be
   unreachable rather than collected. The overlay layer must be a child of
   `div.pdf-page` alongside `div.pdf-page-inner`, owned by the controller instance
   that created it, and removed with the page wrapper. Confirmed by reading the
   installed renderer, not inferred. Recorded in
   [`docs/phase3-contract.md`](#phase-3-runtime-contract) §12.

---

## 18. Gate 2 contract approved (owner decision, 2026-11-19)

**Decision (owner).** The Gate 2 contract is **approved** with the following caveats:

| Caveat | Status |
|---|---|
| Fix 2 was not independently audited | Acknowledged; the contract records the audit rounds and their corrections. |
| 60 s timeout is unvalidated until Gate 5 | The timeout is **assumed**, not demonstrated at medium thinking; Gate 5 must measure the timeout share and marks/bold recall at medium vs high (contract §7.1, item 1). |
| Image cap (3 000 000 B) is unverified against the provider | No per-image byte limit is discoverable via `/models`; if a provider later rejects an image, the taxonomy code is `server_error`/`bad_response`, not a guessed size (decisions.md §15b.6). |

The contract remains at `docs/phase3-contract.md` with the two additional guardrails
(§19) incorporated into §5 and §16. The spec is bumped to v4.7 in the same commit
(rule 19).

---

## 19. Step 3b vision-first split and guardrails (owner decisions, 2026-11-19)

### 19.1 Step 3b split: vision path first, native path second

**Decision (owner).** Step 3 (Build) is split into two ordered sub-steps:

1. **3b-vision** — implement the vision analysis path end-to-end (rasterisation in renderer, page Task, model call via pi-ai, structured-output validation, PageAnalysis commit, RunState counters, stop/resume, kill test). The native/digital path is **not** built in this sub-step.
2. **3b-native** — implement the digital path (PDF-native text/font/position extraction, the shared host normaliser that both paths feed into, the typed mark/section/figure normalisation, and the cross-page stitching).

**Consequences.**
- The shared host normaliser (§1) is still built once and used by both paths, but the native path does not need to work for the vision-first deliverable to be testable.
- Gate 5 measurement (the Phase 3 acceptance gate) runs against the vision-first build on real scanned papers (Biologi question 29 pages + Sejarah question 12 pages + Sejarah scheme 25 pages). The native path is measured separately on the Biologi scheme (29 digital pages).
- The Step 3 checklist in `phase3-progress.md` is updated to reflect this split.

### 19.2 Guardrail A: zero-anchor scheme page → visible non-blocking flag

**Decision (owner).** A marking-scheme page that contains mark observations (i.e., the model found `[2 markah]`, `[1 markah]`, etc.) but **zero bold/underline anchors** in the transcript receives a **visible non-blocking flag** (`zero_anchor_scheme`), not a page error. The page commits with its marks and section tags; the UI shows a warning icon/tooltip on that page; the log records `analysis.page.zero_anchor`. The flag is cleared on re-run if anchors appear.

**Rationale.** A scheme page with marks but no bold/underline usually indicates a prompt/rasterisation problem, not a fundamentally broken page. Failing the page would force a re-payment for marks that were correctly extracted. The flag makes the problem visible without blocking the run.

### 19.3 Guardrail B: empty/null HTTP-200 → page failure

**Decision (owner).** Any model call that returns HTTP 200 with an **empty body**, a literal **`null`** JSON root, or a vacuous JSON object (e.g. `{}`) is classified as a **page failure**, never a success. The page settles as `status: "failed"` with error code `empty_model_result` (new taxonomy code), is re-runnable on its own, and is **never** committed as a page.

**Rationale.** An empty or null response from a model is a delivery failure, not a page without content. It must not be confused with `malformed_output` (which covers invalid JSON). The fix is to re-run the page, not to accept it.

Both guardrails are normative and are reflected in:
- Contract §5 (structured-output validation): empty/null check added to the validation table.
- Contract §16 (error taxonomy): `zero_anchor_scheme` and `empty_model_result` codes added.
- Spec §4A.19 (new) and changelog v4.7.

---

## 20. Gate 3a log design approved (owner decision, 2026-11-21)

**Decision (owner).** The pre-code agent-log design for Gate 3a is **APPROVED as
proposed**, and the clean-tree exception for the reviewer-only files is
**CONFIRMED**. This is the approval the gate-3a prompt requires before any code or
install; nothing in Gate 3a was written before it.

### 20.1 Log path (verified against the real store, not assumed)

```
<userData>/subjects/<subjectId>/sessions/<sessionId>/agent-log.jsonl
```

`src/app/main/paths.ts` is the only module permitted to join `userData` paths and
already derives exactly that session directory; `subjectId` and `sessionId` pass
`assertId()` (32 lowercase hex) before the join, so the log path inherits the
existing traversal guard. No new path helper is added outside `paths.ts`.

### 20.2 Record shape

One JSON object per line, one line per transition, using the existing
`logger.ts` record envelope (`ts`, `level`, `scope`, `message`, `context`,
optional `detail`). Permitted context fields are **identity, timings, sizes, counts,
model id, thinking level, prompt hash/source, token usage and `cost` (null unless
the endpoint reports pricing)**.

**Forbidden in the file, absolutely:** the prompt text, the page image or its bytes,
the model's raw response, any reasoning/thinking text, and credentials.

### 20.3 Event list (10 events, as approved)

| # | Scope | Key fields |
|---|---|---|
| 1 | `analysis.task.admit` | sessionId, runId, pageKey, attempt, taskId |
| 2 | `analysis.task.start` | model, thinking, imageCount, imageBytes |
| 3 | `analysis.task.checkpoint` | pageKey, checkpoint, deltasSinceBase |
| 4 | `analysis.task.commit` | ms, usage, promptHash, promptSource, status |
| 5 | `analysis.task.retry` | pageKey, attempt, code, backoffMs |
| 6 | `analysis.page.zero_anchor` | pageKey, markCount, anchorCount |
| 7 | `analysis.run.stop` / `analysis.run.resume` | runId, pagesDone, pagesTotal |
| 8 | `analysis.harness.fault` | kind, redacted error name+message |
| 9 | `analysis.harness.already_open` / `analysis.harness.close_failed` | sessionId, operation |
| 10 | every contract §16 taxonomy code | code + structured context |

### 20.4 Redaction

The **existing** `redact()` / `redactString()` in `src/app/main/logger.ts` is used
unchanged. **No key is added to or removed from `SECRET_KEYS`.** `key` stays in the
deny-list; colliding payload fields are renamed (`boxId`, `unitId`, `sectionId`,
`observationId`) per §6 rather than the redactor being weakened.

### 20.5 Notifications and restart survival

Toasts use the existing single main→renderer push `notify:push`
(`src/app/main/ipc-handlers.ts:42`, `PUSH_CHANNELS` in `src/shared/ipc.ts`). **No new
IPC channel is added in Gate 3a**, so the contract's 13 invoke + 1 push count is
unchanged.

The log is append-only and is **not** written into a Task checkpoint (contract §7).
Each line is an async `appendFile`, so lines already handed to the file survive a
process kill; nothing beyond that is claimed.

**Corrected 2026-11-21 (round 2 review).** An earlier version of this section said
"so a SIGKILL loses at most the in-flight log line." That was **not demonstrated** and
contradicted §20.7. `appendFile` is not fsync'd, so buffered writes can be lost on a
power failure or hard host reset beyond the last successful flush. The demonstrated
properties are exactly two:

1. `flush()` resolves only once queued writes have been handed to the file, so a
   caller that awaits it sees an ordered, complete file **for that moment**; and
2. `SessionLog.close()` drains the queue before resolving, so a delete that waits
   for it cannot race a pending append.

**No bound on data loss at SIGKILL is claimed.** The only kill-durability claim in
Phase 3 remains the Phase 1 result for *committed Durable documents* (a different
mechanism: SQLite WAL), which is what the kill tests actually exercised.

### 20.6 Clean-tree exception (confirmed)

The four reviewer-only items may remain uncommitted and **must not be staged or
committed** by the implementor:

1. `docs/handoff/reviewer-brief.md` (modified — its §14 INTERCOM PROTOCOL block)
2. `docs/handoff/prompts/` (untracked)
3. `docs/handoff/review-intercom-log.md` (untracked)
4. `docs/handoff/review-phase3-plan.md` (untracked)

Anything else unexpected in the tree is a stop condition.

### 20.7 Log privacy boundary — refined after independent review (2026-11-21)

**Not a new owner decision.** This implements the privacy boundary the owner already
approved in §20.2/§20.4; the independent review found the first implementation did
not enforce it.

**Defect found.** The first `session-log.ts` attached an unfiltered global sink.
`logger.ts` broadcasts every record to every attached sink, so two open sessions
would each have recorded the other's events and unrelated app events. It also relied
on the credential redactor to remove prompt/image/raw-output fields, which the
redactor does not do — it removes secrets, not prompts. Its "forbidden field" test
never passed those fields, so it asserted nothing.

**Refinement (normative).**

1. **Session scoping.** A session log writes **only** records whose
   `context.sessionId` equals that session. A record with no `sessionId` is an
   app-level event and is written nowhere.
2. **Approved-field projection.** Records are projected onto an explicit allowlist
   before writing (`APPROVED_LOG_FIELDS`: identity, timings, sizes, counts, model id,
   thinking, prompt hash/source, token usage, cost). Unknown fields are **dropped**.
   `FORBIDDEN_LOG_FIELDS` names the dangerous cases explicitly
   (`promptText`, `imageBase64`, `rawResponse`, `reasoningText`, credentials) so the
   intent is reviewable and testable.
3. **The existing redactor is unchanged.** No key is added to or removed from
   `SECRET_KEYS`. Redaction still runs on the projected record, so a secret reaching
   an approved field is still scrubbed. Two barriers, not one.
4. **Crash claims stay bounded to what is tested.** `flush()` guarantees ordering and
   that queued writes are handed to the file. `appendFile` is not fsync'd, so **no
   one-line-loss bound on SIGKILL is claimed**. The only kill-related durability claim
   in Phase 3 remains the Phase 1 result for committed Durable documents.

Additions to either list require an owner decision, because the allowlist is the
log's privacy boundary.

### 20.8 Round 2 refinements (2026-11-21)

**Not new owner decisions.** Both implement the boundary already approved in §20.2,
found defective by the round-2 review.

1. **One shared shutdown operation.** The first correction left a gap: a caller
   arriving *after* `harness.close()` started awaited the **open** promise (already
   resolved) instead of the pending close, so it returned immediately while the
   handle was still closing. `close()` now publishes a single shutdown promise on
   the entry **before** awaiting it, so every caller — before or after the close
   starts — joins the same operation and observes the same success or failure, and
   `harness.close()` is invoked exactly once. A failed close keeps the entry in
   state `failed` so repeated delete checks keep refusing.
2. **Routing and value validation for the log.** Sessions are keyed by
   `(subjectId, sessionId)` on disk and in the Harness, so the sink now requires
   **both** to match; matching `sessionId` alone let two subjects sharing a session
   id cross-record. Approved keys are also validated **by shape**: string fields are
   trimmed, length-capped and control-character-free; number fields must be finite;
   `thinking` accepts only the two documented shapes; `usage` is rebuilt from
   approved numeric leaves. A value that fails validation is dropped, never coerced,
   so a nested marker under an approved key cannot reach disk. `message` and `detail`
   are reduced to bounded safe summaries for the same reason.
3. **Drain on close.** `SessionLog.close()` now drains queued writes before
   resolving, and the Harness manager awaits that drain before reporting a close or
   permitting a delete.

---

## 21. Gate 3b-i owner decisions (2026-11-21)

Taken in the owner's Gate 3b-i start message and confirmed directly with the
implementor before dependent code. `master-spec.md` v4.9 and
`docs/phase3-contract.md` are amended in the same commit (rule 19).

### 21.1 The paid Sejarah diagnostic is deferred; this gate spends nothing

**Decision (owner).** The three-call medium/low diagnostic on the Sejarah scheme is
**deferred** and is **not a prerequisite** for Gate 3b-i.

**Consequences.**
- Gate 3b-i has a **maximum of 0 paid model calls**. Every call in this gate goes to a
  **local fake OpenAI-compatible endpoint** on `127.0.0.1`, or is a local synthetic
  Task. No provider credential is used and no request leaves the host.
- The 60 s limit, the provider's per-image behaviour and real-paper accuracy remain
  **unvalidated**. Nothing in this gate may be reported as validating them.
- The diagnostic is recorded as **deferred / not run** in the gate report; offering it
  again is a separate owner decision with its own go.

### 21.2 Scheme marks are extracted independently of the question paper

**Decision (owner).** Scheme analysis receives **no question-paper marks, maximums or
mark-derived context as input**. The scheme's own printed evidence is extracted on its
own terms.

**This supersedes the earlier permission in §9**, which allowed the question paper's
marks to be passed as read-only context to scheme analysis, and it supersedes the
"question-first index as context" recommendation in
[`../pdf-initialization.md`](#archive-pdf-initialization) for **Phase 3**.

**Consequences.**
- The scheme page's model call payload contains the page image, the vision prompt, and
  the scheme's own page position. It does **not** contain question numbers, question
  allocations, maximums or another slot's extracted marks.
- **Both sources are preserved separately** with their provenance (`slot`,
  `pageKey`, `observationId`, `role`, `label`, `value`) so Gate 3c/3c can compare them.
  Nothing is merged, overwritten or reconciled at extraction time.
- Question-paper marks remain `question_allocation`; scheme marks remain `criterion` /
  `maximum` / `selection_instruction`. The comparison is a later, separate, local step
  (contract §16c/§16d, Gate 3c) — it never feeds back into extraction.
- A disagreement between the two sources is therefore **measurable**, not hidden by
  having one source inform the other.

### 21.3 The public schema parser returns the contract §15 result shape

**Decision (owner).** The **public** parser boundary returns
`SchemaParseResult` (`{ ok: true, schema }` | `{ ok: false, code, message }`). A typed
throw may remain **internal** to the module.

**Consequences.**
- `parseSchema(text)` returns the contract §15 union; it never throws for bad YAML.
- `SchemaParseError` stays as the internal mechanism (and is still thrown by the
  low-level helpers), so a programmer error is not silently turned into a result.
- Callers that must block analysis check `ok === false` and surface a toast **and** a
  log line without disturbing local CRUD or session state (§8).
- This resolves the Gate 3a review's open item: the §15 shape wins at the public
  boundary, the throw stays internal.

### 21.4 Scope confirmation for this gate

Recorded because the reviewer must be able to check it mechanically:

- **In:** scanned-page path end to end — renderer rasteriser (separate instance, one
  page at a time, 1600 px, one 1024 px fallback), bounded transfer, one Durable Task
  per page, main-only pi-ai call, structured-output validation, retries, immutable
  page commit with provenance, run counters, Stop/Resume, single-page retry, page
  ranges, staleness, the two guardrails, shared page-shape seam.
- **Out:** digital/native producer, cross-page stitching, pairing/drift computation,
  `analysis:progress` push, and all user-facing UI (Gate 3b-ii / 3c / 4).

---

## 22. Gate 3b-i correction round (2026-11-21)

**Not new owner decisions.** These implement rules the owner already approved; the review
([`review-gate-3b-i.md`](#archive-review-gate-3b-i)) found the first build did not enforce them.
Recorded here because two of them changed documented wire behaviour.

### 22.1 The bundled prompt is the wire contract, and the validator follows it

The prompt documented `blocks[].marks.observations`; the validator read
`blocks[].observations` and treated absence as "no marks", so a printed mark could be
dropped **without an error**. The prompt also named a role (`selection`) that is not a stored
role, and it did not say how a blank page differs from a delivery failure.

Fixed by making the **prompt the contract**: it now documents the four stored roles, the
required and optional fields, `value: null` for an unreadable printed mark, and an explicit
blank-page object. The validator accepts that shape (and the older bare form), and a
round-trip test reads the JSON example **out of the prompt file** so a future edit that
changes the shape fails the suite. See `prompt-validator-contract.test.ts`.

### 22.2 A blank page is a page; a delivery failure is not

Owner §19.3 says an empty body, `null` or `{}` is a **failure**. The prompt's blank-page
object (empty transcript, empty blocks, low confidence) is the opposite: a real page with no
content, which commits. The two are now distinct in code and in the prompt, and both are
tested.

### 22.3 Every page is stored at a run-scoped address

`PageAnalysisDoc` is keyed `<runId>/<pageKey>`, not `pageKey`. A later run therefore cannot
erase an earlier run's page, which "preserve both sources" requires. Readers resolve the
current run first, then older runs. A single-page retry reuses the current run and does
**not** rewrite the paper's totals.

### 22.4 A renderer failure is reported, not swallowed

The renderer bridge previously returned early when a request arrived while another was
rendering, and swallowed render errors. Both are now fixed: requests are **queued**, and a
render failure is reported to main through the existing `renderer:log` channel, which settles
that page as an immediate typed failure instead of waiting out the broker's timer.

---

## 23. Gate 3b-i round 2 (2026-11-21) — integration corrections

**Not new owner decisions.** These enforce rules the owner already approved; the round-2
review ([`review-gate-3b-i.md`](#archive-review-gate-3b-i)) found the checks were on helpers rather
than on the real wiring. 0 paid calls; the Sejarah diagnostic stays deferred.

### 23.1 Run counters are derived, never incremented

A 3-page run with 1 failure, then a successful repair, returned **4 done / 1 total** instead of
3 / 3. Three causes: the finaliser overwrote `pagesTotal` with the current selection, settlement
incremented `pagesDone` again, and the repair overwrote the failed record.

`RunStateDoc` now records the run's own `pageKeys` once at start, and counters are **computed**
from the committed pages of that set. One page contributes one `pagesDone` regardless of
attempts; `pagesFailed` counts pages whose current record failed.

### 23.2 Every attempt is immutable evidence

`PageAttemptDoc` is a family keyed `<runId>/<pageKey>#<attempt>`, written for each failed
attempt *and* for the final outcome. A repair replaces the current page but never erases the
history of how it got there. `PageTaskInput.priorAttempts` continues the sequence, so a repair
cannot collide with attempt 1.

### 23.3 Page counts are verified against the file

The renderer's page count was validated only for being a plausible number, then used to validate
the range — a tautology. `pdf-page-count.ts` reads the PDF's page tree in main and the range is
checked against that. A claim that disagrees with the file is refused; an uncountable file is
refused rather than trusted.

### 23.4 The bitmap is accepted by the broker, not the IPC handler

The handler returned `too_large` itself, so the broker never saw an oversized page and never
settled it: the page died on the request timer, and the broker's own tests exercised a path the
product skipped. Acceptance now goes through the broker in one place, which is what makes the
single 1024 px fallback and the terminal second refusal real. The reply is bound to the asking
renderer, for both a bitmap and a failure report.

### 23.5 Subject routing and staleness are bound to the subject

`analysis-ipc.ts` passed the **unbound** model resolver on open, discarding the subject, and the
availability check resolved without overrides. Both now use the subject. Staleness compares the
manifest's recorded ranges against the user's **current** selection, which is persisted
separately (`selectedRanges`) so a restart does not lose it — comparing the manifest to itself
was a tautology.

### 23.6 Resume waits for its host; faults reach the user

The host is registered **before** `resume()`, so a resumed page cannot start without its
dependencies. A harness fault now carries `subjectId`/`sessionId` and is paired with a toast
through one notifier, instead of a log line that claimed a toast nobody sent. `stop()` is
honoured even when it arrives before the run's first await.

---

## 24. Gate 3b-i round 3 (2026-11-21) — wiring corrections

**Not new owner decisions.** These connect and correct machinery the owner already approved.
0 paid model calls; the deferred diagnostic stays deferred.

### 24.1 One outstanding bitmap request survives one fallback

Round 3's decisive finding: the broker rejected **and removed** the pending request on the first
over-cap submission, so the renderer's single permitted 1024 px re-render had nothing to land on.
The fallback could never succeed in the product; earlier tests passed because they manually opened
a second request the shipped path never creates.

The request now stays outstanding and names the size main expects next (`retryLongEdgePx`). A
submission at any other size is refused, so the one fallback cannot become a third render. Only a
second over-cap render settles the page as `image_too_large`. Run, page, sender and render phase
are all checked **before** the payload is judged.

### 24.2 Recovered work stays paused until its host and selection exist

`resume()` previously ran inside the lifecycle guard, before the analysis service could register
its page-task host, and a read-only open also resumed. The guard now opens **paused** unless the
caller says otherwise; the service resumes only in `start()`/`retryPage()`, after the host and the
run's selection are installed. A read never settles or sends recovered work.

### 24.3 A failed join is a visible failure, not a finished page

`waitForTask` errors were swallowed and the run counted the page as processed. A join that does
not settle — or settles without recording a page — now writes the same truthful, retryable failure
record the task itself would, so the page can be retried and the run cannot claim work it did not do.

### 24.4 Retry is confined to the current run and the current files

`retryPage` accepted pages from historical runs and never rechecked the PDFs. It now reads only the
current run's page and refuses when the files no longer match the run's fingerprint, rather than
mixing two documents inside one run's evidence.

### 24.5 The page count comes from a parser, not a byte scan

Scanning for `/Count` or `/Type /Page` does not establish the page tree: a document whose root says
`/Count 99` but holds 7 pages was reported as 99. Main now parses with PDF.js — already a production
dependency — and a document it cannot parse is refused rather than trusted. Measured: the byte scan
answered 99 where the parser answers 7.

---

## 25. Gate 3b-i round 4 (2026-11-21) — boundary corrections

**Not new owner decisions.** 0 paid calls; the deferred diagnostic stays deferred.

### 25.1 A cancelled retry must not mutate live state

`retryPage` set `session.selected` to the single page and only then let `runner.start` throw
"already in progress", so a REFUSED retry had already replaced the running run's selection. The
busy check now precedes every mutation.

### 25.2 A retry after a read-only reopen can actually run

`analysis:retryPage` called the service without opening it for work, so a session opened for
reading kept dependencies that deliberately throw for prompt/model resolution: every repair
failed `missing_role_prompt` with zero model calls. Retry now opens for work through the **same**
helper start uses. Two further defects surfaced while proving it:

- Upgrading a read-only session replaced `service.deps` but not the **registered page-task host**,
  which is what a running page actually reads. The host is now re-registered.
- The upgrade path always built the pi-ai caller, discarding a caller supplied by the host
  (the test seam). It now honours it, matching a fresh open.

Retry is also refused when the run's **recorded selection** differs from the current one, not
only when the file hashes differ. A selection that was never recorded is not a change.

### 25.3 Closing is published before it waits

`close`/`closeForDeletion` awaited runner idle before anything marked the session closing, and
`open`/`#requireOpen` kept accepting callers throughout. A flag set **synchronously** now refuses
new WORK (start, retry, range change, bitmap) for the whole shutdown, while READS stay available
so the overlay can still show committed pages. Both paths publish one shared `shutdown` promise
that late callers join, so a second caller cannot start a competing teardown.

### 25.4 A failure report is bound to its request, not just its page

Sender + page did not identify a request: a late render failure could settle a NEWER request for
the same page (a retry, or the fallback render). The report now carries the run and render phase,
and an unknown mismatch is ignored rather than settled.

### 25.5 A faulted page is a visible failure

`recordPageFailure` demanded a full `PageTaskDeps`, so the runner cast a partial object into it;
`settleFailure` then called the missing `logEvent`, threw, and the error was swallowed. The
function now names the two facilities it actually uses, so the runner passes a real log sink and
a fault is recorded instead of lost.

**Not changed, deliberately:** `pagesDone` still counts pages that reached a terminal state,
including failures (owner §23.1). A round-4 test initially pushed toward counting commits only;
that would silently redefine an approved counter, and the success count is `pagesDone -
pagesFailed`. The round-2 assertions were restored unchanged.

---

## 26. Gate 3b-i round 5 (2026-11-21) — identity and serialization

**Not new owner decisions.** 0 paid calls; the deferred diagnostic stays deferred.

### 26.1 "All" is a selection; "never saved" is a flag

`selectedRanges` was `{null, null}` both for an explicit "All" selection and for "the user has
never saved one", so a change from a narrow range to All was invisible. `analysis:state` still
reported `stale` (it compared the saved object) but retry's own rule treated the value as
unrecorded and ran the stale page. The manifest now carries `selectedRangesSaved`, and exactly
ONE comparison (`#staleVerdict`) serves both `analysis:state` and retry, so they cannot disagree.

### 26.2 Admission and teardown share one boundary

A retry checked `closing`/`isRunning`, then awaited snapshots and PDF hashes, and only afterwards
mutated the selection and started — a shutdown beginning inside that window found nothing to
refuse. Admission now RESERVES synchronously (`admissions`), re-checks after every await, and
releases in `finally`; closing sets its flag synchronously and waits for outstanding admissions,
bounded, before draining. Admission covers the PREFLIGHT only: the run itself is the work
`runner.stop()` exists to drain, and holding a reservation for its whole duration deadlocked a
close against the run it was trying to stop (observed while implementing this).

The synchronous part of `start` is now separate so no await sits between the closing check and
the mutation.

### 26.3 A render failure names the render it belongs to

Identity is REQUIRED, not optional: a report without a run and phase is refused. The phase
compared is the one main is CURRENTLY waiting for, so after an over-cap refusal the outstanding
render is `fallback_after_cap` and a fallback failure settles it. The bridge also renders the
fallback inside its own error handler and reports it as that render's failure, instead of letting
a throw escape the queue with the page still outstanding.

### 26.4 Evidence classes

A test that exercises the HANDLED `missing_role_prompt` outcome is not evidence about a Durable
task fault or a failed join. Round 4 conflated them; the join path now has its own tests, and the
report distinguishes verified outcomes from code inspection and from the polled between-pages
boundary.

---

## 27. Gate 3b-i round 6 (2026-11-21) — atomic admission

**Not new owner decisions.** 0 paid calls; the deferred diagnostic stays deferred.

### 27.1 The run slot is claimed synchronously

The reviewer reproduced selection corruption with a **controlled pause**, not a timing guess: two
retries both passed the `isRunning` check, the loser was refused only by `runner.start` — after it
had replaced `session.selected` — and the winner's valid bitmap was then rejected as
`page_out_of_range`.

`AnalysisRunner.claim(runId)` now checks and claims in **one synchronous operation**, returning a
`RunClaim`. A contender either owns the slot or throws having changed nothing. `session.selected`
is mutated only after the claim succeeds, and everything from that point to `claim.begin` is
synchronous so no new await can reopen the window. A preflight that fails after claiming calls
`abandon()`, so a failed retry cannot wedge the session.

`start()` uses the same path, so Start-versus-retry is equally protected.

### 27.2 The reservation ends at admission, not at the end of the run

Round 5's report claimed preflight-only, but `return await this.#retryReserved(...)` held the
admission until the whole run settled, so a close polled a reservation that would not clear until
the run it was trying to stop had finished. The preflight now returns the run's promise, the
reservation is released, and only then is the run awaited.

### 27.3 Closing cancels the pending bitmap before draining

`close`/`closeForDeletion` waited for runner idle **before** `broker.abortAll`, so a page blocked
on its image held the close for up to `bitmapRequestTimeoutMs` (120 s). The order is now: stop the
run, abort the outstanding bitmap, then drain.

Verified by a test that **times out at 30 s under the old order** and completes in ~100 ms under
the new one. That test also exposed a fixture defect worth recording: it originally observed a
**separate** `AnalysisRunner` the test constructed over the same Harness, whose `isRunning` is
always false, so the concurrency assertion was meaningless. It now reads the service's own runner
through `runnerForTest`.

---

## 28. Gate 3b-i round 7 (2026-11-21) — shutdown latches the broker

**Not new owner decisions.** 0 paid calls; the deferred diagnostic stays deferred.

### 28.1 Cancelling pending work is not the same as preventing late registration

The reviewer reproduced this with a controlled pause over real storage: holding the broker's
first committed-page snapshot, then closing, showed `abortAll()` running with **0 pending**; on
release, the request registered anyway and the close kept waiting. `request()` awaits
`isCommitted`/`isSelected` **before** adding its pending entry, so clearing the map could never
be sufficient — the abort had already happened by the time the entry existed.

Shutdown is now a **state**, not a moment: `abortAll()` latches `#aborted`, and `request()`
checks it before the awaits, after each await, and once more synchronously at registration. A
request held in validation therefore cannot slip past a shutdown that ran while it was checking.

`reset()` clears the latch at a deliberate boundary. The latch is scoped to **teardown**: an
ordinary Stop calls `runner.stop()` and never aborts the broker, so a stopped run can resume on
the same broker, and a later run is not permanently blocked.

### 28.2 Evidence

A barrier holds the first `isCommitted` call, so the abort always lands at that exact point and
the test does not depend on machine speed. Without the latch the test **fails after 5 004 ms** —
the request timer itself, which is precisely the symptom the reviewer described. Two further
tests pin that a request started after shutdown is refused immediately, and that no bitmap can
be accepted afterwards (so no model call can follow).

---

## 29. Gate 3c owner decisions (2026-11-22) — pairing precedence and partial coverage

**Owner decisions of record**, given directly in answer to the Gate 3c truth table before any
dependent code was written (rule 19). These resolve a real contradiction in contract §16c, which
defined:

```
paired     ⟺ qNumbers == sNumbers
suspicious ⟺ symmetric difference non-empty, OR a shared question's marks disagree
unknown    ⟺ either slot has zero committed pages
```

Equal ID sets with one unequal mark satisfied **`paired` and `suspicious` at the same time**, and
`unknown` was defined only for a *zero-page* slot, so a **partial run had no defined outcome**.
The gate prompt requires stopping when "both paired and suspicious can be true under unresolved
wording", which was exactly the case. The owner's answers below are the resolution.

### 29.1 A proven comparable disagreement beats equal ID sets

**Decision.** With both slots fully covered, equal ID sets and at least one **comparable**
per-question mark disagreement, the status is **`suspicious`, never `paired`**.

**Consequences.**
- The ID match is still **preserved and reported** — "same question numbers, disagreeing marks" is
  a more useful finding than "IDs differ", and discarding it would hide that the pair is the right
  paper with a mark extraction problem.
- Per-question mismatch evidence is preserved for each disagreeing question: both values, both
  provenances, the question id. Nothing is averaged, reconciled or overwritten (decisions §9).
- `paired` therefore means: equal ID sets **and** no comparable disagreement.

### 29.2 Incomplete coverage is `unknown`, never an inference

**Decision.** If a selected page failed or never committed and no mismatch has been
**independently proven**, the status is **`unknown`**.

**Consequences.**
- A missing question is never inferred from a failed page. Absence of evidence is not evidence
  of absence.
- An absent mark is never treated as **zero**. A question whose scheme page failed has an
  *unknown* maximum, not a maximum of 0.
- This is the contract's `unknown` extended from "zero committed pages" to "the selected evidence
  is incomplete". The extension is deliberate and is why §29.3 exists.

### 29.3 A proven mismatch may surface on a partial run — with an explicit coverage flag

**Decision.** Partial coverage **plus** a mismatch proven on the fully covered questions reports
**`suspicious` together with an explicit partial/incomplete-coverage flag and a warning**.

**Consequences.**
- The proven disagreement is not withheld until the whole selection completes; a user should not
  have to wait for unrelated pages to see a real problem.
- The flag is **not** optional and not cosmetic: the status alone would overstate the evidence, so
  the pair carries both "a disagreement was proven" and "not all selected pages were covered".
- This is the only case where a partial run reports anything other than `unknown`. A partial run
  with no proven disagreement stays `unknown` (§29.2).

### 29.4 Totals are compared only like-for-like; `maximum: null` is absence

**Decision.** Printed totals are compared **only** when the covered scope and the choice rules
match (same questions counted, same "answer one of two" rules in force). Otherwise the result is
**not comparable** — never a mismatch, never "verified".

**Consequences.**
- A narrowed page range or optional questions make a total comparison **not comparable**.
- Totals are **never inferred**: not from criterion sums, not from a printed grand total, not by
  scaling. (Decisions §9 already forbids deriving a missing maximum from criterion sums; this
  extends the same rule to the comparison stage.)
- `maximum: null` is **absence of a printed maximum**, not a disagreement. Sejarah 1(b) prints 15
  criteria and no cap, so its maximum is `null` and that is correct behaviour — pairing does not
  become `suspicious` because of it, and no `mark_mismatch` drift is raised.

### 29.5 Out-of-range pages are excluded entirely

**Decision.** A page outside the owner's selected range never enters any comparison.

**Consequences.** It cannot create an ID difference, a mark mismatch, a coverage gap, or a total
difference. Owner-selected excerpts are a valid scope (§15b.3) but are **not** proof about the
whole paper, which is why §29.4 requires like-for-like before a total comparison.

### 29.6 Section-tag disagreement is per-unit drift, not pairing

**Decision.** A section-tag disagreement flags the **affected unit** as drift (§16d
`section_mismatch`) and does **not** change the overall pairing status by itself.

**Consequences.** Pairing asks "is this the right pair of documents?"; a section tag asks "did the
two extractions label this one question the same way?". Reporting the second as the first would
mark a correctly paired paper as suspicious for a local tagging difference.

### 29.7 Status vocabulary, restated so it cannot be read two ways

| Overall status | Conditions (all required) |
|---|---|
| `paired` | equal ID sets; no comparable per-question mark disagreement; selection fully covered; no unexplained one-sided IDs |
| `suspicious` | **either** a comparable per-question mark disagreement **or** unexplained one-sided IDs after coverage **or** §29.3's partial-with-proof case — always with per-question evidence |
| `unknown` | either slot has no committed pages, **or** the selected evidence is incomplete with no proven disagreement |

The status is a **derived** value: recomputed from committed pages, never incremented, so
replaying or reordering the same input cannot change it.

## 30. Gate 3c Round 2 owner decisions (2026-11-22) — ambiguous identity and totals

### 30.1 Ambiguous printed question identity

**Decision.** Preserve the verbatim printed identifier and its page/observation provenance. If the
parent cannot be established — for example `1(i)` could be an alphabetic sub-part or a Roman child,
or a bare `(a)` has no numeric parent — mark the identity as **unresolved**. Do not silently merge it
with another unit, and do not use that unresolved identity to certify pairing. A unit may still be
shown to the user and may still carry its printed mark; the uncertainty is attached to the unit and
pairing remains unverified until resolved.

### 30.2 Printed totals when choice scope is unknown

**Decision.** Preserve every printed total with its source provenance. Compare it only when the
covered question scope and choice rules are known and like-for-like. If choice rules are unknown,
return `not_comparable` with an explicit `choice_rules_unknown` reason. Gate 3c does not infer or
detect choice rules; the total must never be called verified or mismatch merely because a caller
passed `false` for an unknown condition.

## 31. Shell restyle, sidebar model and schema-file editing (owner, 2026-11-23)

### 31.1 The Learn Harness sidebar is the visual reference

**Decision.** Match the Learn Harness desktop sidebar and panel geometry — surfaces, type ramp,
dividers, control shapes, sampling the reference images pixel by pixel — and copy its palette. No
accent hue ships by default; the reference is greyscale. The palette lives in one module
(`src/app/renderer/ui/palette.ts`) with `styles.css` mirroring the same hex values; the old purple
theme survives only as the `Neutral` preset, and `Sage`/`Clay` change hue without changing geometry.

### 31.2 `Practice` is reserved, and the session-kind filter is gone

**Decision.** The Practice menu row keeps its place in the sidebar but is inert — there is no
practice feature to open, and inventing one would be scaffolding a later phase. The three-way
`TEACHING / PRACTICE / ALL` filter is **removed**: it existed only to separate two kinds of session
when only one kind exists, so the "All" segment and the slider were noise. Sessions are listed
directly under `SESSIONS` with the search field, because one navigation surface is clearer than a
session list plus a duplicate subject tree.

**Correction to an earlier instruction.** The owner first asked for the menu button to read
`TEACHING`; on seeing it, asked for `SESSIONS` instead. `SESSIONS` is the label shipped.

### 31.3 Schema files are read and edited as files, not configured through a form

**Decision.** Settings → Schemas is a **list of the `.md` files on disk**, each expandable into a
raw text editor, following the Learn Harness prompt-segment editor (`agent-section.tsx`,
`segmentRow`): one editor open at a time, `Save` only when the draft differs from disk, a quiet
inline confirmation, `Delete` only where a file can be deleted.

**Rejected.** A per-subject dropdown of schema names. It hid the files, forced a subject row even
when no subject was relevant, and could not express "edit this file".

**Consequences.** `schema:read`, `schema:write`, `schema:delete` join `schema:list` (main-owned,
validated ids, atomic writes, 512 KiB cap). Bundled files are never written — saving writes the
user's copy under `userData/schemas/`, which shadows the bundled file of the same stem, and
`Delete` returns the bundled one. The list is re-read from disk after every write rather than
taken from the bootstrap snapshot.

### 31.4 Schema files are human-readable English

**Decision.** The bundled schemas must read like the Learn Harness prompt fragments: an English
title, the frontmatter, then prose explaining what each field means, how heading matching works,
and what the file deliberately does not decide. They are edited by hand; a machine-only block with
explanatory keys that nothing reads is a trap.

**Position on the grading rules (owner, chosen after this round's first attempt was rejected).**
The schema file **is** the grading-rule file — spec §§1, 2, 16, 18, 19, 22 (rule 11) and 24 (rule 3)
say so and that stands. Phase 3 implements only the section mapping, so the remaining rules are
**authored in the same header, commented out** (option 1): kept in the file the spec puts them in,
inert because nothing reads them, and uncommented one at a time in the commit that adds its reader.

*Rejected:* deleting the unread keys (this round's first attempt) — it lost the authored policy and
made the files claim the schema is only a heading table. *Rejected:* leaving them live but inert —
that reads to a person editing the file as a rule the app applies.

**Consequences.** Active keys: `schema_id`, `display_name`, `sections[].id`,
`sections[].heading_pattern`. Parked with `#`: per-section `length_limit`/`matching`, `language`,
`matching_policy`, `diagram_policy`, `judge`, `regions`, `levels`, `mediums`. No UI may present a
parked rule as applied. `a-level-science`, `stpm-science` and `generic-keyword` were empty files and
now carry a usable starting schema (`generic-keyword` declares `sections: []` on purpose). A test
holds the shipped files to this contract (`src/app/main/schema-files.test.ts`): the whole vocabulary
is parked in every file, and no parked key may appear uncommented. Recorded in
`docs/phase3-contract.md` §15 and spec §16 "One position on the schema format".

---

## 32. Dual-model grading removed; the grader role stands alone (owner decision, v4.18)

**Status:** decided by the owner **before** any code existed for the checker. Nothing was built
for it in Phase 3, so this is a **specification and vocabulary change**, not a removal of shipped
behaviour. Spec bumped **v4.17 → v4.18** in the same change (rule 19).

### 32.1 The decision

Grading relies on the **grader role alone**. There is no checker role, no second-model audit pass,
no `CHECK` task phase, no `REOPEN_GRADE` loop, and no mandatory different-provider-family rule.

**Amended in the same change:**

| Document | Change |
|---|---|
| `master-spec.md` §15 | Retired to a stub (section numbers were *not* renumbered, because 45+ existing references cite `§15`–`§24` by number). |
| `master-spec.md` §22.15 | Was "Checker is a different provider family from grader by default." Replaced with "one grader, no cross-check" plus the controls that replace it. |
| `master-spec.md` §20 | Per-role routing is three roles; the default routing table lost its Checker row and the remaining ranks were renumbered 1–3. |
| `master-spec.md` §23 (Phase 5) | "Grading Task + Checker Task + agent log" → "Grading Task + agent log". The Phase 6 phase never mentioned the checker; nothing to change there. |
| `master-spec.md` §13, §6, §9, §17, §18, §19, §24 | The `CHECK`/`REOPEN_GRADE` phases, the `checker.md` worker, the fifth architecture box, the checker-flags line in the post-grading panel, the "Worker name" list, the "checker flagged a grading error" notification trigger, the two checker recovery rows, and the acceptance criterion are all removed. |
| `docs/phase3-contract.md` §15 | The parked-vocabulary notes no longer name a checker reader. |
| `resources/schemas/*.md` | The parked-key preamble no longer says "grader and checker roles" — only the grader reads them. |
| `src/shared/types.ts` | `ROLES` is `["vision", "grader", "formatter"]`. |

**Not changed, deliberately:** `docs/phase3-gpt-high-retest.md` and `docs/phase3-deepseek-retest.md`
are **frozen evidence** under `docs/doc-map.md` §2 — they record which model was tried for the
checker role at a past commit. Rewriting them would falsify a measurement. They are annotated
instead, pointing at this decision.

### 32.2 Why dual-provider checking was rejected

The architecture (§15 as it stood, §20's Checker row, rule 15) had a frontier reasoning model on a
**different provider family from the grader**, auditing every grade and able to send a sub-part
back for a new Grading Task. It was rejected on four grounds, in the order they weighed:

1. **It cannot be specified without inventing grading rules.** The checker's own section said
   "do not re-grade", but its six checks ("semantic-only match where near-exact was required",
   "length penalty on an unlimited section", "explicit alternative ignored") are **rubric
   judgements**. A second model performing them re-decides the grade under a different prompt,
   which is re-grading by another name. Making it *correct* means encoding the criteria twice —
   and §22 rule 3 forbids grading rules in code, while §16 gives them exactly one home, the schema
   file. A second, differently-worded consumer of the same rules is a second place for them to
   disagree.
2. **Cross-provider disagreement has no resolver.** When two models from different families
   disagree, neither is privileged by construction. The spec's answer was escalation
   (`REOPEN_GRADE` → a new Grader Task), which is a **loop with no documented termination**: the
   grader can re-emit, the checker can re-flag, and nothing in the spec bounded the rounds. A
   "high-confidence flag reopens the grader" rule that never says what happens on the second
   disagreement is not a control, it is a coin flip with extra model calls.
3. **It doubles cost and latency per sub-part for an unmeasured benefit.** Every graded sub-part
   would pay two model calls on a *budget laptop* (§3) with a 60 s per-call cap (§15b.1) that is
   itself unvalidated. The checker was specified to use the **smartest** model in the pipeline —
   the most expensive call in the system, spent on auditing rather than on the student's answer.
   No measurement existed, or was planned before Phase 5, showing how many real grades the checker
   would change.
4. **The wrong failure mode for a practice tool.** For a student practising past papers, the cost
   of a slightly generous keyword match is small and visible; the cost of a second model
   silently flipping a defensible grade — with no human in the loop and no appeal path in v1 — is
   worse, and it is *the* failure the two-model design produces most often.

*Rejected alternative — keep the checker but make it advisory only* (flags recorded, never
reopening the grader): still doubles spend, still stores a second model's opinion on a grade next
to the grade, and in the agent-log panel it would read to a student as a second verdict. If a
student-visible "second opinion" is ever wanted, it belongs in a later phase as an explicit
user-initiated action, not as an always-on tax.

*Rejected alternative — keep the role in `ROLES` but unbuilt*: the Phase 1 routing table would keep
offering a Checker row that no code path resolves, which is a promise the app cannot keep. That is
the same trap §16 names for parked schema keys, applied to a role.

### 32.3 What replaces the checker's safety function

Not "nothing". The checklist the checker was supposed to run is now carried by three deterministic
mechanisms, each cheaper and each already the design in the spec:

1. **The grader's own structured output** (§14) — per sub-part: marks awarded/total, keyword hits,
   keyword misses, evidence spans, confidence and **which section policy was applied**. The
   evidence is committed next to the score, so a generous match is inspectable rather than
   invisible.
2. **Schema-driven rules with one home** (§16, §22 rule 3) — the near-exact matching requirement,
   the alternative-answer list and the length policy are authored in the schema file and read by
   the grader. One reader, one rule file: there is no second consumer to disagree with.
3. **Host validation before commit or display** — the same discipline Phase 3 applies to a page
   reply (§4A.25, §16j/§16l): a value that the file assigns must be readable or it fails visibly;
   a reply that contradicts its own source is refused, not repaired. A grade that claims a penalty
   on a section whose schema policy states no limit is a validation failure, not a matter of
   opinion.
4. **The existing visible channels** — `agent-log.jsonl` (§18) keeps every grader call's input
   summary, output and token counts; notifications (§19) still raise API/STT/task errors.

**What is genuinely lost, stated plainly:** an independent second model catching a grader's
systematic blind spot. There is no substitute for that, and this decision accepts the loss. The
compensation is that grading corrections stay **human**: the student sees marks, evidence and the
applied policy, and a wrong grade is a visible, inspectable, re-runnable grader call rather than a
silent second-model override. If Phase 5's measurements ever show systematic grader error that a
deterministic check cannot catch, this decision is the one to reopen — with numbers.

### 32.4 Consequences for existing on-disk data

A settings file (`<userData>/settings.json`) or subject file written before v4.18 may contain a
`roleRouting.checker` / `roleOverrides.checker` entry. It is **read and ignored gracefully**: never
a validation error, never a load failure, never surfaced as an unassigned role to fix. It is also
**not deleted on read** — the app does not rewrite a file to drop a key it happens to dislike. The
next save from Settings → Models writes the routing table without the stale key, because the
renderer only ever sends the roles in `ROLES`.

### 32.5 Where this is recorded

`master-spec.md` v4.18 (changelog + §13, §15, §17, §18, §19, §20, §22.15, §23, §24),
`docs/phase3-contract.md` §15, `docs/phase3-progress.md` (current state), `docs/architecture.md`
(if it names a worker), and the bundled schema preambles.

---

## 33. Gate 4 — the box frame, the estimate payload and the overlay's evidence rule (2026-11-23)

Recorded **before** the dependent code, as rule 19 requires. Three items had to be settled
before the session screen, the explorer status and the question overlay could be wired. Two are
**reconciliations of documents that contradict each other**, not new product decisions; one is a
gap the spec left open that Gate 4 could not implement without choosing.

### 33.1 Stored boxes are **not** all points — the contract's §12 claim is retracted

**What was wrong.** Contract §12 ("Overlay: sibling of `canvasHost`") said:

> Model boxes arrive normalised 0–1 and are converted **once**, in the shared host normaliser,
> before storage — the stored value is already points.

That sentence is **false**, and it contradicted three other places that are correct:

| Document | What it says | Status |
|---|---|---|
| `master-spec.md` §4A.21 (`PageAnalysis.blocks[].box`) | Stored boxes are PDF points **for the digital producer**; **vision (0–1) boxes stay in the 0–1 space they were reported in** until the overlay converts them against the page size it rendered | **Correct** |
| `docs/phase3-contract.md` §3.3 | `boxFrame` is `"normalised"` **or** `"pdf-points"`; vision keeps the 0–1 space untouched, digital boxes are already points | **Correct** |
| `src/shared/analysis.ts` (`Box.unit`) | `BoxUnit = "normalised" \| "pdf-points"`, "the unit is part of the type because a mix-up here is invisible until a box is drawn in the wrong place" | **Correct, and enforced by the type** |
| `docs/phase3-contract.md` §12 | "the stored value is already points" | **RETRACTED** |

The code agrees with the three correct documents: `page-normaliser.ts` sets `unit: "normalised"`
on a vision page and `unit: "pdf-points"` on a digital page, and `native-page.ts` stores points
produced through `toViewerBox`. There is no conversion into points anywhere on the vision path,
and adding one there would be a **new measurement** (it needs a page size the vision path never
reads), not a correction of a typo.

**The decision.** The stored box's own `unit` names its frame, and **a reader converts, never the
producer**. Concretely:

1. `pdf-points` is already in the viewer's page frame: PDF points at scale 1, top-left origin,
   page-relative, **displayed** (rotation applied), which is exactly what
   `PdfViewerController`'s `PageGeometry.width/height` are (`getViewport({ scale: 1 })`, rotation
   applied). The overlay multiplies by the controller's current `scale` and nothing else.
2. `normalised` is 0–1 of the page's **displayed** width/height. The overlay multiplies by the
   page's own displayed point size (which the viewer already has per page) and then by `scale`.
3. No producer gains a conversion and no stored document is rewritten. A reader that does not
   know the page size **must refuse to draw** rather than assume one; the overlay therefore
   requires a page geometry for the page it draws on and draws nothing when it has none.

**Rejected.** (a) Converting vision boxes to points at commit time: it needs a page measurement
the vision path does not make, so it would be a new I/O dependency on the commit path for a
conversion the reader can do exactly; it would also rewrite the meaning of already-committed
evidence. (b) Treating every stored box as points and scaling blind: that is the failure this
entry exists to prevent — a vision box multiplied by 595 pt is off the page, and the plot would
still look plausible at the wrong zoom.

**Consequence for the "one normaliser" claim.** §3.3's "one normaliser" was always about *one
`PageAnalysis` shape*, not one coordinate space. It stays one normaliser with two named frames.

### 33.2 `analysis:estimate` is a **read**, computed in main, and it starts nothing

**The gap.** Contract §11 requires a pre-Start estimate (selected counts per slot, digital vs
scanned split, model calls, tokens, p50–p95), and the handoff records that `analysis:estimate`
was **never shipped** at Gate 3c. Gate 4 cannot show an estimate it cannot obtain, and the
handoff forbids putting the routing criterion or the measured distributions in the renderer.

**The decision.** One new invokable channel, `analysis:estimate`, whose request is
`{ subjectId, sessionId, questionPageRange, schemePageRange }` and whose response is a **pure
projection of committed knowledge**:

| Field | Source | Why it may not be computed in the renderer |
|---|---|---|
| `pages` per slot (total + selected) | the PDF's real page count, read in main | the renderer's count is a claim; Gate 3b-i round 2 already refused to trust it |
| `digital` / `scanned` per slot | `decideApproach` over the measured `textRuns` of each selected page, using `ANALYSIS_CONFIG.digitalTextRunMin` | the threshold and its justification are config, and duplicating the comparison in the renderer would let the two disagree |
| `modelCalls` | selected scanned pages **+** selected digital pages (a digital page still makes one structure call, contract §11) | it is the routing rule's consequence, not arithmetic the UI should own |
| `tokens` (low/high) | `modelCalls × {6898 in, 1410 out}` from the n=31 distribution | measured constants live in main |
| `timeMs` p50/p95 | `modelCalls × {43.754 s, 83.630 s}` | same |
| `cost` | `null` — no Gate 1 call reported pricing | spec §15b.4: "cost unknown", never invented |

**It performs no model call and no render**, and it does not open a Harness for work: routing
evidence is measured through the **already-shipped** inspection path
(`analysis:requestInspection` → `analysis:submitInspection`), or read from pages already
committed by a current run. Measuring is not analysing; nothing is sent anywhere.

**Rejected.** (a) A renderer-side estimate: it would need the threshold, the distributions and a
page-size read in the sandbox — three copies of main's rules. (b) Reusing `analysis:start` with a
"dry run" flag: a channel named *start* that sometimes starts nothing is a trap, and a bug in it
spends money. (c) Estimating from total page count instead of the selection: contract §11 says the
estimate is from the **selected** pages, and the selection is the thing the user is deciding about.

### 33.3 `analysis:rerun` is not added; "Analyze again" is `analysis:start` with a new run

**The gap.** Contract §10.1's table gives `complete` the action "Analyze again (new run,
re-confirms)" and contract §9's table lists `analysis:rerun`, but **no such channel was shipped**
and none is needed. `analysis:start` already decides run identity: it reuses the manifest's run
only when the file hashes and the page selection match **and** the stored status is `stopped` or
`running`; every other case mints a new `runId` and keeps the old one in `previous`.

**The decision.** No `analysis:rerun` channel. "Analyze again" invokes `analysis:start`.

| Current status | What `analysis:start` does | Is that the required semantics? |
|---|---|---|
| `stopped` (same files, same selection) | resumes the same run, skipping committed pages | **Yes** — this is what "Continue analysis" means |
| `complete` / `complete_with_failures` | new run id; old pages stay at their run-scoped addresses | **Yes** — "a new run; old evidence retained" |
| `stale` (PDF replaced or range changed) | new run id, because the hashes or ranges no longer match | **Yes** |
| `running` / `stopping` | refused by the runner ("a run is already in progress") | **Yes** — the button is disabled in that state anyway |

The one thing this must **not** do is route "Analyze again" through Resume by accident. Because
run identity is decided in main from hashes plus selection and **not** from which button was
pressed, a `complete` run cannot be resumed: the only statuses that resume are the two that were
interrupted. The UI adds no parameter that could force either behaviour, so the button pair is
described by state and the state is the single source of truth.

**Rejected.** (a) A separate `analysis:rerun` that forces a fresh run id: it duplicates the
identity rule in a second place, and the two would eventually disagree about a `stopped` run
(where "again" and "continue" are the same operation). (b) A renderer-supplied `forceNewRun`
boolean: the renderer would then decide run identity, which contract §2.3 puts in main because it
is derived from the manifest.

### 33.4 Repeated confirmation: one dialog per session-screen interaction, never per click

**The ambiguity the handoff names.** Owner §15b.4 requires "**one** dialog, before the first
analysis of a session", and the handoff asks what happens after **[Not now]** and on
**Analyze again**.

**The proposed flow, adopted.** The dialog is shown by the session screen, not by the app:

1. A session with `not_started` status and no recorded analysis shows **Analyze** / no dialog.
   Pressing **Analyze** opens the dialog (§16g) with the current selection, model, time and cost.
2. **[Not now]** closes the dialog, changes nothing, emits no error and no toast, and leaves the
   session and the **red** explorer mark. **Analyze stays available.** The dialog does not
   reappear until the user presses Analyze again — it is never re-raised by a re-render, a status
   read, a session reopen or a selection change.
3. **[Start analysis]** starts the run. Leads to `running`, dialog never shown again for that
   interaction.
4. **Analyze again** (from `complete`, `complete_with_failures` or `stale`) opens the **same
   dialog again with the same content**. Re-confirmation is required because the user is about to
   spend money a second time; the counts may also have changed.
5. Leaving the session screen unmounts the dialog. Re-entering shows no dialog until Analyze is
   pressed. `[Not now]` is therefore **not** remembered as a suppression flag — remembering it
   would make the next press of Analyze silently spend money.

**Nothing calls a model before an explicit Start.** The dialog's own estimate is a read
(§33.2); **Resume** and **Retry** are explicit repair actions that re-use an existing run's
committed evidence; neither is ever entered automatically, on mount, or from a status poll.

**Rejected.** (a) "Don't ask me again for this session": it converts a spend guard into a hidden
preference and would make the second start silent. (b) Not re-confirming on Analyze again: it is
the one path that is unambiguously a new spend.

### 33.5 Where this is recorded

`master-spec.md` v4.19 (changelog + §4A.28), `docs/phase3-contract.md` §12 (the retracted
sentence replaced by the reader-converts rule), §9.6 (`analysis:estimate`), §10.1's Analyze-again
row reconciled with §33.3, and `docs/phase3-progress.md`.

## 34. Gate 5 measurement scope — planning round 1

The owner answered **yes to all** five Gate 5 planning questions. This settles the
scope below, not permission to begin execution or send provider requests.

| Decision | Alternative rejected and why |
|---|---|
| Use the **36-page real scanned Sejarah K2 pair** for the former single 30+ page timeout and end-to-end requirements. Select all 12 question pages and physical scheme pages 2–25; exclude the K1 grid on page 1. Report per PDF and as a pair. | No supplied file qualifies as a single 30+ page scan. Combining counts is useful for whole-run evidence but cannot certify single-document stress; leave that unverified. |
| Kill the built app **mid-request and between pages** against a local counting endpoint. No committed page may resend; only the interrupted page may be retried because of a crash. | A live-provider crash would add spend without improving proof of what the app resends. The local test does not measure provider billing. |
| Missing/invented sub-parts or wrong/missing printed marks, tags or boxes prevent an unqualified pass. Separately report genuinely differing source evidence; flagging it correctly is not an extraction failure. | Neither a terminal `complete` state nor different wording between the two PDFs establishes correctness or failure on its own. Compare against the sources. |
| Prove the **60 s deadline** locally; measure live suitability separately. Set the acceptable timeout rate **before the full run**; the four-page pilot cannot estimate it. | Do not change the deadline now, infer suitability from the timer test or pick the acceptable rate after seeing the results. The numeric criterion is still open. |
| Require a fresh independent evidence audit, with **no new paid requests**, before the owner verdict. | The implementor's self-review alone does not provide independent verification of the source tables, request ledger and recovery evidence. |

Recorded in master spec v4.20 §23 and contract §7.1. No code, paid scope, test result or
permission to proceed to another gate is implied.

## 35. Gate 5 — slot-removal correction only

The owner authorized fixing the viewer/document release ordering for PDF slot Remove, then
continuing Gate 5 offline. The correction is specified in master spec v4.21 §4A.29. This is
not approval for live requests, a separate product fix, or work on Steps 6–7.

## 36. Fix known blockers before Gate 5 measurement

The owner asked to fix the blockers before moving straight into Gate 5. This covers the
retained SQLite handles on leaving an analysed session, the clean-build PDF assets gap, and
flaky smoke-profile teardown. The separate estimate drain is addressed as a lifecycle issue:
keeping one walk per abandoned screen can delay verification even though each worker is bounded.
Do not accept partial test exits as clean passes or use another prepared-only build as proof.
Validate the fixes against the built app offline. Gate 5 measurement, live requests and Steps
6–7 stay paused. See master spec v4.22 §4A.30.

## 37. Center the PDF viewer and snap zoom presets

The owner requested that the paper fill and center in the available viewer pane, and that a
zoom preset apply immediately rather than resize in steps. Keep the current page position and
scale any already-painted canvas until the new render is ready; do not blank the page or wait
for each sharper raster to change its size. The owner requested no test runs for this change.
Gate 5 remains paused. See master spec v4.23 §8.

## 38. Gate 5 interview round 1 — candidate and measurement criteria

The owner answered **yes to all** four questions, then requested continuation and completion
of Gate 5. This authorizes offline execution; it does not supply the still-missing live
provider/model/destination, thinking settings or paid-attempt budget.

| Decision | Alternative rejected and why |
|---|---|
| Freeze and validate the v4.23 candidate, including viewer centering and zoom, in a disposable checkout; preserve the pre-existing lockfile diff and working tree. | Reusing earlier pass counts would certify a different build: viewer polish was explicitly not tested. |
| At most **1/36 selected Sejarah K2 pages** may hit a 60 s cutoff on any attempt, including a later-successful retry. All 36 must finish successfully; report Biologi and attempt-level rates separately. | Counting only exhausted retries hides the operational timeout burden; an incomplete run or the four-page pilot cannot establish the rate. The 40 s warning and 60 s deadline do not change. |
| Accept a matched same-payload/same-timing loopback control, same renderer, viewer idle versus scrolling, with no extra deadline aborts in the scrolling arm. Report live combined-workload measurements separately; causal real-provider timeout attribution remains unverified. | A single combined live run has no counterfactual. A matched live comparison would need separate authorization and spend. |
| After a bounded drain, Harness/SQLite/worker/viewer/box counts return to baseline. Assess the full 20-cycle heap series against a matched idle control, reporting normal-use and forced-GC observations separately. Unexplained persistent growth leaves the criterion open. | Byte-for-byte heap equality confuses runtime noise/caches with leaks; a single before/after sample proves neither. No memory ceiling is reinstated. |

Record agreed decisions before implementation. Freeze source ground truth before scoring,
keep offline/live authorization separate, obtain the independent audit, and stop for the
owner verdict. Steps 6–7 remain outside this request.

## 39. Explicit Gate 5 pilot authorization

The owner answered **yes, you have my explicit permission; continue Gate 5** to the
named pilot request. This supersedes the previous missing-pilot-authorization status,
not the safety prerequisites or the separate full-run approval.

- Destination **`https://serveras.click/v1`**, provider **asai**, model **`asai/gpt-6.1-sol`**.
- Physical page **2** of each of the four planned files/slots: Biologi question and
  scheme; Sejarah question and K2 scheme. Originals remain unchanged.
- One invocation per input at each of **medium** and **high**, with distinct mappings
  verified locally before live execution. **8 initial requests; at most 24 upstream
  inference attempts total**, including every automatic retry, timeout and HTTP error.
- No temperature/output-token override. Shipped 1600 px raster, native scheme route,
  40 s warning, 60 s cutoff and two-retry cap are unchanged.
- Remaining offline safeguards, source-ledger freeze and enforceable send-boundary
  cap/destination/settings binding are prerequisites, not optional follow-up work.
- Use the normal app-main credential mechanism in a disposable profile. Never show,
  log, put in source/config manifests or send an API key to the renderer. Do not alter
  the owner's profile or export plaintext credentials.
- Review pilot evidence before authorizing the 94-page full run. No full run, manual
  Retry/Analyze again, new dataset or live-provider crash replay is authorized.

Rejected: interpreting authorization as unlimited spend or full Gate 5 acceptance.
The pilot is diagnostic and cannot establish the 36-page timeout rate or whole-paper
accuracy. The final audit and owner verdict, and no Steps 6–7 work, still apply.

## 40. Authorize the narrow recovered-run correction

The owner answered **yes you may, continue Gate 5** to the proposed correction: expose
Continue for recovered idle work, retain the same run and saved pages, and never start
it automatically. Revalidate all three real-PDF crash cases through UI without the
previous diagnostic `analysis:start` bypass before proceeding under §39's pilot approval.

Main owns the activity decision. On `analysis:state`, durable `running`/`stopping` with
neither a runner claim nor a work admission is presented as `stopped`; staleness still
wins. This read projection does not rewrite the raw manifest or page documents, reset
counters, change file/range fingerprints or create a new run. The existing Continue
control and normal preflight resume the original run explicitly. Live/admitted work
remains in progress. No new status/channel, model default or configuration policy.

Rejected: automatic resume on open (spends without a gesture), keeping an inert Stop
button (the measured failure), or minting a new analysis (loses replay protection).
The separate premature-Start defect is not included in this narrow permission. Heap
acceptance remains open. Pilot permission/cap are unchanged; no full run or Steps 6–7.

## 41. Permit isolated credential bootstrap correction and one pilot restart

The owner answered **“yes you may.”** to correcting only the disposable-profile credential
setup through normal app-main storage, then restarting the **unsent** pilot under the same
24-attempt ceiling. The first one-shot collection failed all eight tasks before fetch;
its audited ledger records **zero upstream attempts**, not eight consumed requests.

- One corrected bootstrap/restart is authorized for the original §39 eight-input matrix,
  endpoint, model, medium/high efforts and unchanged production settings. This is a narrow
  exception to the no-manual-rerun restriction, not unrestricted Retry/Analyze again.
- Prove the revised bootstrap offline with a synthetic credential before staging the real
  encrypted credential. If additional opaque safeStorage profile context is necessary,
  copy only the required context into the disposable profile before startup; normal product
  main remains the only place that resolves plaintext credentials. Never inspect/export a
  plaintext key or put it in renderer, scripts, manifests, logs or chat. No owner-profile writes
  or security-backend downgrade is permitted.
- Preserve the failed run and sentinel. Bind the old zero-send receipt and original source/
  effort matrix to fresh offline preflight and enforce **24 total upstream attempts across
  the original execution plus this restart**, including all retries, timeouts and errors.
  No additional restart is authorized if this one fails.
- No fix to the misleading credential message, premature Start, heap finding or other product
  issue is included. Full run, new files/models/settings and Steps 6–7 remain unapproved.

Rejected: treating unused budget as automatic restart permission, bypassing safeStorage,
copying/exporting plaintext credentials, resetting paid-attempt accounting, or expanding the
pilot. Actual credential usability and real-provider quality remain unverified until measured.

## 42. Offline source-quality corrections; medium for subsequent Gate 5 analysis

The owner approved a **no-paid-request correction pass** for printed parent numbering,
Roman grouping/accepted boxes and shared-stimulus linkage, with offline validation. After
asking which model the trials used, the owner said **“only use medium from now on, continue
and you have my permission.”**

- Continue only those source-quality corrections in Phase 3 Gate 5. Retain printed parent
  evidence from the same page/slot; never invent a missing Arabic parent or borrow it from
  another PDF. Keep Roman fragments/marks together without dropping provenance, excluding
  unrelated/shared material from accepted boxes. Represent shared text as linked stimulus,
  not an extra answerable question identity.
- Future Gate 5 page-analysis calls, **if separately authorized**, use **medium** through the
  existing model/role configuration. Do not hardcode a product model/effort default, change
  other roles or overwrite the owner's profile. Medium completion is not source acceptance.
- This permission supplies **no new paid request**, full run, manual retry/restart or use of
  the remaining14 attempts. Current paid accounting stays **10/24**. The 60 s deadline and
  other production request settings do not change.
- No separate premature-Start, credential-message, heap or confusable-glyph correction is
  included; do not silently widen the pass. Steps 6–7 and Gate 5 acceptance remain pending.

Implementation constraints are recorded before code in spec v4.28/§4A.33 and the contract:
source-referenced native composite identifiers, page-scoped unresolved Roman families and
explicit shared-text blocks. These implement the existing source/grouping/linkage requirements,
not permission for fresh model evidence. Rejected: selecting high again for further Gate 5
experiments, copying numbers across slots, relaxing rejected-box safety, or declaring offline
replay to be new real-provider accuracy evidence.

## 43. Continue through Gate 5, including bounded paid validation

The owner then explicitly authorized **“anything, either using paid calls, modifying files,
docs etcetera, only stop until gate 5 is finished.”** This supersedes §42's no-new-paid-work
restriction and the earlier pending full-run authorization, **only within Gate 5**.

- Complete the Gate5 corrections, necessary offline validation, bounded medium-only real-paper
  validation and the planned **94-page** Biologi/Sejarah run; investigate/fix other measured
  blockers needed for Gate5. Do not pause merely for another intermediate Gate5 approval.
- Keep the selected provider/model/destination and original PDFs; preserve frozen failures,
  source truth and request accounting. Use medium via configuration, never a shipped default.
  The 40s/60s/two-retry policy and source/heap acceptance criteria are not waived or weakened.
- The original pilot closes at **10 actual upstream attempts**. Keep it immutable, not reset.
  Declare and enforce each new run's page/payload allowlist and attempt ceiling before sending;
  charge every HTTP attempt/timeout/retry. No open-ended retry loop. An initial conservative
  campaign is a four-input medium check (up to12 attempts) plus the planned94-page run
  (up to282 attempts), **294 new attempts maximum for that campaign**, separate from prior10.
  This arithmetic is an implementation limit, not a price quoted or numeric budget selected
  by the owner; the endpoint has not supplied pricing. Any later necessary campaign must have
  its own documented finite scope/ceiling and retain aggregate accounting.
- Credentials remain normal app-main only, in disposable profiles; no plaintext export,
  renderer/key/log exposure, owner-profile damage, security-default downgrade or dependency
  added solely for a later phase. Keep the owner's existing dirty tree and lockfile intact.
- Independent source/evidence review is still required, with no additional app/provider
  requests by auditors. Record failed checks honestly. Do not manufacture a pass by changing
  expected truth or treating complete as correct. If acceptance cannot be established, report
  the precise blocker instead of declaring Gate5 finished.
- Stop at Gate5's evidence/acceptance report. This does not authorize Steps6–7, later product
  phases or silently supplying the final human-owner verdict.

Rejected: retaining the previous no-paid-work veto after this explicit permission, treating
permission as an unlimited unmetered loop, rerunning already committed pages without cause,
using high again, expanding the dataset/provider, or lowering criteria to force completion.

## 44. Gate 5 review artifacts, not a reviewer session

The owner clarified that there was never a separate reviewer session. Gate 5's independent
technical reviews arrived as managed artifacts, not through a live `review` peer. Use the
same artifact-based process for the outstanding independent source and evidence reviews;
link the published reports on disk and report directly to the owner. No Intercom handoff,
retry, or reviewer-session setup is required. Earlier Intercom attempts remain historical
records of attempted delivery, not evidence of a reviewer session or a gate blocker.

This is a reporting correction only. It does not waive independent review, change the
managed-artifact requirement in spec §4A.34, change the request limits, or replace the owner's
final verdict. Rejected: treating a managed review artifact as a live session, or dropping
independent review just because there is no live session.

## 45. Unified Vision clarifications (spec v5.1)

The owner approved three clarifications before implementation. Incomplete coverage always means unknown, never an early suspicious verdict. With complete coverage any drift matters, including section-only drift. Continue restores only the immediately adjacent, committed same-slot predecessor, not the most recent page across a gap. Keep a whole-family printed total in parent metadata, not as a child cap or a fabricated gradable unit; an explicit unit-specific total can supply that unit’s cap.

## 46. Gate 5 owner sign-off (spec v5.4)

The owner approved Gate 5 on the v5.3 verification record at `210a5dc` and requested a
committed checkpoint before moving to Phase 4. See the [sign-off](#owner-sign-off).
The reviewed live slices did not demonstrate positive scheme-body `<b>`/`<u>` recall. Record
that limitation as measured; do not treat approval as a positive anchor result or rewrite the
prior blocked records. This checkpoint starts neither Phase 3 Steps 6–7 nor Phase 4.

## LearnHarness reference

SPM Harness is heavily inspired by LearnHarness. The owner explicitly authorized
consulting its open-source code for agent setup. Local checkout: `~/Projects/Learn`
(`/home/psyop/Projects/Learn` on this host). This is a reference, not a runtime
path or dependency. Do not modify the reference checkout while inspecting it.

Inspected revision: `af2e5437f20691019f97d63686d83762f5e13d00`.

## Useful entry points

- `src/agent/models.ts`: one model/stream factory, resolved provider/model/thinking
  inputs, provider-source injection, per-operation custom-provider revalidation.
  It forwards `reasoning` to `streamSimple`; unset preferences and clamping are
  explicit. SPM must not adopt its default-thinking order or image-capability
  overrides without its own decision and measurements.
- `src/server/custom-provider.ts`: `createProvider`/`createModels` custom endpoint
  registration, main/server-held credential resolver, per-model base URL,
  reasoning capability metadata and `openai-completions` adapter. Its comments
  correctly distinguish `reasoning: true` from a UI thinking selection: without
  reasoning capability, a client may clamp requested high to off. Do not infer
  capability from a model-name string.
- `src/agent/subagents/pdf-reader.ts`: triage first, bounded extraction/rendering,
  rendered images placed directly in the reading agent's context, injected engine
  thinking forwarded per call, usage accounting and unread-finish guard. Its
  deliverable is a teaching brief, **not** exact formatting-anchor transcription;
  its selective reading strategy cannot substitute for full per-page scheme
  initialization in SPM. Native canvas is not automatically approved for SPM.
- `components/sidebar.tsx` (shell, not agent): the sidebar the SPM shell was restyled
  from — session rows (title over a mono meta line), a `SESSIONS` heading with a
  search field, and a three-segment kind filter. SPM adopted the layout, type ramp
  and palette but **dropped the kind filter** (decisions §31.2) because only one kind
  of session exists, and **reserved** the Practice row instead of building it.
- `components/settings/agent-section.tsx` (`segmentRow`, `saveSegment`,
  `deleteSegment`): the prompt-segment editor pattern SPM's Settings → Schemas copies
  — one editor open at a time, a read-only source view opposite the editable text, a
  `Save` that is inert until the draft differs from disk, `Delete` only where a file
  can be deleted, and a quiet inline confirmation (never a file path in the status).
  Its source files under `src/agent/prompts/` (a title, then plain English prose per
  fragment) are the model for how SPM's bundled schema `.md` files are written.

These are design references. Installed SPM package types and measured behavior
remain authoritative; Learn's dependencies and security model may differ.
SPM prompts remain Markdown files, not Learn's inline instruction strings.

## License and reuse

The inspected checkout's root `LICENSE` is **GNU Affero General Public License v3**,
not a permissive license. The owner permits source reuse, but that does not remove
upstream notice/source/license obligations. Before copying/adapting substantive
code, preserve provenance and notices and establish compatible licensing and
source-distribution obligations (including relevant network-use provisions).
The owner subsequently confirmed they intend to share SPM's source and accept
this copyleft reuse direction. This resolves the owner's distribution-intent
question, not the need to preserve upstream notices, provenance and applicable
license/source obligations for any actual reuse.
No substantive Learn source was copied in this probe; patterns were inspected.
Do not copy credentials, local settings, logs, user PDFs or private data.

## Owner lifecycle amendment

The owner now wants both PDFs initialized/read at new-session creation. This
supersedes the original prompt's separate initial Analyze action. Record that
workflow in SPM's own spec, keep local CRUD provider-independent, and visibly
block initialization when prerequisites are unavailable. No future-role execution
is authorized by “initialize both”. Bold anchors must work before Gate 2.

## Historical evidence

The following digest was consolidated from the previous documentation map. These reports
and independent reviews describe their original builds, not the shipped v5.x implementation.
Recover every full original from commit `1031994903c5073b8502234bffcc65a1556c7fe6`; no historical evidence was rewritten in Git.

| File | Covers |
|---|---|
| [`handoff/gate-5-v5-report.md`](#gate-5-verification-record) | **Gate 5 [owner-approved](#owner-sign-off)** for `210a5dc`, recorded in `f13306f`. Original blocked v5.2 record plus [v5.3 follow-up](#follow-up--v53-working-tree-owner-requested-rerun): 405 unit checks, 22 smoke, 18 Phase 2 and zero isolated leftovers; raw 7/7 live page results, Biologi continuation and Sejarah Q6 joins, fresh SIGKILL/Continue and dual-fixture teardown. Positive live anchor recall was not demonstrated. |
| [`handoff/unified-vision-report.md`](#archive-unified-vision-report) | v5.1 runtime refactor, offline suites, loopback SIGKILL and dual-viewer lifecycle. Not a real-paper accuracy verdict or Gate 5 acceptance. |
| [`handoff/gate-5-plan.md`](#archive-gate-5-plan) | **Retired v4.x Gate 5 plan.** Pilot permissions, campaign safeguards, 94-page collection and timing/viewer/heap criteria at their original checkpoints. Collection settled at 85/94 commits with nine failures; the final audit left acceptance blocked. Preserve the plan and evidence; do not use it to authorize or validate a v5.0 run. |
| [`phase3-gate1-report.md`](#archive-phase3-gate1-report) | Gate 1 result (PASS) on the probe. |
| [`phase3-probe-report.md`](#archive-phase3-probe-report) · [`phase3-closure-probe.md`](#archive-phase3-closure-probe) · [`phase3-closure-prompt.md`](#archive-phase3-closure-prompt) | Gate 1 probe history, the NO-GO findings and the closure run. |
| [`phase3-deepseek-retest.md`](#archive-phase3-deepseek-retest) · [`phase3-gpt-high-retest.md`](#archive-phase3-gpt-high-retest) | Model re-tests during the Gate 1 investigation. Both are annotated where they name the `checker` role as in-force configuration: that role was removed at spec v4.18 (decisions §32), and the annotation is how a frozen record stays honest without being rewritten. |
| [`handoff/gate-2-report.md`](#archive-gate-2-report) + [`audit-gate-2.md`](#archive-audit-gate-2), [`audit-gate-2-round2.md`](#archive-audit-gate-2-round2) | Gate 2 contract, its two audit rounds and the fix. |
| [`handoff/review-phase3-plan.md`](#archive-review-phase3-plan) | The independent review of the original gate plan. |
| [`handoff/gate-3a-report.md`](#archive-gate-3a-report) + [`review-gate-3a.md`](#archive-review-gate-3a) | Foundations: config, schema parser, prompt loader, Harness lifecycle, agent log. |
| [`handoff/gate-3b-i-report.md`](#archive-gate-3b-i-report) + [`review-gate-3b-i.md`](#archive-review-gate-3b-i) | Vision path, rounds 1–7 (deadline, admission, shutdown latch). |
| [`handoff/gate-3b-ii-report.md`](#archive-gate-3b-ii-report) + [`review-gate-3b-ii.md`](#archive-review-gate-3b-ii) | Digital/native path, rounds 1–6 (marks, geometry, routing). |
| [`handoff/gate-3c-report.md`](#archive-gate-3c-report) + [`review-gate-3c.md`](#archive-review-gate-3c) | Cross-page stitching, pairing, totals, unit/progress channels. |
| [`handoff/gate-3-doc-housekeeping-report.md`](#archive-gate-3-doc-housekeeping-report) | A documentation-only pass: which stale items were fixed. |
| [`handoff/gate-4-report.md`](#archive-gate-4-report) | Gate 4 (PASS, owner-approved): session screen, explorer status, question overlay. The box-frame retraction, the estimate channel, 5 self-found defects, and the full GPU/software × forced-cleanup/real-use overlay measurement matrix. |
| [`handoff/gate-5-offline-report.md`](#archive-gate-5-offline-report) | Gate 5 first checkpoint: Remove unlinks before viewer teardown on both slots at `83093b6`; baseline and loopback SIGKILL results. |
| [`handoff/gate-5-removal-correction-report.md`](#archive-gate-5-removal-correction-report) | Gate 5 second checkpoint: slot removal correction passes; ordinary analysed-session Close retained SQLite handles on that build. |
| [`handoff/gate-5-full-collection-report.md`](#archive-gate-5-full-collection-report) · [`collected/expected tables`](#archive-gate-5-full-collected-tables) · [`interruption audit`](#archive-audit-gate-5-full-interruption) · [`final evidence addendum`](#archive-audit-gate-5-full-final) | Full-stage collection settled after same-stage resume:85commits+9failed;115full/119fresh/133aggregate. Independent115witness verification, noBiologi resend, Sejarah36/36 with onecutoff; substantive source defects and incomplete viewer/heap acceptance.31source renders visually audited; mechanical94-page/138-unit tables are not accuracy acceptance. Manual checklist and blocked disposition; no Steps6–7. |
| [`handoff/gate-5-viewer-correction-report.md`](#archive-gate-5-viewer-correction-report) · [`review-gate-5-full-readiness.md`](#archive-review-gate-5-full-readiness) · [`round 2`](#archive-review-gate-5-full-readiness-round2) | Independent readiness review verifies sealed files/full preflight but blocks unbounded renderer workload on CDP loss. Local deadline/heartbeat/run guards pass 15 tests and loopback rehearsal -7; independent follow-up closes the collection blocker and conditionally clears only the unchanged full-stage collection. Extended 160-work-cycle heap series still grows; no heap acceptance. |
| [`handoff/gate-5-v433b-source-acceptance-report.md`](#archive-gate-5-v433b-source-acceptance-report) · [`audit-gate-5-v433b-check.md`](#archive-audit-gate-5-v433b-check) · [`review-gate-5-v433b-preflight.md`](#archive-review-gate-5-v433b-preflight) | Fresh check collected 4/4 in four sends; independent source acceptance with zero substantive findings. Fourteen historical plus four fresh = 18 aggregate. Unchanged-candidate 94/94 offline full preflight passes; no paid full stage. Supplemental viewer control passes 10 tests and loopback rehearsal after retained failures; independent review and heap acceptance remain open. |
| [`handoff/gate-5-fresh-campaign-report.md`](#archive-gate-5-fresh-campaign-report) · [`review-gate-5-fresh-campaign-preflight.md`](#archive-review-gate-5-fresh-campaign-preflight) | Fresh v4.33 medium campaign: 14 historical attempts pinned, 0/294 fresh, 308 aggregate ceiling; 4/4 offline replay and loopback viewer overlap. First review supports the check but flags full-only overlap; correction/fresh preflight completed, follow-up verdict unavailable after usage-limit error. Repeated heap/Delete evidence, heap still open. No new paid request or full/source acceptance. |
| [`handoff/gate-5-offline-source-fix-report.md`](#archive-gate-5-offline-source-fix-report) · [`review-gate-5-live-corrections.md`](#archive-review-gate-5-live-corrections) · [`round 2`](#archive-review-gate-5-live-corrections-round2) · [`round 3`](#archive-review-gate-5-live-corrections-round3) | Offline follow-up to two live-source blockers: own numbered intro/figure derivation and source-referenced Roman mark scope. First reviews blocked scope edge cases; final candidate has 721 tests and saved-evidence replay; round 3 closes the scoped code blockers. No new paid request or source-accepted run. |
| [`handoff/gate-5-live-check-report.md`](#archive-gate-5-live-check-report) · [`audit-gate-5-live-check.md`](#archive-audit-gate-5-live-check) | Actual §43 medium check: 4/4 commits, 4/12 check attempts, no 40 s warning/60 s cutoff. Independent **BLOCK-FULL** on Biologi `(c)` geometry and maximum scope; exact artifact digests; no 94-page run. |
| [`handoff/gate-5-offline-readiness-report.md`](#archive-gate-5-offline-readiness-report) | §43 offline follow-up: verified-estimate UI gating, old-build negative control, fresh four-input preflight, analysed-session Delete ordering and repeated heap measurements. Technical offline evidence only; heap remains open and the live check is unstarted. |
| [`handoff/gate-5-campaign-signal-report.md`](#archive-gate-5-campaign-signal-report) · [`review-gate-5-campaign-preflight-round2.md`](#archive-review-gate-5-campaign-preflight-round2) · [`round 3`](#archive-review-gate-5-campaign-preflight-round3) | Additive §43 checkpoint: round 2 left one early-signal alias blocker; round 3 closes it. Exclusive halt creation after lease plus path validation; fresh 21/21 tests and 4/4 offline replay, zero paid attempts. Retained GTK failure and successful retry. |
| [`handoff/gate-5-campaign-continuation-report.md`](#archive-gate-5-campaign-continuation-report) · [`review-gate-5-source-corrections.md`](#archive-review-gate-5-source-corrections) · [`review-gate-5-source-corrections-round2.md`](#archive-review-gate-5-source-corrections-round2) · [`review-gate-5-frozen-provenance.md`](#archive-review-gate-5-frozen-provenance) · [`review-gate-5-campaign-preflight.md`](#archive-review-gate-5-campaign-preflight) | §43 offline checkpoint: source correction reviews, preserved 94-page ground truth and 10-send journal, guarded four-payload medium preflight, loopback SIGKILL and lifecycle regressions. First guard review blocked paid use; follow-up controls are offline evidence only. Controlled heap deltas stay open. No paid or Gate 5 acceptance. |
| [`handoff/gate-5-pilot-restart-report.md`](#archive-gate-5-pilot-restart-report) + [`audit-gate-5-pilot-restart.md`](#archive-audit-gate-5-pilot-restart) | Actual §41 pilot: 10/24 upstream attempts, seven committed outputs and high Sejarah scheme exhausted at three timeouts. Per-input timing/usage and source subparts/marks/tags/styles/boxes; independent source-first audit supports partial publication but identifies 4 P1 findings + 1 P2 glyph. Accepted null geometry/raw-vs-stitched distinctions and correct printed-total handling recorded. Not whole-paper or Gate5 acceptance; no further spending/full run. |
| [`handoff/gate-5-credential-restart-report.md`](#archive-gate-5-credential-restart-report) + [`review-gate-5-restart-preflight.md`](#archive-review-gate-5-restart-preflight), [`review-gate-5-restart-preflight-addendum.md`](#archive-review-gate-5-restart-preflight-addendum) | §41 bootstrap fix before live restart: normal application identity/private paths, synthetic negative controls and main-only availability, exact original eight hashes and fresh 24-local-attempt cap proof. Review supports technical prerequisites; count P2 closed by fresh 696/696, prior skipped/failed runs retained. 0/24 remote attempts at this checkpoint. |
| [`handoff/gate-5-pilot-report.md`](#archive-gate-5-pilot-report) + [`audit-gate-5-pilot.md`](#archive-audit-gate-5-pilot) | Named pilot driver ran once but all 8 tasks failed local credential resolution before fetch: 0/24 upstream attempts, no quality/latency/cost comparison. Opaque ciphertext staging removed with disposable profile; no rerun/workaround. Independent audit supports the blocked disposition with no findings. Setup/restart approval needed; not Gate 5 acceptance. |
| [`handoff/gate-5-recovery-report.md`](#archive-gate-5-recovery-report) + [`review-gate-5-recovery.md`](#archive-review-gate-5-recovery), [`review-gate-5-recovery-round2.md`](#archive-review-gate-5-recovery-round2) | Authorized recovered-run correction: coherent idle projection, same-run stopping recovery, negative controls and 3/3 actual UI crash recoveries; 696 unit tests. First review found completion/read race; round 2 closes it. Offline pilot fingerprints/cap proof recorded; [`review-gate-5-pilot-preflight.md`](#archive-review-gate-5-pilot-preflight) confirms source/settings/budget binding. No live attempts yet at this checkpoint. |
| [`handoff/gate-5-prepilot-report.md`](#archive-gate-5-prepilot-report) + [`audit-gate-5-prepilot.md`](#archive-audit-gate-5-prepilot) | Pilot authorization recorded; real-paper native import/schema controls, 3 MB real-raster fallback, matched viewer/heap controls and physical-page recovery. **BLOCKED**: all three reopened cases lack UI Continue; 0/24 paid attempts used. |
| [`handoff/gate-5-report.md`](#archive-gate-5-report) + [`audit-gate-5-offline.md`](#archive-audit-gate-5-offline) | Prior Gate 5 checkpoint on frozen `924c341` including viewer polish: regression, removal, lifecycle, local crash and real-clock deadline evidence; **incomplete, not acceptance**. Independent partial-evidence audit records budget, heap/control, attribution, UI and source-scoring gaps; no final live-evidence verdict. |
| [`handoff/gate-5-blocker-fixes-report.md`](#archive-gate-5-blocker-fixes-report) | Pre-measurement validation: Close/switch, estimate cancellation, clean-build assets, smoke cleanup and both Remove probes verified offline. Not Gate 5 acceptance. |
| [`pdf-initialization.md`](#archive-pdf-initialization) | The Phase 3 initialization *design* note. Superseded in places by the contract; read it for rationale, not for current rules. |

### Archive index

- <a id="archive-audit-gate-2-round2"></a>`docs/handoff/audit-gate-2-round2.md` — `git show 1031994903c5:docs/handoff/audit-gate-2-round2.md`
- <a id="archive-audit-gate-2"></a>`docs/handoff/audit-gate-2.md` — `git show 1031994903c5:docs/handoff/audit-gate-2.md`
- <a id="archive-audit-gate-5-full-final"></a>`docs/handoff/audit-gate-5-full-final.md` — `git show 1031994903c5:docs/handoff/audit-gate-5-full-final.md`
- <a id="archive-audit-gate-5-full-interruption"></a>`docs/handoff/audit-gate-5-full-interruption.md` — `git show 1031994903c5:docs/handoff/audit-gate-5-full-interruption.md`
- <a id="archive-audit-gate-5-live-check"></a>`docs/handoff/audit-gate-5-live-check.md` — `git show 1031994903c5:docs/handoff/audit-gate-5-live-check.md`
- <a id="archive-audit-gate-5-offline"></a>`docs/handoff/audit-gate-5-offline.md` — `git show 1031994903c5:docs/handoff/audit-gate-5-offline.md`
- <a id="archive-audit-gate-5-pilot-restart"></a>`docs/handoff/audit-gate-5-pilot-restart.md` — `git show 1031994903c5:docs/handoff/audit-gate-5-pilot-restart.md`
- <a id="archive-audit-gate-5-pilot"></a>`docs/handoff/audit-gate-5-pilot.md` — `git show 1031994903c5:docs/handoff/audit-gate-5-pilot.md`
- <a id="archive-audit-gate-5-prepilot"></a>`docs/handoff/audit-gate-5-prepilot.md` — `git show 1031994903c5:docs/handoff/audit-gate-5-prepilot.md`
- <a id="archive-audit-gate-5-v433b-check"></a>`docs/handoff/audit-gate-5-v433b-check.md` — `git show 1031994903c5:docs/handoff/audit-gate-5-v433b-check.md`
- <a id="archive-gate-2-report"></a>`docs/handoff/gate-2-report.md` — `git show 1031994903c5:docs/handoff/gate-2-report.md`
- <a id="archive-gate-3-doc-housekeeping-report"></a>`docs/handoff/gate-3-doc-housekeeping-report.md` — `git show 1031994903c5:docs/handoff/gate-3-doc-housekeeping-report.md`
- <a id="archive-gate-3a-report"></a>`docs/handoff/gate-3a-report.md` — `git show 1031994903c5:docs/handoff/gate-3a-report.md`
- <a id="archive-gate-3b-i-report"></a>`docs/handoff/gate-3b-i-report.md` — `git show 1031994903c5:docs/handoff/gate-3b-i-report.md`
- <a id="archive-gate-3b-ii-report"></a>`docs/handoff/gate-3b-ii-report.md` — `git show 1031994903c5:docs/handoff/gate-3b-ii-report.md`
- <a id="archive-gate-3c-report"></a>`docs/handoff/gate-3c-report.md` — `git show 1031994903c5:docs/handoff/gate-3c-report.md`
- <a id="archive-gate-4-handoff"></a>`docs/handoff/gate-4-handoff.md` — `git show 1031994903c5:docs/handoff/gate-4-handoff.md`
- <a id="archive-gate-4-report"></a>`docs/handoff/gate-4-report.md` — `git show 1031994903c5:docs/handoff/gate-4-report.md`
- <a id="archive-gate-5-blocker-fixes-report"></a>`docs/handoff/gate-5-blocker-fixes-report.md` — `git show 1031994903c5:docs/handoff/gate-5-blocker-fixes-report.md`
- <a id="archive-gate-5-campaign-continuation-report"></a>`docs/handoff/gate-5-campaign-continuation-report.md` — `git show 1031994903c5:docs/handoff/gate-5-campaign-continuation-report.md`
- <a id="archive-gate-5-campaign-signal-report"></a>`docs/handoff/gate-5-campaign-signal-report.md` — `git show 1031994903c5:docs/handoff/gate-5-campaign-signal-report.md`
- <a id="archive-gate-5-credential-restart-report"></a>`docs/handoff/gate-5-credential-restart-report.md` — `git show 1031994903c5:docs/handoff/gate-5-credential-restart-report.md`
- <a id="archive-gate-5-fresh-campaign-report"></a>`docs/handoff/gate-5-fresh-campaign-report.md` — `git show 1031994903c5:docs/handoff/gate-5-fresh-campaign-report.md`
- <a id="archive-gate-5-full-collected-tables"></a>`docs/handoff/gate-5-full-collected-tables.md` — `git show 1031994903c5:docs/handoff/gate-5-full-collected-tables.md`
- <a id="archive-gate-5-full-collection-report"></a>`docs/handoff/gate-5-full-collection-report.md` — `git show 1031994903c5:docs/handoff/gate-5-full-collection-report.md`
- <a id="archive-gate-5-live-check-report"></a>`docs/handoff/gate-5-live-check-report.md` — `git show 1031994903c5:docs/handoff/gate-5-live-check-report.md`
- <a id="archive-gate-5-offline-readiness-report"></a>`docs/handoff/gate-5-offline-readiness-report.md` — `git show 1031994903c5:docs/handoff/gate-5-offline-readiness-report.md`
- <a id="archive-gate-5-offline-report"></a>`docs/handoff/gate-5-offline-report.md` — `git show 1031994903c5:docs/handoff/gate-5-offline-report.md`
- <a id="archive-gate-5-offline-source-fix-report"></a>`docs/handoff/gate-5-offline-source-fix-report.md` — `git show 1031994903c5:docs/handoff/gate-5-offline-source-fix-report.md`
- <a id="archive-gate-5-pilot-report"></a>`docs/handoff/gate-5-pilot-report.md` — `git show 1031994903c5:docs/handoff/gate-5-pilot-report.md`
- <a id="archive-gate-5-pilot-restart-report"></a>`docs/handoff/gate-5-pilot-restart-report.md` — `git show 1031994903c5:docs/handoff/gate-5-pilot-restart-report.md`
- <a id="archive-gate-5-plan"></a>`docs/handoff/gate-5-plan.md` — `git show 1031994903c5:docs/handoff/gate-5-plan.md`
- <a id="archive-gate-5-prepilot-report"></a>`docs/handoff/gate-5-prepilot-report.md` — `git show 1031994903c5:docs/handoff/gate-5-prepilot-report.md`
- <a id="archive-gate-5-recovery-report"></a>`docs/handoff/gate-5-recovery-report.md` — `git show 1031994903c5:docs/handoff/gate-5-recovery-report.md`
- <a id="archive-gate-5-removal-correction-report"></a>`docs/handoff/gate-5-removal-correction-report.md` — `git show 1031994903c5:docs/handoff/gate-5-removal-correction-report.md`
- <a id="archive-gate-5-report"></a>`docs/handoff/gate-5-report.md` — `git show 1031994903c5:docs/handoff/gate-5-report.md`
- <a id="archive-gate-5-v433b-source-acceptance-report"></a>`docs/handoff/gate-5-v433b-source-acceptance-report.md` — `git show 1031994903c5:docs/handoff/gate-5-v433b-source-acceptance-report.md`
- <a id="archive-gate-5-viewer-correction-report"></a>`docs/handoff/gate-5-viewer-correction-report.md` — `git show 1031994903c5:docs/handoff/gate-5-viewer-correction-report.md`
- <a id="archive-review-gate-3a"></a>`docs/handoff/review-gate-3a.md` — `git show 1031994903c5:docs/handoff/review-gate-3a.md`
- <a id="archive-review-gate-3b-i"></a>`docs/handoff/review-gate-3b-i.md` — `git show 1031994903c5:docs/handoff/review-gate-3b-i.md`
- <a id="archive-review-gate-3b-ii"></a>`docs/handoff/review-gate-3b-ii.md` — `git show 1031994903c5:docs/handoff/review-gate-3b-ii.md`
- <a id="archive-review-gate-3c"></a>`docs/handoff/review-gate-3c.md` — `git show 1031994903c5:docs/handoff/review-gate-3c.md`
- <a id="archive-review-gate-5-campaign-preflight-round2"></a>`docs/handoff/review-gate-5-campaign-preflight-round2.md` — `git show 1031994903c5:docs/handoff/review-gate-5-campaign-preflight-round2.md`
- <a id="archive-review-gate-5-campaign-preflight-round3"></a>`docs/handoff/review-gate-5-campaign-preflight-round3.md` — `git show 1031994903c5:docs/handoff/review-gate-5-campaign-preflight-round3.md`
- <a id="archive-review-gate-5-campaign-preflight"></a>`docs/handoff/review-gate-5-campaign-preflight.md` — `git show 1031994903c5:docs/handoff/review-gate-5-campaign-preflight.md`
- <a id="archive-review-gate-5-fresh-campaign-preflight"></a>`docs/handoff/review-gate-5-fresh-campaign-preflight.md` — `git show 1031994903c5:docs/handoff/review-gate-5-fresh-campaign-preflight.md`
- <a id="archive-review-gate-5-frozen-provenance"></a>`docs/handoff/review-gate-5-frozen-provenance.md` — `git show 1031994903c5:docs/handoff/review-gate-5-frozen-provenance.md`
- <a id="archive-review-gate-5-full-readiness-round2"></a>`docs/handoff/review-gate-5-full-readiness-round2.md` — `git show 1031994903c5:docs/handoff/review-gate-5-full-readiness-round2.md`
- <a id="archive-review-gate-5-full-readiness"></a>`docs/handoff/review-gate-5-full-readiness.md` — `git show 1031994903c5:docs/handoff/review-gate-5-full-readiness.md`
- <a id="archive-review-gate-5-live-corrections-round2"></a>`docs/handoff/review-gate-5-live-corrections-round2.md` — `git show 1031994903c5:docs/handoff/review-gate-5-live-corrections-round2.md`
- <a id="archive-review-gate-5-live-corrections-round3"></a>`docs/handoff/review-gate-5-live-corrections-round3.md` — `git show 1031994903c5:docs/handoff/review-gate-5-live-corrections-round3.md`
- <a id="archive-review-gate-5-live-corrections"></a>`docs/handoff/review-gate-5-live-corrections.md` — `git show 1031994903c5:docs/handoff/review-gate-5-live-corrections.md`
- <a id="archive-review-gate-5-pilot-preflight"></a>`docs/handoff/review-gate-5-pilot-preflight.md` — `git show 1031994903c5:docs/handoff/review-gate-5-pilot-preflight.md`
- <a id="archive-review-gate-5-recovery-round2"></a>`docs/handoff/review-gate-5-recovery-round2.md` — `git show 1031994903c5:docs/handoff/review-gate-5-recovery-round2.md`
- <a id="archive-review-gate-5-recovery"></a>`docs/handoff/review-gate-5-recovery.md` — `git show 1031994903c5:docs/handoff/review-gate-5-recovery.md`
- <a id="archive-review-gate-5-restart-preflight-addendum"></a>`docs/handoff/review-gate-5-restart-preflight-addendum.md` — `git show 1031994903c5:docs/handoff/review-gate-5-restart-preflight-addendum.md`
- <a id="archive-review-gate-5-restart-preflight"></a>`docs/handoff/review-gate-5-restart-preflight.md` — `git show 1031994903c5:docs/handoff/review-gate-5-restart-preflight.md`
- <a id="archive-review-gate-5-source-corrections-round2"></a>`docs/handoff/review-gate-5-source-corrections-round2.md` — `git show 1031994903c5:docs/handoff/review-gate-5-source-corrections-round2.md`
- <a id="archive-review-gate-5-source-corrections"></a>`docs/handoff/review-gate-5-source-corrections.md` — `git show 1031994903c5:docs/handoff/review-gate-5-source-corrections.md`
- <a id="archive-review-gate-5-v433b-preflight"></a>`docs/handoff/review-gate-5-v433b-preflight.md` — `git show 1031994903c5:docs/handoff/review-gate-5-v433b-preflight.md`
- <a id="archive-review-phase3-plan"></a>`docs/handoff/review-phase3-plan.md` — `git show 1031994903c5:docs/handoff/review-phase3-plan.md`
- <a id="archive-unified-vision-report"></a>`docs/handoff/unified-vision-report.md` — `git show 1031994903c5:docs/handoff/unified-vision-report.md`
- <a id="archive-pdf-initialization"></a>`docs/pdf-initialization.md` — `git show 1031994903c5:docs/pdf-initialization.md`
- <a id="archive-phase3-closure-probe"></a>`docs/phase3-closure-probe.md` — `git show 1031994903c5:docs/phase3-closure-probe.md`
- <a id="archive-phase3-closure-prompt"></a>`docs/phase3-closure-prompt.md` — `git show 1031994903c5:docs/phase3-closure-prompt.md`
- <a id="archive-phase3-deepseek-retest"></a>`docs/phase3-deepseek-retest.md` — `git show 1031994903c5:docs/phase3-deepseek-retest.md`
- <a id="archive-phase3-gate1-report"></a>`docs/phase3-gate1-report.md` — `git show 1031994903c5:docs/phase3-gate1-report.md`
- <a id="archive-phase3-gpt-high-retest"></a>`docs/phase3-gpt-high-retest.md` — `git show 1031994903c5:docs/phase3-gpt-high-retest.md`
- <a id="archive-phase3-probe-report"></a>`docs/phase3-probe-report.md` — `git show 1031994903c5:docs/phase3-probe-report.md`
- <a id="archive-phase3-prompt"></a>`docs/phase3-prompt.md` — `git show 1031994903c5:docs/phase3-prompt.md`

Other full originals retained at the same commit: `docs/phase3-contract.md`, `docs/phase3-progress.md`,
`docs/handoff/gate-5-v5-report.md`, `docs/handoff/decisions.md`, `docs/learnharness-reference.md`, and `docs/doc-map.md`.
For example, `git show 1031994903c5:docs/phase3-progress.md` restores the unabridged
round-by-round progress history and original commit references.
