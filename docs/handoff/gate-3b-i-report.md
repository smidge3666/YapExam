# Gate 3b-i report — correction round 6

**Date:** 2026-11-21
**Gate:** 3b-i **Round-6 corrections only**, answering Round 6 of
[`review-gate-3b-i.md`](review-gate-3b-i.md) (sha256 `b10702a3…d7c179`, verified before reading).
No Gate 3b-ii, no UI, no live diagnostic.
**Starting tip:** `c2429e2b989b00a4944efec0d6771234a639f96c`, the reviewer's verified tip.
**Ending tip:** read `git log -1`; this report contains no self-referential hash.

**Paid model calls this round: 0.**
**Evidence classes:** **[V]** a deterministic test I ran, or a repeatable command; **[I]** by
inspection only; **[N]** not done.

---

## 1. A refused retry corrupted the active selection — fixed at the slot

### [V] Reproduced the reviewer's mechanism

The report was precise and correct. `retryPage` did this:

1. check `session.runner.isRunning` (non-exclusive),
2. **await** three snapshots plus the staleness check,
3. replace `session.selected` with this retry's single page,
4. call `runner.start`, which is where a contender was finally refused.

Two retries could both pass step 1. The loser threw at step 4 — having already performed step 3 —
so the **winner's** selection had been replaced by one page, and the winner's legitimate bitmap
was then refused as `page_out_of_range`. That is exactly what the reviewer saw with a controlled
pause.

### Fix — one synchronous claim

`AnalysisRunner.claim(runId)` performs the check **and** the claim in a single synchronous
operation and returns a `RunClaim`:

```ts
claim(runId: string): RunClaim {
  if (this.#active) throw new Error("an analysis run is already in progress for this session");
  const active = { runId, stop: false, done: Promise.resolve() };
  this.#active = active;
  return new RunClaim(this, active);
}
```

- A contender either owns the slot or throws **having changed nothing**.
- `retryPage` claims **before** its first await, and `session.selected` is replaced only after
  the claim. Everything from the claim to `claim.begin()` is **synchronous**, so no future edit
  can reopen the window by inserting an await.
- A preflight that fails after claiming calls `abandon()`, so a failed retry cannot wedge the
  session with a slot nobody holds.
- `start()` now goes through the same `claim()` path, so Start-versus-retry is protected by
  construction rather than by a second implementation.

### [V] Three controlled regressions — no pauses, no sleeps

| Test | Asserts |
|---|---|
| Two overlapping retries | second is refused `/already in progress/`; the first completes, `q:01` `committed`, `q:02` still `failed` |
| The loser's bitmap is still accepted | after the winner settles, a retry of `q:02` runs and **makes a model call** — its bitmap was not refused |
| Start during a retry preflight | start is refused; the retry completes and keeps its run id |

**Regression check [V]:** restoring the round-5 order (early non-exclusive `isRunning` check,
claim deferred, `runner.start` at the end) makes **all three fail** (30 s timeouts). They are real
regressions, not assertions that happen to hold.

---

## 2. The reservation now ends at admission

### [V] The round-5 report was wrong about this, and the reviewer caught it

Round 5 claimed admission was "preflight only", but the code was
`return await this.#retryReserved(...)` — holding the reservation until the **whole run** settled.
A close therefore polled a reservation that could not clear until the run it was trying to stop
had finished.

**Fix.** The preflight returns the run's promise; the caller releases the reservation, and only
then awaits the run:

```ts
const admitted = await this.#retryPreflight(input, session, parsed, claim);
running = admitted.running;
} finally { release(); }
return running;
```

---

## 3. Closing cancels the pending bitmap before draining

### [V] Confirmed and fixed

Both close paths waited for runner idle **before** `broker.abortAll`, so a page blocked on its
image held the close for up to `bitmapRequestTimeoutMs` (120 s). The order is now:

```
runner.stop() → broker.abortAll(...) → await runner.waitForIdle()
```

### [V] The test that proves it — and a fixture defect it exposed

The new test blocks the page at the broker and asserts close settles far below the 120 s timer.

- Under the **old** order: **times out at 30 000 ms.**
- Under the new order: completes in **~100 ms.**

**A defect in my own test, found while doing this [V]:** `liveSession()` returns a *separate*
`AnalysisRunner` constructed over the same Harness. Its `isRunning` is **always false**, so an
earlier version of this test was observing the wrong object and would have passed for the wrong
reason — and the same flaw affected concurrency assertions generally. The fixture now exposes the
service's own runner via `runnerForTest()`, and the test asserts
`serviceRunner()?.isRunning === true` before closing.

**[N]** The "close while a retry preflight is blocked" case is covered but weakly: the retry in
that fixture fails fast, so it proves both operations settle promptly rather than proving an
admission held open mid-preflight is drained. Stated rather than overclaimed.

---

## 4. Crash and earlier regressions, unchanged

Both committed commands still pass after these changes **[V]**:

| Mode | Committed at kill | New calls | Total | Same run | Final | Re-sends |
|---|---:|---:|---:|---|---|---|
| `mid-call` | 1 | **9** (10−1) | **11** | yes | 10/10, 0 failed | none |
| `between-pages` | 4 | **6** (10−4) | **10** | yes | 10/10, 0 failed | none |

The **between-pages boundary is still polled, not externally held**, so its numbers are not
claimed as cross-host deterministic. The round-5 staleness, retry, fallback and bridge regressions
all still pass unchanged.

---

## 5. Validation

```
$ npm test            → Test Files 24 passed (24), Tests 331 passed (331)
$ npm run typecheck   → tsc node + tsc web, exit 0
$ npm run build       → exit 0
$ npm run test:phase2 → 17/17 checks passed
$ node scripts/smoke.mjs → 22/22 checks passed
```

Was 326/326 across 24 files at `c2429e2`. **+5** tests, no new files. The smoke script's cleanup
`ENOTEMPTY` race persists on some runs; the script is the reviewer's and remains unmodified.

---

## 6. What this round did NOT do

- **No paid call (0).** Live-paper accuracy, live provider limits, the live 60 s cap, real memory
  and underline recall remain **unvalidated**.
- **Retry is proven at the service boundary**, not through a full Electron IPC round trip [N].
- **The over-cap/fallback path uses an injected rasteriser**, not real PDF.js canvas output [N].
- **A join that THROWS** (as opposed to a task recording a failure) is still untested [N].
- **A close during a genuinely blocked preflight** is covered only indirectly [N], as noted above.
- **Terminal faulted tasks are still not enumerated on resume** [I]; such a page is re-admitted
  and logged.
- **Channel count still provisional:** 7 invoke + 1 push of the contract's 13.
- **Release blockers unchanged:** packaged prompt/schema delivery and first-build viewer assets.
- **Windows locking** and the other live behaviours above remain unverified.

---

## 7. Assessment

The blocking finding was a genuine concurrency bug, and the reviewer's controlled-pause
reproduction was the right instrument: it showed the loser corrupting state *before* being
refused, which a timing-based test would have missed. The fix removes the seam rather than
guarding it — the check and the claim are now the same operation, and the regression fails
loudly if anyone restores the old ordering.

I also record that round 5's report described the reservation as "preflight only" when the code
held it for the whole run. That was my error, and it is fixed here.

Approval is the owner's decision; this report does not make it.
