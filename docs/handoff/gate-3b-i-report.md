# Gate 3b-i report — correction round 7

**Date:** 2026-11-21
**Gate:** 3b-i **Round-7 corrections only**, answering Round 7 of
[`review-gate-3b-i.md`](review-gate-3b-i.md) (sha256 `7c4ba937…a3ad72`, verified before reading).
No Gate 3b-ii, no UI, no live diagnostic.
**Starting tip:** `94957b7f359caa2bdaeab923a64d56b882f0467a`, the reviewer's verified tip.
**Ending tip:** read `git log -1`; this report contains no self-referential hash.

**Paid model calls this round: 0.**
**Evidence classes:** **[V]** a deterministic test I ran, or a repeatable command; **[I]** by
inspection only; **[N]** not done.

---

## 1. A bitmap could register after shutdown had cancelled pending work

### [V] Your reproduction, restated

`request()` awaits `isCommitted` and `isSelected` **before** adding its pending entry. Holding
that first validation meant `abortAll()` ran against an **empty** map, and on release the request
registered anyway — so the close kept waiting on a page whose bitmap a closing session would
never supply, for up to `bitmapRequestTimeoutMs` (120 s).

Clearing the existing entries could never be sufficient, because the abort happened *before* the
entry existed.

### Fix — shutdown is a state, not a moment

- `abortAll()` now **latches** `#aborted` before clearing anything.
- `request()` checks that state in four places: before the awaits, after `isCommitted`, after
  `isSelected`, and once more **synchronously at registration**. The final check is what makes the
  guarantee airtight — after it, the entry is visible to `abortAll`, so a shutdown either already
  saw it or will see it.
- `reset()` clears the latch at a deliberate boundary.

### Scope: teardown only

The latch is **not** a side effect of stopping. An ordinary Stop calls `runner.stop()` and never
touches the broker, so a stopped run resumes on the same broker and a later run is not
permanently blocked. Both properties are pinned by tests.

### [V] Barrier regression — no sleeps, no timing luck

The test holds the first `isCommitted` call on an explicit promise, so `abortAll()` always runs at
that exact point regardless of machine speed:

| Test | Result |
|---|---|
| Request held in validation, then abort | refused **promptly** as `unknown_run`; `pendingCount` 0, `inFlightCount` 0 |
| Request started after shutdown | refused immediately, **< 500 ms** (not a timer) |
| Bitmap arriving after shutdown | `accepted: false` — **no model call can follow** |
| `reset()` then a new request | accepted normally |
| Ordinary Stop | broker never latched; request still accepted |

**Regression check [V]:** with the latch removed (round-6 behaviour), the first three fail — and
they fail after **5 004 ms**, which is the request timer itself. That is precisely the symptom
you measured, reproduced as an assertion.

### [V] Service-level check

`session-lifecycle.test.ts` now closes a session while a page is genuinely waiting on its image,
then asserts the broker reports **0 pending / 0 in flight** after teardown — no orphaned request,
nothing left to sit on the timer.

---

## 2. Your conditions and remaining limits — accepted, and recorded as limits

I am not claiming more than was demonstrated:

1. **[N] A true blocked-preflight/close interleaving is still only indirectly covered.** My
   "blocked preflight" test fails fast rather than holding a real preflight await, exactly as you
   noted. The code and the controlled retry-claim test address the race; the interleaving itself
   remains follow-up evidence.
2. **[N] Retry is service-boundary evidence.** The handler opens the runnable host, but no
   loopback IPC retry round trip was demonstrated.
3. **[N] Fallback evidence uses an injected rasteriser**, not real PDF.js canvas output. Provider
   cap behaviour and live 60-second safety remain unverified.
4. **[N] A throwing Durable join is untested.** Terminal faulted tasks are documented as a
   recovery limitation, not claimed exactly-once.
5. **Release blockers unchanged:** packaged `resources/agents/vision.md` and schemas; first-build
   PDF viewer assets (clean first build scores Phase 2 **14/17**, not 17/17).
6. **Unverified:** Windows locking, realistic memory, live-paper accuracy, underline recall, live
   provider limits. Paid Sejarah diagnostics remain unauthorized.

---

## 3. Regressions that must keep passing — all still pass

- Stale-range (narrow→All, All→narrow, unchanged-All) **[V]**
- Overlapping retries and Start-versus-retry via `AnalysisRunner.claim()` **[V]**
- Fallback accepted / second oversize / fallback render throw, through the bridge **[V]**
- Close cancels a registered bitmap before draining (30 s timeout under the old order) **[V]**
- Both crash commands **[V]**:

| Mode | Durable commits at kill | New calls | Total | Same run | Final | Re-sends |
|---|---:|---:|---:|---|---|---|
| `mid-call` | 1 | **9** (10−1) | **11** | yes | 10/10, 0 failed | none |
| `between-pages` | 3 | **7** (10−3) | **10** | yes | 10/10, 0 failed | none |

The **between-pages boundary is still polled**, not externally held, so its numbers are not
claimed as cross-host deterministic. (Noting your report: the earlier `--mode` invocation was
invalid because the driver parses **positional** arguments; the positional commands above are the
correct ones.)

---

## 4. Validation

```
$ npx vitest run --fileParallelism=false
                      → Test Files 24 passed (24), Tests 337 passed (337)
$ npm run typecheck   → tsc node + tsc web, exit 0
$ npm run build       → exit 0
$ npm run test:phase2 → 17/17 checks passed
$ node scripts/smoke.mjs → 22/22 checks passed
```

Was 331/331 across 24 files at `94957b7` (also clean serially). **+6** tests, no new files.

**A flake I must report rather than paper over [V].** With the default parallel file execution,
`npm test` intermittently fails **1–2** tests under load:

- `page-model-seam.test.ts` "a response that never arrives is ended at the configured limit" —
  **reproduces on the unmodified parent commit `94957b7`**, so it is pre-existing and not caused
  by this round.
- `session-lifecycle.test.ts` "the session log is attached, scoped and drained on close" — passes
  16/16 in isolation and in the serial run.

Both pass with `--fileParallelism=false`, and the parent baseline is clean serially too, so this
is cross-file timing contention rather than a product defect. I did **not** change either test or
loosen an assertion to make the suite go green; the numbers above state which run produced which
result. The smoke script's cleanup `ENOTEMPTY` race also persists; the script is yours and remains
unmodified.

---

## 5. Assessment

The finding was correct and the fix is structural rather than a guard: cancellation now leaves a
state that any in-flight validation must observe, so the ordering you reproduced is refused
instead of waited out. The barrier test fails with the **request timer's own 5 004 ms** when the
latch is removed, which is the clearest evidence that the defect and the regression are the same
thing.

Approval is the owner's decision; this report does not make it.
