# Two-lane analysis verification — 2026-12-04

The owner-approved [plan](../two-lane-analysis-plan.md) is implemented under spec v5.46. Both lanes share one Harness and SQLite database; the renderer serializes analysis raster acquisitions. No dependency or storage migration was introduced. The separate progressive-unlock proposal is not part of this change, so unit refresh retains its existing final-only behavior.

## Offline evidence

- Full integrated verification: 600/600 tests across 50 files, TypeScript typecheck and production build passed.
- Real Durable/SQLite and loopback Vision tests cover overlap in both directions, per-slot physical ordering and context, recovered task reservation, terminal failure skipping, explicit Retry, progress and slow-warning isolation, and distinct concurrent HTTP failures in the session JSONL log.
- Balanced six-page loopback workload (150 ms synthetic endpoint delay): serial 1,268 ms; two lanes 577 ms; observed ratio 2.20×. Both paths issued six calls and produced equal page units. This is an offline measurement, not a live-provider performance guarantee.
- Built Electron on Linux, isolated profile and loopback-only networking: all three crash cuts passed (single held call, between pages, both second pages held). Reopen sent no requests before explicit Continue; only interrupted uncommitted requests were repeated.
- Analysis departure matrix: 8/8 passed (Stop/Close/Switch/Delete × held provider calls or bitmap waits). Verified no premature departure, no new sends, stale bitmap refusal, old resource release, repeated reopen/close/delete and unchanged original PDFs.
- Manual repair departure matrix: 9/9 passed (Close/Switch/Delete × held Read, preview reader open, preview reader render), including cancellation, worker/descriptor release, no stale apply or preview write and unchanged source PDFs.

No real provider requests were made. Native desktop checks are Linux-specific. See the existing test scripts `scripts/gate-3b-i-kill-driver.mjs` and `scripts/manual-scheme-repair.mjs` for the executable evidence.

The additional legacy manual-repair regression passed 26/26 assertions on rerun, including cross-page selection, cancellation, repair, grading and fresh analysis. Its first attempt timed out waiting for page geometry and selection readiness before Read; the timeout was not reproduced. Only test diagnostics were added.

Subsequent verification corrected the Node-only Gate 4 Electron window mock so progress publication no longer throws in the fixture. The full 600-test suite, typecheck and production build passed again. The balanced loopback timing on that run was 1,355 ms serial versus 599 ms concurrent (2.26×). No production behavior was changed during this recheck.
