# Phase 3 · Gate 5 preparation — blocker fixes

**Result: known blockers fixed and verified on Linux. Gate 5 measurement remains paused by owner direction.** This is not Gate 5 acceptance. Zero live or paid attempts. The working changes were tested in a detached checkout based on `83093b6`, without the owner's pre-existing `package-lock.json` diff. No dependencies changed.

## What changed and what proved it

| Prior blocker | Fix and evidence |
|---|---|
| Ordinary Close retained three SQLite descriptors on the baseline | Close, switch, Home and Settings take a shared departure path. It disables old-screen analysis reads, drains the session in main, and releases queued PDF work and both slots before departing. Explorer rows no longer retain handles or create databases just to show a status. Built-app switch and Settings tests released the old handles and reopened committed boxes without sending work. In 20/20 ordinary Close cycles, both viewers and real committed boxes had mounted; every settled sample had **0 SQLite descriptors, 0 workers, 0 viewers and 0 boxes**. |
| Estimate walks outlived abandoned screens | Close and a newer estimate cancel the old walk. Each has a distinct request identity; late answers cannot settle the next walk, and estimating does not open SQLite. The Gate 4 driver now checks the actual post-close worker state rather than issuing a second long walk as a drain. **0/20** settled closes retained workers; a fresh 80-page estimate completed. Main's page-count parser now awaits loading-task destruction, not cache cleanup. |
| First build omitted PDF assets | `npm run build` stages PDF.js assets before Vite bundles. Deleted both output and staging directories in the detached checkout; one build produced non-empty `cmaps`, `standard_fonts` and `wasm` directories. The Electron Phase 2 checks fetched all three locally and compiled the WASM. |
| Smoke asserted successfully but intermittently failed profile cleanup | Smoke now shuts down its isolated Electron process group, waits for the child to exit and closes the local server before removing the profile. **Four consecutive 22/22 runs**, all exit 0; one on the final build. |
| Slot removal could unlink before PDF teardown | The earlier fix remains in place. Both final CDP order probes passed: copy present with its worker targets while paused, copy gone after resume, other slot and original source unchanged. The analysed lifecycle also checked retained historical evidence, hidden overlay and a red accessible stale action. |

Close during a held loopback request stayed pending until that page committed, saved a stopped run with **1** completed page, and sent no next page. The lifecycle driver also passed Stop/Continue, re-tagging without a new send, and whole-session deletion without a retained descriptor. Post-GC renderer heap in the 20-cycle test was **3,858,308 B** before and **4,147,600 B** after. This does not establish a memory bound, heap return to baseline or real-paper performance.

## Validation

- `npm test`: **690/690** across 51 files, including existing local PDF fixture tests; exit 0. Those fixtures stayed local and were not sent to a provider.
- `npm run typecheck` and first clean `npm run build`: exit 0. `npm run test:phase2`: **18/18**, exit 0.
- `node scripts/gate-4-app.mjs`: **40/40**, exit 0; one obsolete drain check was replaced by the stronger per-cycle worker assertion. Earlier failed attempts remain in the logs.
- Built-app `--offline-lifecycle`, scheme/question removal probes, and both SIGKILL modes: exit 0. Each crash run completed **10/10** in the same run, with no committed page resent. The endpoint was loopback; this is not billing evidence.

Detailed logs are private and gitignored under `tmp/gate-5/blocker-fixes/`. The disposable worktree and test profiles were removed. All four original PDF SHA-256s matched. No commit was made at this pre-measurement checkpoint. Remaining Gate 5 work includes the source ledgers, remaining import/schema and offline guardrail checks (including cutoff and send cap), real-paper quality/timeout/viewer measurements, separate live authorization and a numerical timeout criterion, independent audit and owner verdict. Windows locking and owner hardware are not verified. Steps 6–7 did not start.
