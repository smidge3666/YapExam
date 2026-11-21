# Gate 3b-i report — correction round 5

**Date:** 2026-11-21
**Gate:** 3b-i **Round-5 corrections only**, answering Round 5 of
[`review-gate-3b-i.md`](review-gate-3b-i.md) (sha256 `f4277a22…e4f1d`, verified before reading).
No Gate 3b-ii, no UI, no live diagnostic.
**Starting tip:** `c35b23e6a46bb8a7e7ae939a285b869d5591762f`, the reviewer's verified tip.
**Ending tip:** read `git log -1`; this report contains no self-referential hash.

**Paid model calls this round: 0.**

**Evidence classes, kept separate because round 4 conflated them:**
**[V]** verified by a deterministic test I ran, or a repeatable command;
**[I]** established by code inspection only;
**[N]** not done / not verifiable in this gate.

---

## 1. Narrow → All still ran a stale retry

### [V] Reproduced, exactly as reported

`selectedRanges` is `{question: null, scheme: null}` both for an explicit **All** selection and
for **"the user has never saved one"**. Round 4's retry helper inferred "recorded" from the
*value*, so an explicit All looked unrecorded and the range comparison was skipped:

```
round-4 'recorded' for an explicit All:  False  -> comparison skipped: True
```

`analysis:state` compared the saved object (so it said `stale`), while retry skipped the check and
ran the old page — state and retry genuinely disagreed.

### Fix

- `AnalysisManifestDoc` gains **`selectedRangesSaved`**, set by `setPageRanges`. Absence and an
  explicit All are now different facts, not the same value.
- **One comparison** (`#staleVerdict`) serves both `analysis:state` and `retryPage`. They cannot
  drift apart again because there is only one implementation; `staleness()` now just delegates.

### [V] `retry-reopen.test.ts` — 3 new tests, service boundary, real SQLite and PDFs

| Case | State | Retry | Model calls |
|---|---|---|---|
| narrow `"1"` → **All** | `stale`, `page_range_changed` | refused `/selection changed/` | **0** |
| All → narrow `"1"` | `stale` | refused | **0** |
| All → All (unchanged) | `stale: false` | **allowed**, exactly **1** call | 1 |

The third case is the complement: a fix that confused the flag would refuse every repair after an
explicit All, which is the opposite failure.

---

## 2. Admission is now serialized with teardown

### [V] Confirmed

A retry checked `closing`/`isRunning`, then awaited snapshots and PDF hashes, and only afterwards
mutated the selection and started. A shutdown beginning inside that window found nothing to refuse.

### Fix

- **Synchronous reservation.** `#reserveAdmission` claims synchronously, returns a release called
  in `finally`, and `#assertStillAdmitting` re-checks after **every** await in the retry preflight
  and immediately before any mutation.
- **Closing sets its flag synchronously**, then waits (bounded) for outstanding admissions to
  drain before touching the runner. Both close and closeForDeletion do this.
- `start`'s mutating part is synchronous (`#startReservedSync`) so no await sits between the
  closing check and the mutation.

**A design error found and corrected while implementing [V]:** my first version held the
admission for the **whole run**, and two lifecycle tests deadlocked (5 s timeouts) because closing
waited for the very run it was trying to stop. Admission now covers the **preflight only** — the
run is the work `runner.stop()` exists to drain.

**[I]** The "closing waits for admissions" path is bounded by a loop with a 2 ms interval, so a
pathological admission cannot hang a delete forever; I did not build a test that deliberately
holds an admission past the bound.

### [V] The reviewer's retry sequence, with a REAL close and reopen

The round-4 test never closed the session, as the reviewer noted. The new test does the actual
sequence:

1. seed failures with a **runnable** host (`run-reopen`, 3 pages);
2. **`service.close`** — releases the Harness and drops the host registration;
3. **`ensureOpenForRead`** (exactly what `analysis:state` does) and read state — the work survived;
4. open for work and repair.

Result: **exactly 1** model call, same run id, `pagesTotal` still 3, page 2 untouched, page 1
`committed`.

### [V] Joined-fault evidence, kept separate from the handled outcome

The reviewer's point stands: round 4's "faulted page" test exercised the **handled**
`missing_role_prompt` outcome, not a Durable task fault or a failed join. Two new tests in
`analysis-runner.test.ts` cover the run-level record explicitly:

| Case | Result |
|---|---|
| A page whose task leaves a failure record | `failed` with a code, `pagesFailed === 1`, and `pagesDone`/`pagesFailed` agree with the stored record |
| A page that fails inside its task | `failed` with a code, `pagesFailed === 1` — never an empty page |

**[N]** I did not force a `waitForTask` rejection (a join that *throws*). That path writes through
`recordPageFailure` and is exercised by the missing-prompt case, but a synthetic Durable join
failure was not constructed.

---

## 3. Fallback failure reporting is now bound to the active render

### [V] Confirmed — three defects

1. The bridge rendered at the fallback size **outside** the error handler, so a throw became an
   unhandled rejection with the page still outstanding.
2. A refused fallback was reported with the **original** phase (`initial`).
3. The broker accepted a failure report with **missing** identity fields, and compared the
   original `request.reason` rather than the render currently awaited.

### Fix

- Broker `failPage` now **requires** `{runId, reason}` and compares the reason against the render
  main is **currently** waiting for (`fallback_after_cap` once the fallback has been issued).
- `failPageRender` refuses a report that cannot name its run and phase, logging
  `analysis.bitmap.unidentified_failure`.
- The bridge renders the fallback **inside its own** try/catch and reports it as
  `fallback_after_cap`; both the refusal and a render throw are reported, so main settles the page
  immediately instead of waiting out the broker's 120 s timer.
- To test this **through the bridge** rather than the broker, `AnalysisBridge` gained a documented
  `openRasteriser` injection seam (the product always uses the real `AnalysisRasteriser`).

### [V] New `analysis-bridge.test.ts` — 6 tests driving the real bridge

| Case | Result |
|---|---|
| Fallback that **fits** | renders `[1600, 1024]`, submits `[1600, 1024]`, **1** accepted, no failure |
| Second oversize | **exactly 2** renders/submissions (no third), failure reported with `phase=fallback_after_cap` and `run=…` |
| Fallback **render throws** | 1 submission (no fallback bytes), failure reported as the fallback's, message preserved |
| Initial render throws | failure reported with `phase=initial`, 0 submissions |
| Identity on every report | `run=run-identity` present, so a late report cannot settle another request |
| Buffer copy | submitted length matches the rendered bytes |

**Regression check [V]:** reverting the fallback-phase fix (`reportFailure(request, …)` instead of
`reportFailure(fallbackRequest, …)`) makes the second-oversize test fail.

**[N]** These drive the bridge with an **injected rasteriser**, not a real PDF.js render in
Electron. The over-cap path is still not forced against real canvas output; the byte cap itself is
enforced in main and unit-tested there.

---

## 4. Crash evidence — unchanged, and honestly scoped

Both committed commands still pass after these changes **[V]**:

| Mode | Durable commits at kill | New calls | Total | Same run | Final | Re-sends |
|---|---:|---:|---:|---|---|---|
| `mid-call` | 1 | **9** (10−1) | **11** (10 + one in-flight re-pay) | yes | 10/10, 0 failed | none |
| `between-pages` | 4 | **6** (10−4) | **10** | yes | 10/10, 0 failed | none |

**Scope correction accepted:** the **between-pages boundary is polled, not externally held.** The
driver waits for a durable commit count and then kills; on a slow host the run could advance
further before the kill, which changes the *numbers* but not the invariants it asserts (same run
id, exact budget, no re-send, 10/10). I am not claiming cross-host determinism for that mode.

---

## 5. Validation

```
$ npm test            → Test Files 24 passed (24), Tests 326 passed (326)
$ npm run typecheck   → tsc node + tsc web, exit 0
$ npm run build       → exit 0
$ npm run test:phase2 → 17/17 checks passed
$ node scripts/smoke.mjs → 22/22 checks passed  (3 consecutive runs: checks always pass)
```

Was 314/314 across 23 files at `c35b23e`. **+12** tests, **one new file**
(`analysis-bridge.test.ts`). Smoke's post-run `ENOTEMPTY` cleanup flake persists on some runs; the
script is the reviewer's and remains unmodified.

---

## 6. What this round did NOT do

- **No paid call (0).** Live-paper accuracy, live provider image limits, the live 60 s cap, real
  memory and underline recall remain **unvalidated**.
- **Retry is proven at the service boundary**, not through a full Electron IPC round trip [N].
- **The over-cap/fallback path uses an injected rasteriser**, not real PDF.js canvas output [N].
- **A join that throws** (rather than a task that records a failure) was not synthetically forced [N].
- **Terminal faulted tasks are still not enumerated on resume** [I]; the installed `Harness`
  exposes `inspect()` for live work only, so such a page is re-admitted and logged.
- **Channel count still provisional:** 7 invoke + 1 push of the contract's 13.
- **Release blockers unchanged:** packaged `prompt`/schema delivery and first-build PDF assets.
- **Windows locking** and the remaining live behaviours above are unverified.

---

## 7. Assessment

All three Round-5 findings are fixed where the product actually runs. The most substantive was
the staleness one: `{null, null}` carried two meanings, so state and retry disagreed about the
same run — the fix removes the possibility rather than patching one caller, and the complement
test guards against the opposite error. Serializing admission exposed a genuine deadlock in my
first design, which is reported rather than hidden.

Approval is the owner's decision; this report does not make it.
