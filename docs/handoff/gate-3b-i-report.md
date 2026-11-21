# Gate 3b-i report — correction round 4

**Date:** 2026-11-21
**Gate:** 3b-i **Round-4 corrections only**, answering Round 4 of
[`review-gate-3b-i.md`](review-gate-3b-i.md) (sha256 `23d41597…bd57a`, verified before reading;
the checksum message arrived while I was working and matched).
No Gate 3b-ii, no UI, no live diagnostic.
**Starting tip:** `8f18a5410545329cd8e49f3879844dc070566bf2`, the reviewer's verified tip.
**Ending tip:** read `git log -1`; this report contains no self-referential hash.

**Paid model calls this round: 0.** Every measurement ran against a loopback endpoint, synthetic
documents, or generated fixtures.

**Evidence classes used below, per the reviewer's request:**
**[V]** verified by a deterministic test or a repeatable command I ran;
**[I]** established by code inspection, not independently exercised;
**[N]** not done or not verifiable in this gate.

---

## 1. The between-pages crash check was a timing defect in the driver — and is now deterministic

**Agreed, and the reviewer's diagnosis was exactly right.** The driver waited for a *call count*
(`baseline + 2`) in between-pages mode. With a 12-page run and a fast loopback endpoint, all pages
finished before the wait was satisfied, so the kill landed after completion and `analysis:start`
correctly began a **new** run — 8 more calls and exit 1. That measured nothing about resuming.

### Fix

The boundary is now defined by **durable state plus remaining work**, not by a count:

- Progress is read from main's own `analysis.task.commit` log lines, so a *reply received* is
  never confused with a page *durably committed*; both are reported separately.
- `between-pages` waits until the durable commit count reaches a third of the run, then kills
  immediately with the rest of the paper unstarted and nothing in flight.
- `mid-call` waits for at least one durable commit, then holds the **next** request in flight
  (the server confirms receipt and withholds the reply) and kills.
- The driver now **asserts** rather than prints: the kill condition (exactly one held for
  mid-call, zero for between-pages), ≥1 and <all pages committed at the kill, **same run id**,
  final `complete` with `pagesDone === pagesTotal` and `pagesFailed === 0`, the exact call budget,
  and **no answered page re-sent in either mode**. Any failure exits non-zero naming the failed
  expectation.

### [V] Measured — 10 pages (5 on each slot), identical across 3 consecutive runs

| Mode | Durable commits at kill | New calls on resume | Endpoint calls total | Re-sends | Verified |
|---|---:|---:|---:|---|---|
| `mid-call` | 1 | **9** (10−1) | **11** = 10 + 1 in-flight re-pay | none | run id identical, 10/10 complete, 0 failed |
| `between-pages` | 3 | **7** (10−3) | **10** | none | run id identical, 10/10 complete, 0 failed |

Both modes exit 0. The mid-call re-pay is exactly one page: the request that was confirmed in
flight and never answered.

```
node scripts/gate-3b-i-kill-driver.mjs mid-call       --pages 1-5   # 3/3 runs identical
node scripts/gate-3b-i-kill-driver.mjs between-pages --pages 1-5   # 3/3 runs identical
```

**[N]** The over-cap render path is still not forced in a real Electron window; the broker
sequence is covered by unit tests only.

---

## 2. Retry after a reopen — worse than reported, and fixed

### [V] Reproduced first

The reviewer said retry "cannot reliably repair a page". It was stronger than that: **every**
repair after a read-only reopen failed `missing_role_prompt` with **zero model calls**, because
the handler called the service directly and the read-only host's dependencies deliberately throw.

### Fix, and two further defects found while proving it

- `analysis:retryPage` now opens for work through the **same helper** `analysis:start` uses, so
  both paths build identical runnable dependencies. `start`'s inline block was extracted to one
  `openForWork()` so they cannot drift again.
- **Found defect A [V]:** upgrading a read-only session replaced `service.deps`, but the page task
  reads the **registered host** (`registerPageTaskDeps`), which still held the throwing
  dependencies. The page kept failing `missing_role_prompt` even after the retry fix. The host is
  now re-registered on upgrade. This is the defect that made the first test attempt fail.
- **Found defect B [V]:** the upgrade path unconditionally rebuilt the pi-ai caller, discarding a
  caller supplied by the host (the test seam, and a future local endpoint). It now honours it,
  matching a fresh open.
- Retry refuses when the **recorded selection** differs from the run's, not only when the file
  hashes differ. A selection that was never recorded is explicitly *not* a change — the manifest
  initialises `selectedRanges` to `{null, null}`, and treating that as a change refused every
  legitimate repair.
- **The busy check now runs before any mutation.** Previously `session.selected` was replaced with
  the single retried page and *then* `runner.start` threw "already in progress", so a **refused**
  retry had already corrupted the running run's selection.

### [V] `retry-reopen.test.ts` — 5 tests through the real service, real SQLite, real PDFs

| Case | Result |
|---|---|
| Repair after a read-only reopen | **exactly 1** model call (not a re-run); page `committed`; same run id; `pagesTotal` still ≥3 |
| Retry while a run is in progress | refused `/already in progress/`, **0 model calls**, running run keeps `pagesTotal === 3` |
| Retry a page that exists only in an older run | refused `/current run/`, **0 calls** |
| Retry after the question PDF was replaced | refused `/replaced or removed/`, **0 calls** |

**Honest scope [I]:** these drive the **service boundary the handler now calls**, not the IPC
channel itself. The registered-host defect above would equally have affected the IPC path, but I
did not add a full Electron IPC harness for retry.

---

## 3. Close/delete now blocks new work for the whole shutdown

### [V] Confirmed and fixed

`close`/`closeForDeletion` awaited runner idle **before** anything marked the session closing, and
`open`/`#requireOpen` kept accepting callers throughout that window.

- A `closing` flag is set **synchronously, before the first await**, so no caller can slip in
  between the check and the drain.
- New `forWork` parameter: **work** paths (start, retry, setPageRanges, submitBitmap) refuse with
  "closing for this session"; **reads** (state, page, staleness) keep answering so the overlay can
  still show committed pages during a delete.
- One shared `shutdown` promise is published first and joined by late callers, so a second close
  cannot start a competing teardown; a delete that arrives during a close waits for it rather than
  re-draining the log the close is still writing.

### [V] `session-lifecycle.test.ts` — 13 tests (2 new)

| New case | Result |
|---|---|
| Late **start** during live shutdown | refused `/closing/` — **fails when the flag check is reverted** (verified) |
| Late **retry** during live shutdown | refused `/closing/` |
| Read during shutdown | answers; never throws the work refusal |

The regression check was confirmed by temporarily reverting the guard: the new test fails.

---

## 4. Follow-through items

- **[V] A failure report is bound to its request.** Sender + page did not identify a request, so a
  late failure could settle a **newer** request for the same page (a retry, or the fallback
  render). The renderer report now carries `run=<runId> phase=<reason>`, parsed in main and passed
  to `failPage`, which ignores a mismatch instead of settling.
- **[V] The unsafe partial-dependency cast is gone.** `recordPageFailure` demanded a full
  `PageTaskDeps`; the runner cast a partial object, `settleFailure` then called the missing
  `logEvent`, threw, and a `.catch` swallowed it so **nothing was recorded**. The signature now
  names only `logEvent` and `now`, and the runner passes a real log sink.
- **[V] A faulted page is visible and retryable.** `retry-reopen.test.ts` faults a page
  (`loadPrompt` throws): the page is recorded `failed`/`missing_role_prompt`, contributes 0
  successes, and **0 model calls** are made.

---

## 5. A change I made and then deliberately reverted

While writing the joined-fault test I changed `#deriveTotals` so `pagesDone` counted only
*committed* pages. Two **round-2 tests failed immediately** (`expected 2 to be 3`). Checking
`decisions.md` §23.1 — "one page contributes one `pagesDone` regardless of attempts" — that
counter is **owner-approved and means "processed"**, with failures visible separately through
`pagesFailed`.

I reverted the change and restored the round-2 assertions unchanged. The new test now asserts the
approved semantics: a faulted page is `pagesDone = 1` **and** `pagesFailed = 1`, and the derived
success count `pagesDone − pagesFailed` is 0. **A new test must not redefine an approved counter**;
this is recorded rather than quietly accommodated.

---

## 6. Validation

```
$ npm test            → Test Files 23 passed (23), Tests 314 passed (314)
$ npm run typecheck   → tsc node + tsc web, exit 0
$ npm run build       → exit 0 (three bundles)
$ npm run test:phase2 → 17/17 checks passed
$ node scripts/smoke.mjs → 22/22 checks passed
```

Was 307/307 across 22 files at `8f18a54`. **+7** tests and **one new file**
(`retry-reopen.test.ts`, 5 tests), plus 2 lifecycle tests.

**Smoke cleanup flake, still not patched:** all 22 checks pass; intermittent runs then throw
`ENOTEMPTY` from the script's own `rm(userData)` after `SIGKILL`. The script is the reviewer's and
remains unmodified.

---

## 7. What this round did NOT do

- **No paid call (0).** Real-paper accuracy, live provider image limits and the 60 s cap against a
  real model remain **unvalidated**; the deadline is proven as a mechanism at short thresholds.
- **Retry is tested at the service boundary, not through a full Electron IPC round trip** [I].
- **The over-cap fallback is not forced in a real Electron render** [N]; the broker sequence is
  unit-tested only.
- **Terminal faulted tasks are still not enumerated on resume.** The installed `Harness` exposes
  `inspect()` for live work only; such a page is re-admitted (correct, but a re-pay) and logged.
- **Channel count still provisional:** 7 invoke + 1 push of the contract's 13.
- **Unverified, unchanged:** packaged `vision.md`/schema delivery and the clean-source asset gap
  (release blockers), Windows locking, realistic memory, `<u>` recall.
- **Stated limit:** the model prompt carries no page identity, so an independent per-page audit
  needs a page-distinct document.

---

## 8. Assessment

The reviewer's most useful observation was that the between-pages evidence was a **test-timing
artifact**, not a product claim — that is now a deterministic, self-asserting command with the same
numbers across repeats. The retry finding was deeper than reported: every repair after a read-only
reopen made zero calls, and fixing it uncovered two further real defects (the registered host and
the discarded caller) that no helper test would have found.

Approval is the owner's decision; this report does not make it.
