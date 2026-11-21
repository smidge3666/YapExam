# Gate 3b-i report — correction round 2 (review: send back for integration)

**Date:** 2026-11-21
**Gate:** 3b-i **Round-2 corrections only**, answering Round 2 of
[`review-gate-3b-i.md`](review-gate-3b-i.md). No Gate 3b-ii, no UI, no live diagnostic.
**Starting tip:** `5b507392fcb872470182c980bf224b247bd4e550`, verified with `git cat-file -t` → `commit`.
**Ending tip:** read `git log -1`; this report contains no self-referential hash.

**Paid model calls this round: 0.** Everything below ran against a loopback endpoint or
synthetic documents. The Sejarah diagnostic remains deferred and not run.

The reviewer's central criticism was that the previous round's checks were on *helpers* rather
than on the real wiring. Each finding below is therefore proved through the product path, not
through an isolated unit.

---

## 1. Finding 1 — single-page retry corrupted whole-run progress

### Reproduced first

The reviewer's case (3 pages, 1 failure, successful repair) returned **4 done / 1 total,
1 failed, `complete_with_failures`**. Three causes, all confirmed in the code:

1. `#finish` overwrote `pagesTotal` with the *current selection* — one page for a retry.
2. Settlement incremented `pagesDone`, so a repaired page counted twice.
3. The repair overwrote the failed record at the same `run/page` address, erasing the fact
   that it had failed.

### Fix

- `RunStateDoc` records the run's own **`pageKeys`** once at start and never shrinks it.
- Counters are **derived** from the committed pages of that set (`#deriveTotals`): one page is
  one `pagesDone` regardless of attempts; `pagesFailed` counts pages whose *current* record
  failed. Increments are gone, so drift is impossible by construction.
- `PageAttemptDoc` is written for **every** attempt (including each failed retry) at the
  immutable address `<runId>/<pageKey>#<attempt>`.
- `PageTaskInput.priorAttempts` continues the sequence, so a repair cannot collide with
  attempt 1.
- Progress is persisted after every page, so `analysis:state` is truthful *during* a run.

### Proof — `retry-progress.test.ts` (3 tests, real Durable storage)

| Case | Before | Now |
|---|---|---|
| 3 pages, 1 failure, repaired | 4 done / 1 total, 1 failed, `complete_with_failures` | **3 done / 3 total, 0 failed, `complete`** |
| Calls | — | **exactly one extra** (`q:01, q:02, q:03, q:02`) |
| Attempt evidence | failed record overwritten | attempt 1 `failed`/`empty_model_result`, attempt 2 `committed` |
| A **failed** repair | — | stays 3 / 3, **1 failed**, `complete_with_failures`; both attempts `failed` |
| Re-running both pages in place | — | 2 done / 2 total, `complete` — never exceeds total |

`page-path.test.ts` additionally proves three failed attempts leave three records.

---

## 2. Finding 2 — the product skipped the bitmap handling the broker tests covered

### Confirmed

`analysis-ipc.ts` returned `too_large` **before** the broker, so an oversized page never reached
it and was never settled: it died on the request timer. The broker tests therefore exercised a
sequence the product never produced. `submitBitmap` also accepted `senderId` and never forwarded
it. And the range was validated against a renderer-declared page count.

### Fix

- The IPC handler no longer enforces the cap. Acceptance goes through the **broker only**, in
  one place, which is what makes the single 1024 px fallback and the terminal second refusal
  real.
- `senderId` is forwarded into `broker.accept`, and a **failure report** is bound the same way.
- **New `pdf-page-count.ts`**: main reads the PDF page tree and `trustedPageCount` compares the
  renderer's claim to it. A mismatch is refused; an uncountable file is refused rather than
  trusted.

### Proof

`bitmap-broker.test.ts`, two new tests driving the product sequence:

| Step | Result |
|---|---|
| 1600 px over cap | `too_large`, page settled — then exactly one fallback request |
| 1024 px under cap | **accepted** at 1024 px |
| 1024 px also over cap | refused, **terminal**, `pendingCount` 0 — no third attempt possible |
| Reply from a different renderer | refused, real request still outstanding |
| Failure report from a different renderer | refused |

`pdf-page-count.test.ts` (9 tests) against the repo's real fixtures:

| Case | Result |
|---|---|
| `40-text.pdf` | **40** |
| `40-scan.pdf` | **40** (an independent shape) |
| Page tree with a leaf `/Count 1` and root `/Count 3` | **3**, not 1 |
| Non-PDF / missing file | `null`, never a guess |
| Claim 40 / 41 / 12 against a 40-page file | accepted / refused (`"40 pages, not the 41"`) / refused |
| Uncountable file | refused rather than trusted |

---

## 3. Finding 3 — subject overrides and staleness only partly connected

### Confirmed

- `analysis-ipc.ts:263` passed the **unbound** `resolveVisionTarget` on open, discarding the
  subject that line 152 had carefully bound.
- The availability check resolved without any subject overrides.
- `staleness()` compared the manifest's ranges to themselves when no live range was supplied.
- The renderer rasteriser was cached by `session/slot`, so a replaced PDF reused stale bytes.

### Fix

- The bound resolver `() => resolveVisionTarget(subjectId)` is passed on open; the availability
  check uses `resolveRole(..., subject.roleOverrides)` for the same subject.
- The user's selection is persisted separately as `manifest.selectedRanges`, and staleness
  compares the analysis's recorded ranges against **that**. Comparing the manifest to itself is
  no longer possible.
- The rasteriser cache key includes the **run id**, and older documents for the same
  session/slot are disposed, so a new run re-opens the file.

### Proof

`session-staleness.test.ts` (6 tests, real storage):

| Case | Result |
|---|---|
| No run / unchanged files | not stale |
| Question PDF replaced | `pdf_replaced_or_removed` |
| Scheme PDF removed | stale |
| Range `null → "1-5"` | `page_range_changed` |
| Same change recorded **via the session** (no caller argument) | stale — the product path |
| `analysis:state` after replacement | `status: "stale"`, old `runId` kept |

The kill driver also confirms the persisted selection: after a restart the run reports
`running`, not a spurious `stale` (it did report `stale` before this fix — a defect the driver
surfaced).

---

## 4. Finding 4 — lifecycle and recovery claims exceeded the evidence

### Confirmed

- `resume()` ran before host registration, so a resumed page could fault with "no analysis host".
- Harness faults were logged **without** subject/session IDs, and the comment claimed a toast the
  IPC layer never raised.
- The test named "delete during a live run" **started no run**.
- `stop()` was checked at the top of the loop but `#active` was assigned after `#run()` began, so
  an early stop was silently dropped.
- No replay command existed for the reported kills.

### Fix

- Host registered **then** `resume()`, and unregistered on close.
- `#reportFault` carries `subjectId`/`sessionId` and calls a notifier the IPC layer supplies, so
  a fault reaches both surfaces (rule 14).
- `start()` publishes the live-run record **before** `#run()` executes, so `stop()` is never lost.
- The live-run tests now start a real run through `service.start()` with an async model call and
  a genuine broker submission.

### Proof — `session-lifecycle.test.ts` (11 tests)

| Case | Result |
|---|---|
| Delete during a **live** run | run stopped, storage released, directory removed, run settles |
| Stop while a run is live | run settles as `stopped`, bounded page count |
| Two overlapping opens | exactly one reports `opened: true` |
| Post-close `rm -rf` | no EBUSY on this host |
| Log attached, scoped, drained | every line carries `sid`/`sub`, file ends cleanly |

### Reproducible kill evidence — `scripts/gate-3b-i-kill-driver.mjs` (committed)

The reviewer could not verify the kills because no command was supplied. This is that command;
it drives the **built app** (`out/main/index.mjs`) and prints the endpoint's own counts.

```
node scripts/gate-3b-i-kill-driver.mjs mid-call       --pages 1-6
node scripts/gate-3b-i-kill-driver.mjs between-pages --pages 1-6
```

12 pages (6 on each slot), real Electron, loopback endpoint:

| Mode | Confirmed in flight | Committed at kill | New calls on resume | Endpoint calls total |
|---|---|---:|---:|---:|
| `mid-call` | **true** (server holds the reply) | 6 | **6** (12−6) | **13** — one in-flight re-pay |
| `between-pages` | false (nothing in flight) | 8 | **4** (12−8) | **12** — zero re-pay |

Same run id resumed both times; final `done=12 total=12 failed=0 status=complete`. Reproduced on
repeated runs.

Three defects the **driver itself** found and this round fixed:

1. Progress was never persisted mid-run — 6 pages committed, `analysis:state` read **0**.
2. The user's page selection was not persisted, so a reopen reported `stale` for an unchanged
   session.
3. `stop()` arriving before the run's first await was dropped.

---

## 5. Validation

```
$ npm test            → Test Files 22 passed (22), Tests 303 passed (303)
$ npm run typecheck   → tsc node + tsc web, exit 0
$ npm run build       → exit 0
$ npm run test:phase2 → 17/17 checks passed
$ node scripts/smoke.mjs → 22/22 checks pass on every run (see below)
```

Baseline was 290/290 at `5b50739`; this round adds **13** tests across **three** new files
(`retry-progress`, `pdf-page-count`, `bitmap-broker` extensions) and rewrites two tests whose
subject had changed.

**Smoke cleanup flake, reported with numbers and not fixed.** In four consecutive runs, all
**22 checks passed every time**, but **2 of 4** then threw `ENOTEMPTY` from the script's own
`rm(userData)` after `SIGKILL` — Chromium cache files still being written (e.g.
`.../Cache/Cache_Data`). The script is the reviewer's tool and is unmodified; the correct fix is
to retry that removal after the process has exited. Reported rather than patched, because it is
outside this gate's code.

---

## 6. What this round did NOT do

- **No paid call (0).** The 60 s cap, provider image size and real-paper accuracy remain
  **unvalidated**; the deadline mechanism is proven at 400 ms, not at 60 s.
- **The subject-only model assignment is wired but not behaviourally proven** at the real seam.
  Proving it needs a model call, and this round is capped at 0. It is bound and typechecked, and
  the degradation is stated rather than glossed.
- **Terminal faulted tasks are still not enumerated on resume.** The installed `Harness` exposes
  `inspect()` for live work only; such a page is re-admitted (correct, but a re-pay) and logged.
- **No Gate 3b-ii, stitching, pairing, `analysis:progress` or UI.** Channel count remains
  **provisional**: 7 invoke + 1 push of the contract's 13.
- **Still unverified:** packaged delivery of `vision.md`/schemas (release blocker), the
  clean-source asset gap (pre-existing), Windows locking, real memory, `<u>` recall.

---

## 7. Assessment

All four Round-2 findings are fixed on the wiring the product actually uses, and the crash
requirement is now reproducible by a committed command rather than reported as prose. The
reviewer's specific reproduced defect (4 done / 1 total) now returns 3 / 3 / 0 / `complete`, and
the three test files that proved the other findings drive real storage, the real broker and the
real runner.

Approval is the owner's decision; this report does not make it.
