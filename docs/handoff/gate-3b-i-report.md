# Gate 3b-i report — correction round (review: send back)

**Date:** 2026-11-21
**Gate:** 3b-i **corrections only**, answering [`review-gate-3b-i.md`](review-gate-3b-i.md).
No Gate 3b-ii work, no UI, no paid call.
**Starting tip:** `febdcb64fc9cf1a1615710602d6e6b92d1c75ba4`, verified with `git cat-file -t` → `commit`.
**Ending tip:** read `git log -1`; this report contains no self-referential hash.

**Paid model calls this round: 0.** Every run below used a loopback OpenAI-compatible
endpoint or a local synthetic Task. The Sejarah diagnostic remains **deferred and not run**.

---

## 1. Finding 1 — the bundled prompt and the validator disagreed, and marks vanished

### What was wrong (confirmed)

`resources/agents/vision.md` documented `blocks[].marks.observations`; `page-validation.ts`
read `blocks[].observations` and treated absence as "no marks". A printed `2` and a
printed-but-unreadable `null` both validated as `ok: true` with **zero** observations. The
prompt also named a role (`selection`) that is not a stored role, and said nothing about how a
blank page differs from a delivery failure.

### Fix

- **The prompt is now the wire contract**, and it is explicit: the four stored roles with
  what each is for, which fields are required, which may be omitted, `value: null` for a
  printed-but-unreadable mark, and a distinct **blank-page object**.
- The validator accepts that shape **and** the older bare form, so a saved or user-edited
  prompt cannot silently lose marks again. A present-but-wrong-shaped `marks` value is an
  error, never "no marks".
- A **blank page** (empty transcript + empty blocks + low confidence) commits as a page with
  no content. An empty body, `null` or `{}` remains a **delivery failure** (owner §19.3).
  They are now different events in code and in the prompt.

### Proof — `prompt-validator-contract.test.ts` (12 tests)

The test **reads the JSON example out of `resources/agents/vision.md`** and validates a
realistic instance of it, so a future prompt edit that changes the shape fails the suite.

| Case | Result |
|---|---|
| Prompt documents `marks.observations`, and every role it names is a stored role | pass |
| Scheme page in the prompt's shape keeps `maximum` = 2 | pass |
| Question page keeps `question_allocation` = 2 | pass |
| Criteria and maximum stay separate, never summed (`[1,1,2]`) | pass |
| Scheme page with criteria and no printed maximum invents nothing | pass |
| Printed mark with `value: null` → `null_mark_value`, retryable | pass |
| Scheme page with marks and no anchors is **flagged**, not failed | pass |
| The older bare `observations` shape still validates | pass |
| Wrong-shaped `marks` → `malformed_output`, not "no marks" | pass |
| Blank-page object commits with no content | pass |
| Empty transcript **with** blocks is contradictory → rejected | pass |
| `""`, `"null"`, `"{}"` never reach validation: `empty_model_result` | pass |

---

## 2. Finding 2 — the deadline was declared but never connected; the warning came too late

### What was wrong (confirmed)

`analysis-config.ts` declared `timeoutMs: 60_000`, but `page-task.ts` passed only Durable's
cancellation signal and `page-model-caller.ts` started no deadline. The slow warning was
emitted **after** a call finished, which is the one moment it is useless. Separately, the
over-cap path returned `too_large` twice and left the page to die on a generic request timeout.

### Fix

- The caller now owns a **per-call deadline** from `timeoutMs`, forwarded as one abort signal
  that fires on **either** task cancellation or the deadline. A new `timedOut` flag records
  which one, so a stopped run is not misreported as a timeout.
- The slow warning is a **live timer**: `onSlow(elapsedMs)` fires while the call is still
  pending. Timers are cleared in a `finally`, so no warning leaks into a later page.
- `BitmapBroker.accept` now **settles** the waiting request when bytes exceed the cap, so an
  over-cap page is an immediate terminal `image_too_large` instead of a stall. The renderer
  does exactly one 1024 px re-render and then stops (`reason: "fallback_after_cap"`).

### Proof — `page-deadline.test.ts` (4) and `bitmap-broker.test.ts` (7)

Measured with short thresholds at the real seam, so nothing waits out 60 s:

| Case | Measured |
|---|---|
| Stalled response, `timeoutMs = 400` | ended at **421 ms**, `timedOut: true` |
| Task cancellation with a 30 s deadline | `timedOut: false` — reported as a stop, not a timeout |
| Slow warning, `slowWarnMs = 200`, reply after 1 200 ms | warned **once at ~300 ms**, strictly before the reply |
| Fast call with a 5 s warning threshold | **0** warnings, no leaked timer |
| Oversized first render | `too_large` returned and the page settled in **< 1 s**, not 5 s |
| Oversized second (fallback) render | refused again, page settled, **no third attempt** |
| Fallback render that fits | accepted at 1024 px |

---

## 3. Finding 3 — a later run could erase an earlier one; mid-call recovery was not demonstrated

### What was wrong (confirmed)

Success and failure both wrote to a family keyed only by `pageKey`, and the manifest kept
prior run **ids** but not their pages. A single-page retry promoted itself to the current run
and reset the paper's counters. The old "cache was lost mid-flight" test cleared the cache
**after** the task had already settled, so it proved nothing about mid-call recovery.

### Fix

- Pages are stored at a **run-scoped address** `<runId>/<pageKey>` (`pageDocKey`). A later
  run cannot overwrite earlier evidence. Readers resolve the current run first, then older
  runs in `previous`.
- A single-page retry **reuses the current run** and sets `preserveRunTotals`, so the paper's
  totals and every other result survive.
- The runner **joins a live persisted task** for the same run/page instead of admitting a
  duplicate (scope stated honestly in code: `inspect()` lists live work; a task that settled
  faulted before the crash is re-admitted and logged).
- The misleading test is **renamed and rewritten** to say what it checks (a committed page is
  durable across a cache clear), and real kill tests now cover both points.

### Proof — both kill points on the shipped path (real Electron, loopback, 50-page range)

| Kill point | Committed before kill | Calls received | New calls on resume | Total for 50 pages |
|---|---:|---:|---:|---:|
| **Mid-call**, request **confirmed in flight** (server holds the reply) | 10 | 11 | **40** (= 50−10) | **51** |
| **Between pages**, nothing in flight | 12 | 12 | **38** (= 50−12) | **50** |

Run id after resume in both cases is the **same** run id, `status: complete`, `pagesDone:
50/50`, `pagesFailed: 0`. The mid-call case pays for exactly **one** extra call — the page
whose reply died with the process — which is the contract §3.2 ceiling, reported as measured,
not as exactly-once.

`page-task.test.ts` also proves a second run writes its own address and leaves the first run's
page unchanged.

---

## 4. Finding 4 — the product bypassed the Gate 3a lifecycle guard and never attached the log

### What was wrong (confirmed)

`SessionAnalysisService.open()` awaited storage and the Harness **before** setting its map
entry. Reproduced: two overlapping opens both returned `opened: true` with one handle tracked.
Close did not join the 3a shared shutdown, and no product path called `openSessionLog`.

### Fix

- The service now **delegates lifecycle to the reviewed `SessionHarnessManager`**: one shared
  open operation, one shared shutdown joined by late arrivals, a failed close that keeps
  refusing, and `closeForDeletion` refusing while a handle may be live.
- `open()` additionally **claims its slot synchronously before any await**, so a second caller
  learns "already opening" instead of reporting a second open. The claim is rolled back if
  opening throws.
- The **private session log is attached per session** and **drained** before storage is
  released, in both `close()` and `closeForDeletion()`.
- Durable faults already reach `onReport` → a `harness_fault` log line; the IPC layer pairs it
  with a toast (rule 14).

### Proof — `session-lifecycle.test.ts` (9 tests)

| Case | Result |
|---|---|
| **Two overlapping opens** (`Promise.all`) | exactly **one** reports `opened: true`, `openCount` = 1 |
| Three overlapping opens + two overlapping closes | one open, both closes settle, `openCount` = 0 |
| Duplicate open after completion | returns the existing session |
| Open, close, then `rm -rf` the directory | no EBUSY on this host |
| Delete during a live session | stops the run, then removes the directory |
| **Session log attached, scoped, drained** | every line carries this `sid`/`sub`; the file ends with a newline and every line parses |
| 20 open/close cycles | only `agent-log.jsonl` + `session.sqlite` remain — no lock or journal |
| Invalid ID | rejected before any filesystem join |
| Close for a never-opened session | no-op |

---

## 5. Finding 5 — product checks that existed only as helpers or were disconnected

| Item | Before | Now | Proof |
|---|---|---|---|
| `computeStaleness` | unit-tested helper, no product caller | computed on every `analysis:state` read from the live files; `stale` overrides the stored status | `session-staleness.test.ts` (6) |
| Staleness triggers | — | replaced/removed PDF and changed range are stale; a schema edit is **not** a reason the product can produce | same file |
| Per-subject overrides | `{}` passed to `resolveRole`, global-only | the subject is threaded through to `resolveVisionTarget(subjectId)` and `resolveVisionModelId(subjectId)` | code path + typecheck; **not** covered by a live call (see §7) |
| IPC request validation | shared type only | `validateStartRequest` and `isValidBitmapRequest` run before any ID reaches a path | `analysis-request-validation.test.ts` (13) |
| Bitmap reply binding | any sender accepted | the request records the asked `webContents` id; a reply from another renderer is refused | `bitmap-broker.test.ts` |
| Page range trust | renderer-declared count | count is runtime-validated (1..10 000) and the range must parse inside it | `analysis-request-validation.test.ts` |

`session-staleness.test.ts` commits a manifest through the real guard-held Harness, then
changes files on disk:

| Case | Result |
|---|---|
| No run recorded | not stale |
| Recorded run, files unchanged | not stale |
| Question PDF replaced | stale (`pdf_replaced_or_removed`) |
| Scheme PDF removed | stale |
| Range `null → "1-5"` | stale (`page_range_changed`); no schema reason exists |
| `analysis:state` after replacement | `status: "stale"`, `stale: true`, old `runId` kept |

---

## 6. Defects this correction round found in its own work

Reported because they were real, and because two of them would have shipped a broken pipeline:

1. **The renderer bridge silently dropped concurrent page requests.** `#handle` returned
   early when busy and swallowed render errors. Every page after the first settled
   `page_failed` with **zero** model calls. Fixed by queueing requests and reporting failures;
   found by the loopback end-to-end run, not by a unit test.
2. **`#requireOpen` returned a spread copy**, so `session.selected = …` mutated a throwaway
   object and every page looked `page_out_of_range`. Fixed by returning the real entry.
3. **The rasteriser reported fractional `pixelWidth`** (1130.64 from the viewport). The new
   IPC validation correctly refused it; the rasteriser now reports the integer canvas size.

---

## 7. Validation

```
$ npm test            → Test Files 20 passed (20), Tests 287 passed (287)
$ npm run typecheck   → tsc node + tsc web, exit 0
$ npm run build       → exit 0
$ node scripts/smoke.mjs   → 22/22 checks passed
$ npm run test:phase2      → 17/17 checks passed
```

Baseline was 241/241 at `febdcb6`; this round adds **46** tests across **four** new files
(`prompt-validator-contract`, `page-deadline`, `bitmap-broker`, `session-staleness`,
`analysis-request-validation` — five files, 46 tests).

**Smoke teardown flake, reported as it happened.** One smoke invocation printed all 22 PASS
lines and then threw `ENOTEMPTY` from its own `rm(userData)` after `SIGKILL`. Six consecutive
reruns printed 22/22 with zero occurrences. The cause is the script's cleanup racing the
killed Electron process, is pre-existing, and is **not** fixed here because it is not this
gate's code.

---

## 8. What this round did NOT do

- **No paid model call (0).** The Sejarah diagnostic remains deferred. The 60 s cap, the
  provider's image behaviour and real-paper accuracy are **still unvalidated**. The deadline
  is proven with a 400 ms threshold, which proves the mechanism, **not** that 60 s is safe at
  the owner's configured thinking level.
- **No Gate 3b-ii, no stitching, no pairing, no `analysis:progress`, no UI.** The channel
  count remains **provisional**: 7 invoke + 1 push exist of the contract's 13 invoke.
- **Per-subject overrides are wired but not exercised by a live call.** This round is capped
  at 0 paid calls, so the override path is proven by construction and typecheck only. A
  reviewer looking for a behavioural test of the override at the real seam will not find one
  in this round; the honest statement is "wired, not behaviourally proven".
- **Terminal faulted tasks are not enumerated on resume.** The installed `Harness` exposes
  `inspect()` for live work, not a task scan; such a page is re-admitted (correct, but a
  re-pay) and logged. Stated in code and here rather than papered over.
- **Not re-verified: packaged delivery of `vision.md`/schemas** (still a release blocker), the
  clean-source asset gap (still pre-existing), Windows locking, real memory, `<u>` recall.

---

## 9. Assessment

All five blocking findings are fixed, each with a test that would fail if the defect returned,
and the crash requirement is now demonstrated at **both** kill points on the shipped path with
per-page call counts. Three defects in my own previous work surfaced during verification and
are listed rather than hidden.

Approval is the owner's decision; this report does not make it.
