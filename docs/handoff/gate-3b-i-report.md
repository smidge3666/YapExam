# Gate 3b-i report — scanned-page (vision) path end to end

**Date:** 2026-11-21
**Gate:** 3b-i only. No next gate started, no paid call made.
**Starting tip:** `9e08d643c58bd02d7b95c2cafe4680eef4396a2b`, verified with `git cat-file -t` → `commit`, and `git rev-parse HEAD` matched before the first edit.
**Ending tip:** read `git log -1` — this report does not contain its own commit hash.

---

## 1. Owner decisions, recorded before dependent code (rule 19)

The owner's Gate 3b-i message stated four things. Each is now in
[`decisions.md`](decisions.md) §21 **and** reconciled in `master-spec.md` v4.8 → **v4.9**
(§4A.20) and `docs/phase3-contract.md` (§15, §16h, §16i, §9.1, §9.2) **in the same commit
as the code that depends on them**.

| Owner statement | Recorded | Spec/contract change made before code |
|---|---|---|
| "Defer the paid Sejarah diagnostic… 0 paid calls" | §21.1 | Spec §4A.20 row 4; contract new §16i |
| "Extract scheme marks independently, without question-paper marks as input" | §21.2 | Spec §4A.20 rows 1–2; contract new §16h, with the input enforced by the *type* of `PageCallInput` |
| "Preserve both sources for comparison in Gate 3c" | §21.2 | Contract §16h.2/§16h.3; comparison explicitly deferred to 3c |
| "Keep the public parser result format from contract §15" | §21.3 | Contract §15 marked normatively as the public boundary; `parseSchema()` added |

**Conflict that had to be reconciled, not silently resolved.** `decisions.md` §9 said *"the
question paper's marks may be passed as read-only context to scheme analysis"*, and
`docs/pdf-initialization.md` recommended a "question-first index" passed to scheme analysis.
Both contradict the owner's instruction. §9 and the recommendation are **withdrawn for
Phase 3** in the spec (§4A.20) and in decisions.md §21.2, with the reasoning recorded: if one
source informs the other, a disagreement between them can no longer be measured, which is
exactly what Gate 3c needs to compare.

---

## 2. What was built

Gate 3b-i ships the vision producer only (owner §19.1). Twelve new modules:

**`src/app/main/analysis/`**

| File | Responsibility |
|---|---|
| `analysis-docs.ts` | The three Durable Documents, with explicit `scope`/`history`/`fork`/`initial`/`checkpointWhen` (see §3) |
| `page-task.ts` | `AnalyzePageTask`: one task per page, phases `pick → call → validate → commit` |
| `page-validation.ts` | Strict ordered reply validation and the shared host normaliser; the three failure classes |
| `page-errors.ts` | The §16 taxonomy: code assignment, retryability, fixed safe messages |
| `page-model-caller.ts` | The one model-call seam; the only `pi-ai` chat call site |
| `bitmap-broker.ts` | Per-page bitmap handoff, cap enforcement, one-in-flight, committed-page refusal |
| `page-routing.ts` | `digitalTextRunMin` routing, with the not-built digital path recorded as a reason |
| `page-range.ts` | Pure range parsing/validation (empty and out-of-range rejected, never clamped) |
| `run-manifest.ts` | Staleness (one definition), run ids, page keys |
| `analysis-host.ts` | Per-conversation host registration (see §3.4 for why) |
| `analysis-runner.ts` | Sequential admission, counters, stop/resume, re-run bookkeeping |
| `session-analysis.ts` | One Harness per session, the runner, the broker, bitmap submission |
| `analysis-ipc.ts` | 7 invoke channels, validation, toasts + logs, deletion ordering |
| `analysis-prompt.ts`, `analysis-blocking.ts` | Prompt entry point; block reasons and their rule-14 pairing |

**`src/app/renderer/`**

| File | Responsibility |
|---|---|
| `analysis-rasteriser.ts` | Separate PDF.js instance, one page at a time, `showText` count, nothing retained |
| `analysis-bridge.ts` | Answers `analysis:requestPage`, submits bytes + digest, exactly one over-cap re-render |
| `analysis-renderer-config.ts` | The two values the renderer needs, mirrored (not the whole config) |

Modified: `src/shared/analysis.ts` (new, vocabulary), `src/shared/ipc.ts` (7 invoke + 1 push),
`src/app/preload/index.ts` (one subscriber), `src/app/main/ipc-handlers.ts` (registration,
close-before-delete for session **and** subject), `src/app/renderer/ui/App.tsx` (bridge mount),
`src/app/main/analysis/analysis-config.ts` (one added value), `schema-parser.ts` (§15 boundary).

---

## 3. Design points that were forced by measurement, not chosen

### 3.1 The three Documents declare what the package allows

| Document | Scope | Declarations | Why |
|---|---|---|---|
| `PageAnalysisDoc` | session, family keyed by `pageKey` | `initial(seed)`, `checkpointWhen: () => true` | A committed page is never mutated; `history`/`fork` are `never` for session scope in the installed types |
| `RunStateDocToken` | conversation | `history: "latest"`, `fork: "initial"`, `checkpointWhen: deltas >= 64` | A status projection is never rewound; a fork must not inherit "running" |
| `AnalysisManifestDoc` | session | `initial()`, `checkpointWhen: () => true` | Rewritten rarely, always whole |

`QuestionUnit` is **not** declared: stitching is Gate 3c, and declaring a document nothing
writes would be scaffolding a later gate.

### 3.2 A discriminated-union checkpoint was required, and the failure was real

The first `PageTaskState` was one interface with `phase: "pick" | "call" | …`. Every phase
handler then saw its checkpoint narrowed to `never` (24 `TS2339` errors). The per-phase union
is load-bearing for `defineTask`, not stylistic, and is commented as such.

### 3.3 `JsonObject` and readonly arrays

Durable documents are `JsonObject`, whose index signature admits `JsonValue[]` but not
`readonly T[]`. The read-side shared types keep `readonly` (consumers must not mutate committed
data); the store shape is a separate mirror, copied at commit (`toBlockDocs`/`toFigureDocs`)
and read back (`fromBlockDocs`/`fromFigureDocs`). Weakening the read-side types to satisfy
storage would have been the wrong trade.

### 3.4 `HarnessOptions.settings` cannot carry host dependencies — measured

Registering the page task's dependencies under `settings: { analysis: deps }` produced a real
fault in the first end-to-end test:

```
{"status":"faulted","error":{"message":"analysis dependencies are not attached to the Harness settings"}}
```

`resolveSettings()` in the installed package projects a **fixed** set of fields; unknown keys
are dropped. Dependencies are therefore registered **per conversation** in
`analysis-host.ts`, which also avoids a module singleton letting two open sessions share one
model caller or key resolver. This is written down because it is the kind of thing that gets
"rediscovered" as a mystery.

### 3.5 `onResponse` does not fire for error replies — measured

Probing pi-ai with a loopback server: a 401 and a 429 both fired **nothing** through
`onResponse`, and the transport status is only visible in `errorMessage` as `"401: {...}"`.
The status is now observed in the `fetch` hook instead, so 429's `Retry-After` is available for
backoff. Measured directly:

```
$ node tmp/3bi-scratch/status-probe.mjs
onResponse fired: [] stop: error err: "401: {...}"
$ node tmp/3bi-scratch/status-probe2.mjs
fetch hook: [{"status":429,"retryAfter":"2"}] stop: error err: "429: {...}"
```

The provider's body is used only to pick a **code**, then discarded: `classifyModelFailure`
never copies provider text into a stored message (asserted in
`page-path-rules.test.ts`, "never copies provider text into the stored message").

### 3.6 Streaming is required by the adapter

A non-streaming JSON body makes pi-ai report `"Stream ended without finish_reason"`. The
loopback fakes stream SSE for that reason. That phrase is classified as
`empty_model_result` — a delivery failure, not a page with no content (owner §19.3).

---

## 4. Validation

```
$ npm test                     → Test Files 15 passed (15), Tests 241 passed (241)
$ npm run typecheck            → tsc node + tsc web, exit 0 (no output)
$ npm run build                → exit 0; pdf-assets copied to out/renderer/pdf-assets
$ node scripts/smoke.mjs       → 22/22 checks passed
$ npm run test:phase2          → 17/17 checks passed
```

Baseline was **136/136** unit at `9e08d64`; this gate adds **105** tests (nine existing files
untouched, five new). Per file:

| File | Tests | Covers |
|---|---:|---|
| `page-task.test.ts` | 7 | Task commits page + counters; provenance; digital routing as a recorded reason; range parse |
| `page-path.test.ts` | 25 | Retries, both guardrails, 401/429/5xx, slow warning, low confidence, cap, concurrency, kill/resume, single-page retry, independent extraction, §19.2 re-check |
| `page-model-seam.test.ts` | 6 | The **real** pi-ai path against loopback: auth header, image part, usage, cost null, 401, 429, abort, missing credential, and a full page commit |
| `page-path-rules.test.ts` | 56 | Parser §15 boundary, staleness matrix, reply classes, validation, zero-anchor, taxonomy, `Retry-After`, range matrix |
| `analysis-runner.test.ts` | 6 | Sequence, range selection, failures, stop/resume, single-run refusal, re-run bookkeeping |
| `session-lifecycle.test.ts` | 5 | Close-before-delete, no-op close, duplicate open, invalid ID, 20 cycles |

**Smoke teardown flake, reported as it happened.** One smoke run printed all 22 PASS lines and
then threw `ENOTEMPTY: rmdir '/tmp/spm-smoke-…'` from its own cleanup. Three consecutive reruns
passed 22/22 with no error. This is the pre-existing teardown race already recorded in the
gate plan, **not** attributable to this gate's changes; it was not "fixed" because it is not
mine and the cause is in the script's temp-dir removal, not the product.

---

## 5. Real-Electron end-to-end runs (0 paid calls)

All runs used the built app (`out/main/index.mjs`), a real `question://` PDF, the real renderer
rasteriser, the real page Task over real SQLite, and a **loopback** OpenAI-compatible server.

### 5.1 A full paper, 42 selected pages

| Measure | Result |
|---|---|
| Selected | question `1-2` + all 40 scheme pages = **42** |
| Committed | **42 / 42** |
| Failed | **0** |
| Model calls (endpoint count) | **42** — one per page, no retries |
| First page transcript | `1(a) <b>dua</b> jenis sel.` with `maximum` = 2 |
| Key in log | **absent** (`KEY_LEAK false`) |
| Request body size | 46 636–49 724 B per call (image included) |

The endpoint recorded exactly one `/models` discovery call and one `/chat/completions` per page.

### 5.2 SIGKILL mid-run, then reopen (the requirement's substance)

| Run | Committed before kill | Calls before kill | New calls after resume | Finished pages re-sent |
|---|---:|---:|---:|---:|
| A | 17 of 46 | 17 | **29** (= 46 − 17) | **0** |
| B | 20 of 46 | 20 | **26** (= 46 − 20) | **0** |

Reproduced twice with different kill points. The resumed run's `pagesDone` reached 46/46 and
status `complete`. Run C (killed after the run had already finished, 46/46) started a **new**
run and correctly paid 46 — a finished run is not a resume, and that difference is now recorded
in the run-id logic rather than assumed.

### 5.3 Two product defects these runs found and fixed

1. **A rate limiter throttled honest work.** With 30 bitmap submissions per 10 s, the 42-page
   loopback run stalled at page 30: submissions arrive faster than that window allows, and the
   refusal is invisible to the page Task. Removed rather than tuned, because `BitmapBroker`
   already admits one page at a time, so submissions are bounded by pages analysed. Recorded in
   contract §9.2 so the idea is not re-added as an untried improvement.
2. **`analysis:state` said `not_started` for a crashed run** whose SQLite file held 35 committed
   pages, because it only read an already-open Harness. Reading now opens the store
   (`ensureOpenForRead`), and a later `analysis:start` **replaces** the read-only host rather
   than reusing its deliberately-failing dependencies.

---

## 6. Behaviour verified against the contract, with numbers

| Requirement | Evidence |
|---|---|
| One Task per page; finished pages never re-sent | §5.2 tables: 29 and 26 new calls for 46 pages; `attempts: 1` on every committed page |
| Retry cap then a visible failure, never a guess | `page-path.test.ts`: malformed → retry → `empty_model_result` at attempt 2; null mark → 3 attempts (cap 2) → `null_mark_value` |
| `empty_model_result` is terminal | empty body → 1 call; `"null"` → 1 call; `{}` → 1 call, all `failed` |
| Null mark rule applies to **both** slots | scheme and question cases both `null_mark_value` |
| `zero_anchor_scheme` commits, does not fail | scheme page with marks + no anchors: `status: committed`, flag present, log line present; question slot not flagged |
| 401 no retry | 1 call, `unauthorized` |
| 5xx retried with backoff | 3 attempts, sleeps `[2000, 4000]` |
| 40 s warning, no failure | `analysis.model.slow` logged, page committed |
| Low confidence commits | `low_confidence` flag, 1 attempt |
| Image cap | broker refuses 11 B against a 10 B cap; page settles `image_too_large`/`page_failed`, 1 attempt |
| Already-committed page refused | `already_committed` before any model call |
| One in flight | second request rejects `busy` while the first is pending |
| Range: outside pages never requested | selected `5-6` on a 29-page paper: requests were exactly `q:05`, `q:06`; `q:01`/`q:03` never created |
| Range validation | 11-case matrix + order/duplicate normalisation (`"7, 5-6, 5"` → `[5,6,7]`) |
| Independent scheme extraction | `PageCallInput` keys are exactly `["image","pageNumber","promptText","signal","slot"]`; question/both-slot test shows `question_allocation` vs `criterion`+`maximum` stored separately, with disjoint observation ids |
| Staleness, one definition | matrix: identical → not stale; replaced/removed PDF → stale; range change → stale; schema/prompt edits absent by design; byte-identical replacement **not** stale (recorded assumption) |
| §19.2 re-check on the page Task | unregistered definition refuses admission and leaves no task; checkpoint carries identity only (no bitmap/reply); a faulted task reaches `onReport` |
| Delete safety | real SQLite: open → `closeForDeletion` → `rm -rf` with **no EBUSY on this host**; 20 open/close cycles leave only `session.sqlite*` |
| Toast + log per refusal | loopback app run: 2 refusals produced exactly **2 toasts** and 2 analysis log lines (the duplicate-toast bug was found and fixed) |
| Key never logged | loopback runs: `KEY_LEAK false`; `sk-` absent from `main.log` |

---

## 7. What this gate did **NOT** do

**No paid model calls (0 of 0 permitted).** The Sejarah three-call medium/low diagnostic is
**deferred, not run** (owner §21.1). Consequences, stated plainly:

- The **60 s timeout is not validated.** No test waits out a real 60 s call; the timeout path is
  exercised by an aborted signal and by classification unit tests only.
- **Provider image behaviour is not validated.** The 3 000 000 B cap is enforced locally and
  tested locally; whether the owner's provider accepts any size is **unknown**.
- **Real-paper accuracy is not measured.** Every reply in this gate was synthetic. No statement
  here about marks, bold recall or boxes on the owner's papers is evidence of quality.

**Not built (later gates, per owner §19.1 and §21.4):**
- Digital/native producer, native bold/underline extraction (3b-ii).
- Cross-page stitching, `QuestionUnit`, pairing, drift, printed-total checks (3c).
- `analysis:progress` push, `analysis:estimate`, `analysis:rerun`, `analysis:unit`,
  `session:removePdf`, `session:sha256` (3c/4). Contract §9.1 states the channel count is
  therefore **provisional** in this gate.
- Session screen, explorer icon, overlay, and every analysis-specific i18n key (Step 4).
- The pre-analysis confirm dialog (Step 4). Analysis currently starts from `analysis:start`;
  the dialog is the UI that will call it.

**Not verified:**
- **Windows file locking / EBUSY.** Linux only; said so in §6.
- Whole-paper real analysis on the owner's papers, and therefore any timing or cost claim.
- `<u>` recall on either path (unchanged from Gate 1: unmeasured).
- The packaged app's delivery of `resources/agents/vision.md` and the schemas. The run used the
  dev resources directory. This was a Gate 3a release blocker and **remains one**.
- Memory inside the real pipeline. The rasteriser is measured in isolation (contract §20);
  analysis plus the open viewer together is a Gate 5 item.

---

## 8. Assumptions recorded

1. **Byte-identical PDF replacement is not stale.** Re-copying identical bytes yields the same
   sha256, so nothing the user can act on changed. Implemented in `computeStaleness` and tested.
2. **A resume reuses the run id only when PDFs and page ranges match.** Otherwise it is a new
   run with the previous one kept in `manifest.previous`. Verified in §5.2 (C).
3. **`analysis:state` and `analysis:page` may open storage for reading.** Needed for a crashed
   run's truth (§10.1) and for staleness on session open (§10.2). The read-only host throws if a
   model call is ever attempted, so it cannot become a silent unpaid run.
4. **The vision role is resolved per call from global routing.** `roleOverrides` is wired in the
   resolver but the session service currently passes `{}` for overrides, because nothing in this
   gate selects a subject's settings for the run. Gate 4 (the session screen) supplies the
   subject context.
5. **`retryCap: 2` means three attempts total**, matching contract §6's original pricing.
6. **A page Task that loses its invocation cache re-enters `call`.** This is the only path that
   may re-pay for one page, and it logs a retry rather than hiding it (rule 17).

---

## 9. Dependencies, security, scope

- **No dependency added.** `yaml@2.8.1` was already pinned in Gate 3a. `pi-ai` and `pi-durable`
  are used through the existing exact-pinned 1.5.2.
- **No CSP change. No sandbox change.** `sandbox: true`, `contextIsolation: true`,
  `nodeIntegration: false` unchanged. The renderer receives no path and no credential; the
  bitmap crosses as an `ArrayBuffer` with a verified sha256.
- **No hardcoded models, section names, role prompts or schema rules.** Section tags come from
  the schema; the prompt is read from `resources/agents/vision.md` per invocation; the model is
  resolved from role routing at call time. Numbers live in `analysis-config.ts` except the two
  the renderer needs, which are mirrored in `analysis-renderer-config.ts` and re-validated in main.
- **Files deleted:** one file I created in this task and then removed,
  `src/app/main/analysis/analysis-rate-limit.ts` (see §5.3). Nothing else was deleted or moved —
  no fixture, no paper, no reviewer file. The 5 reviewer-only items remain untracked and
  unstaged.

---

## 10. Recommendation

**Built and validated locally; ready for independent review.** The vision path works end to end
in the real app with zero paid calls, and the crash requirement is demonstrated with exact call
counts rather than asserted. The two items that most need a reviewer's scepticism are the
**withdrawal of decisions.md §9's read-only-context permission** (§1 — an intentional reversal of
an earlier recorded decision, made on the owner's instruction) and the **provisional channel
count** (§7 — building 7 of the contract's 13 invoke channels is honest but incomplete).

Approval is the owner's decision; this report does not make it.
